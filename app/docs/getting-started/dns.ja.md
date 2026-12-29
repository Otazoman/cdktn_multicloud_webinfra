# 公開 DNS のサブドメインを委任する

[English](dns.md) · [はじめに](../getting-started.ja.md)

各クラウドは、それぞれのサブドメイン（例: `awstest.example.com`）を持ちます。公開ゾーン（`features.dns`）を作った後、親ゾーンから委任します。

## 自動で委任する

**使うとき**: 親ゾーンが **Route 53 の別の AWS アカウント**にある場合。cdktn が deploy の中で、各公開ゾーンの NS レコードを親ゾーンに書き込みます（`src/shared/publicdnsdelegation.ts`）。手動の登録は不要です。最初に 1 回だけ設定します。

### 基本のコマンド

1. cdktn の IAM ユーザーを確かめます。コンテナの認証情報と、ホストの AWS CLI が同じユーザーか、アクセスキー ID の先頭 8 文字を比べます（シークレットキーは表示しない）。
   ```bash
   aws sts get-caller-identity --query Arn --output text   # ホスト
   aws configure get aws_access_key_id | cut -c1-8          # ホスト
   echo "${AWS_ACCESS_KEY_ID:0:8}"                           # cdktn のコンテナ
   ```
   成功: ホストとコンテナで、先頭 8 文字が同じ。コンテナには AWS CLI がないため、コンテナでは環境変数を表示します。
2. **親ゾーンのアカウント**で、ロール `cdktn-ns-delegation` を作ります。信頼ポリシーと権限ポリシーは [権限の一覧](#権限の一覧) の JSON を使います。権限ポリシーには、親ゾーンを使うすべての環境のサブドメインを並べます。フロントエンドの公開名（`delegateFromParent` を使う場合）も並べます（[configuration/frontend.ja.md](../configuration/frontend.ja.md#公開の名前publicname)）。
3. **cdktn のアカウント**で、cdktn の IAM ユーザーがロールを引き受けられるようにします。`AdministratorAccess` が直接かグループ経由で付いていれば不要です。IAM を変更できる認証情報で実行します。
   ```bash
   USER_NAME=<cdktn の IAM ユーザー>
   PARENT_ACCOUNT_ID=<親ゾーンのアカウント ID>   # 12 桁
   cat > assume-ns-role.json <<EOF
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": "sts:AssumeRole",
       "Resource": "arn:aws:iam::${PARENT_ACCOUNT_ID}:role/cdktn-ns-delegation"
     }]
   }
   EOF
   aws iam put-user-policy --user-name "$USER_NAME" \
     --policy-name assume-cdktn-ns-delegation \
     --policy-document file://assume-ns-role.json
   ```
4. 確認します（cdktn の IAM ユーザーで）。有効期限の日時が表示されれば成功です。
   ```bash
   aws sts assume-role \
     --role-arn "arn:aws:iam::${PARENT_ACCOUNT_ID}:role/cdktn-ns-delegation" \
     --role-session-name check --query 'Credentials.Expiration' --output text
   ```
5. 環境ごとに、ロールと親ゾーンを `state/<環境名>/parent-dns.json` に書きます（Git の管理外）。合成のたびに読むので、コンテナの再起動は不要です。
   ```bash
   cat > state/dev/parent-dns.json <<'EOF'
   { "roleArn": "arn:aws:iam::<親ゾーンのアカウント ID>:role/cdktn-ns-delegation",
     "hostedZoneId": "<親ゾーンの ID>" }
   EOF
   ```

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| 手順 4 で `AccessDenied` | 信頼ポリシーの `Principal` が違う、または手順 3 のポリシーの `Resource` が違う | `Principal` の IAM ユーザーと、12 桁のアカウント ID を確かめる |
| synth の警告（`parent-dns.json` がない） | ファイルを作っていない、またはロールを作る前 | 手順 5 を行う。行えない場合は [手動で委任する](#手動で委任する) を行う |

### 補足

- cdktn は、自分の AWS の認証情報（コンテナの `AWS_ACCESS_KEY_ID`）で、親ゾーンのアカウントのロールを引き受けます。
- NS レコードの TTL は 60 です。以前に手動で登録した同じ名前のレコードは上書きされ、destroy で削除されます。
- `parent-dns.json` は、ARN にアカウント ID を含むため Git に入れません。

## 手動で委任する

**使うとき**: 親ゾーンが Route 53 の別アカウントにない場合、またはロールとファイル（`state/<環境名>/parent-dns.json`）を用意していない場合。証明書が DNS の検証を待つ場合（AWS のマネージド証明書、Azure の Let's Encrypt のジョブ）は、deploy の実行中に登録します。

### 基本のコマンド

1. 各サブドメインのネームサーバーを調べます（ホスト）。
   ```bash
   # AWS（Route 53）
   SUB_DOMAIN="awstest.example.com"
   aws route53 list-hosted-zones-by-name --dns-name "$SUB_DOMAIN" \
     --query "HostedZones[0].Id" --output text \
     | xargs -I {} aws route53 get-hosted-zone --id {} \
         --query "DelegationSet.NameServers" --output text

   # Google Cloud（Cloud DNS）- 末尾のドットに注意
   SUB_DOMAIN="googletest.example.com."
   gcloud dns managed-zones list --project="$PROJECT" \
     --filter="dnsName=$SUB_DOMAIN" --format="value(nameServers.list())"

   # Azure DNS
   SUB_DOMAIN="azuretest.example.com"
   az network dns zone show -g "your-resource-group" -n "$SUB_DOMAIN" \
     --query "nameServers" -o tsv
   ```
2. 親ゾーンに NS レコードとして登録します（例: Route 53。ホスト）。
   ```bash
   PARENT_ZONE_ID=your-parent-zone-id
   SUB_DOMAIN="awstest.example.com"
   SUB_NS="ns-1.example.net ns-2.example.org"   # 上で調べたネームサーバー

   aws route53 change-resource-record-sets \
     --hosted-zone-id "$PARENT_ZONE_ID" \
     --change-batch "{
       \"Comment\": \"Update NS for $SUB_DOMAIN\",
       \"Changes\": [{
         \"Action\": \"UPSERT\",
         \"ResourceRecordSet\": {
           \"Name\": \"$SUB_DOMAIN.\",
           \"Type\": \"NS\",
           \"TTL\": 60,
           \"ResourceRecords\": [
             $(for ns in $SUB_NS; do echo "{\"Value\": \"$ns\"},"; done | sed '$s/,$//')
           ]
         }
       }]
     }"
   ```

### 補足

- 手動の委任のとき、synth は警告を出します。deploy の出力 `aws-ns-*`、`gcp-ns-*`、`azure-ns-*` に、ネームサーバーが表示されます。

## 権限の一覧

### 信頼ポリシー（親ゾーンのアカウントのロール）

cdktn の IAM ユーザーだけが引き受けられるようにします。`<cdktn のアカウント ID>` と `<cdktn の IAM ユーザー>` を書きます。

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "AWS": "arn:aws:iam::<cdktn のアカウント ID>:user/<cdktn の IAM ユーザー>" },
    "Action": "sts:AssumeRole"
  }]
}
```

### 権限ポリシー（親ゾーンのアカウントのロール）

サブドメインの NS レコードだけを変更できます（Route 53 の条件キー。名前は小文字で、末尾のドットなし）。`ForAllValues` の一覧には、親ゾーンを使うすべての環境のサブドメインを並べます。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "route53:ChangeResourceRecordSets",
      "Resource": "arn:aws:route53:::hostedzone/<親ゾーンの ID>",
      "Condition": {
        "ForAllValues:StringEquals": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": [
            "awstest.example.com", "googletest.example.com", "azuretest.example.com"
          ],
          "route53:ChangeResourceRecordSetsRecordTypes": ["NS"],
          "route53:ChangeResourceRecordSetsActions": ["CREATE", "UPSERT", "DELETE"]
        }
      }
    },
    {
      "Effect": "Allow",
      "Action": ["route53:GetHostedZone", "route53:ListResourceRecordSets"],
      "Resource": "arn:aws:route53:::hostedzone/<親ゾーンの ID>"
    },
    {
      "Effect": "Allow",
      "Action": "route53:GetChange",
      "Resource": "arn:aws:route53:::change/*"
    }
  ]
}
```
