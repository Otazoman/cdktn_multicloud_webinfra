# はじめに（初回 deploy までの準備）

[English](getting-started.md)

最初の `cdktn deploy` までに必要な準備をまとめています。英語版（[getting-started.md](getting-started.md)）と同じ内容です。変更するときは両方を更新してください。

1. [前提](#1-前提)
2. [クラウドの認証情報](#2-クラウドの認証情報)
3. [アプリケーションの秘密の値](#3-アプリケーションの秘密の値)
4. [証明書と鍵](#4-証明書と鍵)
5. [クラウド側の準備](#5-クラウド側の準備)
6. [設定](#6-設定)
7. [初回の deploy](#7-初回の-deploy)

## 1. 前提

- Docker と Docker Compose（Ubuntu 24.04 上の Docker 28.5 / Compose 2.40 で確認済み）
- deploy 先の各クラウドのアカウント（AWS アカウント、Google Cloud プロジェクト、Azure サブスクリプション）
- フロントエンドの静的サイト（`src/config/frontend/`）:
  - `publicName` を使うフロントエンドのサイトには、AWS の認証情報が必要です。AWS を無効にしていても必要です。公開名のゾーンは AWS の子アカウントに作られるためです（[configuration/frontend.ja.md](configuration/frontend.ja.md) を参照）。
  - Basic SKU の Application Gateway を使う Azure のフロントエンドには、プレビューの機能の登録が必要です。サブスクリプションごとに 1 回行い、`Registered` になるまで待ってからプロバイダーを登録します（[operations.ja.md](operations.ja.md) を参照）:

    ```bash
    az feature register --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku
    az feature show --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku --query properties.state
    az provider register --namespace Microsoft.Network
    ```

コマンドはすべて `cdktn-webinfra` コンテナの中で実行します。コンテナには Node.js、cdktn CLI、Terraform、OpenTofu が入っています（`Dockerfile` を参照）。

### 環境

環境（`dev`、`stg`、`prod`）ごとに、別々のクラウドのアカウントに構築します。**環境ごとにコンテナを 1 つ**起動します。`DEPLOY_ENV` で環境を選ぶと、そのコンテナには次のものが渡されます。

- その環境の認証情報と秘密の値（`.env.<環境名>`、2 章）
- 設定（設定ファイルの `byEnv`、6 章）
- state（`state/<環境名>/base.tfstate`、`backend.tfstate`、`frontend.tfstate`）

`.env.<環境名>` は、その環境のコンテナを起動する**前に**用意します。コンテナは起動するときにだけ `.env.<環境名>` を読み込むためです。クラウド側の準備（5 章）で調べる値（Azure の CI/CD の DevOpsInfrastructure のオブジェクト ID など）も、ここに含めます。後から値を足した場合は、コンテナを起動し直します（`DEPLOY_ENV=<環境名> docker compose -p cdktn-<環境名> up -d`）。

```bash
cp .env.sample .env                        # ツールのバージョン（ビルド引数）
cp .env.ENV.sample .env.dev                # 値を書く（2 章、3 章、5 章）
DEPLOY_ENV=dev docker compose -p cdktn-dev up -d --build
docker compose -p cdktn-dev exec cdktn-webinfra bash   # 作業ディレクトリ: /app
npm install
cdktn get    # .gen/ を生成する（Azure DevOps の provider、cdktf.json）。cdktf.json を変えたら再実行
```

別の環境では、別のプロジェクト名を使います（例: `DEPLOY_ENV=prod docker compose -p cdktn-prod up -d`）。どのコンテナも `app/` を共有しているため、2 つの環境で同時に synth や deploy をしないでください（`cdktf.out/` が共有されています）。環境名の一覧は `src/config/environment.ts` の `ENVIRONMENTS` にあります。環境を増やすときは、そこに追加し、`.env.<環境名>` を作ります。

## 2. クラウドの認証情報

**リポジトリの直下**で `.env.ENV.sample` を `.env.<環境名>`（`.env.dev`、`.env.stg`、`.env.prod`）にコピーし、その環境のアカウントの値を書きます。これらのファイルは Git の管理外です。`compose.yaml` が `.env.<DEPLOY_ENV>` をコンテナに渡し、Terraform の provider は標準の環境変数を読みます。同じファイルに、アプリケーションの秘密の値（3 章）も書きます。

| 変数 | 内容 |
|---|---|
| `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` | AWS の IAM ユーザーの認証情報 |
| `ARM_SUBSCRIPTION_ID`、`ARM_CLIENT_ID`、`ARM_CLIENT_SECRET`、`ARM_TENANT_ID`、`ARM_ENVIRONMENT` | Azure のサービスプリンシパル |
| `GOOGLE_CLOUD_KEYFILE_JSON` | Google Cloud のサービスアカウントキーの、**コンテナ内での**パス。`compose.yaml` が、キーのあるホストのディレクトリをマウントします |
| `GOOGLE_CLOUD_PROJECT` | Google Cloud のプロジェクト ID |

イメージのビルドに使うツールのバージョン（`NODE_VERSION`、`TERRAFORM_VERSION`、`OPENTOFU_VERSION`）は、`.env`（`.env.sample` から作成）に残します。

リージョン、Azure のロケーション、Google Cloud のプロジェクトは、`src/config/shared/aws/common.ts`、`src/config/shared/azure/common.ts`、`src/config/shared/google/common.ts` に書きます。Google Cloud のプロジェクト ID（`PROJECT_NAME`）は環境ごとに書きます。Google Cloud を有効にする環境では必須です。

ある環境の認証情報で別の環境を変更してしまわないように、各環境のアカウント ID を `src/config/commonsettings.ts` の `accounts` に書いてください。AWS の provider はほかのアカウントでの実行を拒否し（`allowed_account_ids`）、Azure の provider はそのサブスクリプションを使います。

## 3. アプリケーションの秘密の値

認証情報と同じ `.env.<環境名>` に書きます（2 章。`src/config/.env` はもう読まれません）。

| 変数 | 使われる場所 |
|---|---|
| `AWSDB_ROOT_USER`、`AWSDB_ROOT_PASSWORD` | RDS / Aurora の管理者 |
| `GOOGLEDB_ROOT_USER`、`GOOGLEDB_ROOT_PASSWORD` | Cloud SQL の管理者 |
| `AZUREDB_ROOT_USER`、`AZUREDB_ROOT_PASSWORD` | Azure Database の管理者 |
| `AZURE_APPGW_SSL_CERT_PASSWORD` | Application Gateway の PFX 証明書のパスワード（4 章） |
| `GOOGLE_AZURE_VPN_PRESHARED_KEY` | Google Cloud ↔ Azure の VPN トンネルの事前共有鍵 |
| `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` | サービスプリンシパル「DevOpsInfrastructure」のオブジェクト ID（Azure の CI/CD、5 章「Azure」の手順 10）。秘密の値ではないが、テナントごとの値なので Git に入れない |
| `ALERT_EMAILS` | すべてのクラウドのアラート（`features.alerting`）を受け取るアドレス（カンマ区切り）。Git に入れない。AWS は最初に各アドレスへ確認のメールを送る |
| `FRONTEND_ALERT_EMAILS` | 任意。フロントエンドのアラート（証明書の期限、更新ジョブ）を受け取るアドレス（カンマ区切り）。空のときは `ALERT_EMAILS` を使う。Git に入れない（`src/config/frontend/notification.ts`） |
| `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` | Azure の VM から Key Vault に DB のシークレットを入れるユーザーのオブジェクト ID（カンマ区切り）。`az ad signed-in-user show --query id -o tsv` で確認できる。ないと `az keyvault secret set` が `ForbiddenByRbac` で失敗する。秘密の値ではないが、テナントごとの値なので Git に入れない |
| `ORIGIN_VERIFY_TOKEN` | 任意。フロントエンドが API に送る `X-Origin-Verify` ヘッダーの値（`openssl rand -hex 32` で作る）。英字と数字だけの 32 〜 128 文字。空のときは API がヘッダーを確認しない。Git に入れない。[operations.ja.md](operations.ja.md) の「シークレット」を参照 |
| `SESSION_SECRET` | 書籍管理アプリの API のログインのセッションに署名する鍵（32 バイト以上。`openssl rand -hex 32` で作る）。dbs のあるクラウドで必要。すべてのクラウドで同じ値。Git に入れない。[operations.ja.md](operations.ja.md) の「セッションの秘密鍵と許可するオリジン」を参照 |
| `ALLOWED_ORIGIN` | 任意。API が POST リクエストで受け付けるフロントエンドのオリジン（例: `https://feweb.example.com`）。空のときは既定値 `https://<サイトの公開名>`（`src/config/shared/frontendname.ts`）。Git に入れない |

`.env.<環境名>` は Docker Compose が読みます。次の値は引用符で囲んでください。

- `$` を含む値: **シングルクォート**で囲みます。囲まないと `$...` が変数として展開され、値が途中で切れます。ダブルクォートでも展開されます。
- ` #` を含む値: 引用符で囲みます。囲まないと、行の残りがコメントとして扱われます。

## 4. 証明書と鍵

次のファイルは環境ごとに用意し、Git では管理しません。使う機能を deploy する前に置いてください。

| ファイル | 使われる場所 |
|---|---|
| `sslcerts/openssl/server.crt`、`sslcerts/openssl/server.key` | Google Cloud Load Balancing（証明書の取り込み） |
| `sslcerts/pfx/azureappgw_certificate.pfx` | Azure Application Gateway（HTTPS リスナー） |
| `pubkey/azurevmauthkey.pub` | Azure の VM の SSH 公開鍵 |

テスト用には、同梱の `sslcerts/openssl/openssl.cnf` で自己署名証明書を作れます。

```bash
cd sslcerts/openssl
openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
  -config openssl.cnf -keyout server.key -out server.crt
openssl pkcs12 -export -inkey server.key -in server.crt \
  -out ../pfx/azureappgw_certificate.pfx   # AZURE_APPGW_SSL_CERT_PASSWORD を使う
```

Azure 用は、独自の証明書（独自のホスト名と鍵）にすることもできます。Application Gateway がこれまで受け付けた
PFX の形式で作る例：

```bash
openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
  -subj "/CN=azuretest.example.com" \
  -addext "subjectAltName=DNS:azuretest.example.com" \
  -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
  -addext "extendedKeyUsage=serverAuth,clientAuth" \
  -keyout azure.key -out azure.crt
export AZPW='...'   # .env.<環境名> の AZURE_APPGW_SSL_CERT_PASSWORD
openssl pkcs12 -export -inkey azure.key -in azure.crt \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 \
  -passout env:AZPW -out ../pfx/azureappgw_certificate.pfx
rm azure.key azure.crt
```

このリポジトリは公開されています。鍵や PFX は絶対にコミットしないでください（`.gitignore` で除外しています）。
一度 push した鍵は、後から削除しても履歴に残るので、作り直す必要があります。

## 5. クラウド側の準備

### AWS

cdktn が使う IAM ユーザーに、有効にするリソースの権限に加えて、次の権限を付けます。

- **ECS**: ECS の権限と、Application Auto Scaling の権限

  ```json
  {
    "Effect": "Allow",
    "Action": "application-autoscaling:*",
    "Resource": "*"
  }
  ```

- **EFS**: `AmazonElasticFileSystemFullAccess`
- **変更履歴の削除ジョブ**（`apiContainerConfig.journalPrune.enabled`。EventBridge Scheduler のスケジュール）: `AmazonEventBridgeSchedulerFullAccess`。ないと、deploy が `not authorized to perform: scheduler:CreateSchedule` で失敗します
- **死活監視**（`alerting`。構築の段階 3 から。Route 53 のヘルスチェックと、us-east-1 の CloudWatch のアラームと SNS のトピック）: Route 53 のヘルスチェックの権限（例: `AmazonRoute53FullAccess`）と、us-east-1 でも CloudWatch と SNS を使える権限
- **ビルドの結果のメール**（`alerting` と `cicd`。CodeBuild のプロジェクトの EventBridge のルール、`buildNotifications`）: `AmazonEventBridgeFullAccess`。ないと、deploy が `listing tags for EventBridge Rule ... AccessDeniedException` で失敗します
- **CodeBuild / ECR**: `IAMFullAccess` と、次のポリシー

  ```json
  {
    "Version": "2012-10-17",
    "Statement": [
      {
        "Effect": "Allow",
        "Action": [
          "codebuild:CreateProject",
          "codebuild:DeleteProject",
          "codebuild:UpdateProject",
          "codebuild:BatchGetProjects",
          "codebuild:ListProjects",
          "codebuild:CreateWebhook",
          "codebuild:UpdateWebhook",
          "codebuild:DeleteWebhook"
        ],
        "Resource": "*"
      },
      {
        "Effect": "Allow",
        "Action": [
          "ecr:CreateRepository",
          "ecr:DeleteRepository",
          "ecr:DescribeRepositories",
          "ecr:PutLifecyclePolicy",
          "ecr:GetLifecyclePolicy",
          "ecr:DeleteLifecyclePolicy",
          "ecr:SetRepositoryPolicy"
        ],
        "Resource": "*"
      },
      {
        "Effect": "Allow",
        "Action": [
          "codeconnections:ListConnections",
          "codestar-connections:ListConnections"
        ],
        "Resource": "*"
      },
      {
        "Effect": "Allow",
        "Action": [
          "codeconnections:GetConnection",
          "codeconnections:GetConnectionToken",
          "codeconnections:ListTagsForResource",
          "codeconnections:PassConnection",
          "codeconnections:UseConnection",
          "codestar-connections:GetConnection",
          "codestar-connections:GetConnectionToken",
          "codestar-connections:PassConnection",
          "codestar-connections:UseConnection"
        ],
        "Resource": [
          "arn:aws:codeconnections:ap-northeast-1:*:connection/*",
          "arn:aws:codestar-connections:ap-northeast-1:*:connection/*"
        ]
      }
    ]
  }
  ```

  `codeconnections` の 2 つは、cdktn が GitHub の接続を名前（`codeConnectionName`）で探し、CodeBuild のプロジェクトと webhook に設定するための権限です。ないと、`cdktn diff` が `not authorized to perform: codeconnections:ListConnections` で失敗し、CodeBuild のプロジェクトの作成が `OAuthProviderException: User is not authorized to access connection` で失敗します（CodeBuild は呼び出し元の権限で接続のトークンを取得するため、`GetConnectionToken` が必要です）。`codestar-connections` は、同じサービスの旧名です。

**フロントエンドの静的サイト**（`src/config/frontend/aws/`、`src/stacks/frontend/`）: CloudFront（サイトごとに 1 つのディストリビューション、オリジンアクセスコントロール付き）、S3（サイトごとに非公開のバケット 1 つ）、ACM（証明書は us-east-1。ゾーンの DNS で検証）、Route 53（エイリアスレコード、公開名のゾーン、加重レコード、ヘルスチェック）、有効期限を監視する CloudWatch のアラームと SNS のトピック（us-east-1。`src/stacks/frontend/monitoring.ts`）。IAM ユーザーには、上の一覧に加えて、これらのサービスの権限も必要です。

**API の WAF**（`src/config/shared/waf.ts` の `api.aws.enabled`）: Web ACL、ALB への関連付け、データ保護には `wafv2:*`（WAFv2 の権限。リージョナルのスコープ）が必要です。フロントエンドの回数制限には、CloudFront Function の権限 `cloudfront:CreateFunction`、`cloudfront:UpdateFunction`、`cloudfront:PublishFunction`、`cloudfront:DescribeFunction`、`cloudfront:GetFunction`、`cloudfront:DeleteFunction`、`cloudfront:ListFunctions` も必要です。ないと deploy は `not authorized to perform: wafv2:...` か `cloudfront:...` で失敗します。WAF か回数制限が ON のときだけ必要です。

**フロントエンドの WAF**（`src/config/shared/waf.ts` の `frontend.aws.enabled`）: Web ACL は CLOUDFRONT のスコープで、us-east-1 に作られるため、IAM ユーザーにはそのスコープとリージョンの `wafv2:*` が必要です。配信の更新には、静的サイトですでに必要な CloudFront の権限を使います。フロントエンドの WAF が ON のときだけ必要です。

### Google Cloud

使う機能の API を有効にします。

| 機能 | API |
|---|---|
| Cloud SQL | Cloud Resource Manager API、Cloud SQL Admin API、Service Networking API |
| Cloud Run | Cloud Run Admin API、IAM API、Artifact Registry API、Cloud Build API、Serverless VPC Access API、Cloud Filestore API |
| Filestore | Cloud Filestore API |
| Secret Manager（Cloud SQL と一緒に使う） | Secret Manager API |
| 変更履歴の削除ジョブ（`apiContainerConfig.journalPrune.enabled`） | Cloud Scheduler API（ないと、deploy が `Cloud Scheduler API has not been used in project ... or it is disabled` で失敗します）、Cloud Run Admin API |
| `managedSsl.mode: "CERTIFICATE_MANAGER"` の HTTPS のロードバランサー | Certificate Manager API（`certificatemanager.googleapis.com`） |
| 静的サイト（`src/config/frontend/google/`） | Compute Engine API（`compute.googleapis.com`）、Cloud DNS API（`dns.googleapis.com`）、Cloud Storage API（`storage.googleapis.com`）。サイトが `CERTIFICATE_MANAGER` を使うときは Certificate Manager API も |
| CI/CD | Cloud Build API、Secret Manager API（GitHub との接続）、Artifact Registry API、Cloud Run Admin API、IAM API、Service Networking API（プライベートプールがプライベート サービス アクセスを使うため） |

```bash
PROJECT=your-project-id
USER_EMAIL=you@example.com
SERVICE_ACCOUNT=your-sa@your-project-id.iam.gserviceaccount.com

gcloud config set project "$PROJECT"
gcloud services enable run.googleapis.com iam.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com \
  cloudscheduler.googleapis.com

gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="user:${USER_EMAIL}" --role="roles/run.admin"
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:${SERVICE_ACCOUNT}" --role="roles/run.admin"
```

Cloud SQL を使う場合、cdktn が使うサービスアカウントには **Network Administrator**（ネットワーク管理者）のロールが必要です（編集者のロールでは足りません）。

CI/CD では、cdktn がビルド用のサービスアカウント（`cloudbuild-deployer`）にロールを付けます。また API のために、Cloud Run の実行用のサービスアカウントが DB のパスワードのシークレットを読めるようにします（`src/config/shared/apicontainer.ts`）。どちらも IAM ポリシーを変更する権限が必要です（編集者のロールにはありません）。プロジェクトの所有者として、cdktn が使うサービスアカウントに次のロールを付けてください（ないと、deploy が `setIamPolicy ... denied` / `Policy update access denied` / `Permission 'secretmanager.secrets.setIamPolicy' denied` で失敗します）。

```bash
CDKTN_SA=<cdktn が使うサービスアカウントのメールアドレス>   # キーの client_email
for role in roles/resourcemanager.projectIamAdmin roles/artifactregistry.admin roles/iam.serviceAccountAdmin \
            roles/secretmanager.admin; do
  gcloud projects add-iam-policy-binding "$PROJECT" \
    --member="serviceAccount:$CDKTN_SA" --role="$role" --condition=None
done
```

`roles/resourcemanager.projectIamAdmin` は、プロジェクトのどの IAM の設定も変更できる強い権限です。cdktn のサービスアカウントにだけ付けてください。`CDKTN_SA` は、`GOOGLE_CLOUD_KEYFILE_JSON` が指すキーのファイルの `client_email` です（App Engine の既定のサービスアカウント `<プロジェクト>@appspot.gserviceaccount.com` などと取り違えないでください）。付けた後、4 つのロールが表示されることを確認します。

```bash
gcloud projects get-iam-policy "$PROJECT" --flatten="bindings[].members" \
  --filter="bindings.members:serviceAccount:$CDKTN_SA" --format="value(bindings.role)"
```

反映まで数分かかることがあります。誤って別のアカウントに付けた場合は、そのアカウントから外してください（`gcloud projects remove-iam-policy-binding` に、同じ `--member`、`--role`、`--condition=None` を指定します）。

**API の WAF**（`src/config/shared/waf.ts` の `api.google.enabled`）: Cloud Armor のポリシーはリージョナルなセキュリティポリシーなので、サービスアカウントには `compute.regionSecurityPolicies.*`（作成、更新、取得、削除、使用）が必要です。例えば `roles/compute.securityAdmin` に含まれます。最初の deploy の前に、Google の IAM のリファレンスで、そのロールの権限一覧を確かめてください。ないと、`Required 'compute.regionSecurityPolicies.create' permission` で失敗します。ロードバランサーと同じく、Compute Engine API が有効である必要があります。

**フロントエンドの WAF**（`src/config/shared/waf.ts` の `frontend.google.enabled`）: Cloud Armor のポリシーはグローバルなので、サービスアカウントには `compute.securityPolicies.*`（作成、更新、取得、削除、使用）が必要です。ポリシーは `/api` のバックエンドサービスに付けます。このバックエンドサービスは、ロードバランサーですでに必要な権限で扱えます。`compute.securityPolicies.*` は、例えば `roles/compute.securityAdmin` に含まれます。最初の deploy の前に、Google の IAM のリファレンスで、そのロールの権限一覧を確かめてください。フロントエンドの WAF が ON のときだけ必要です。

### Azure

- **リソースグループ**: リソースグループ `rg_multicloud`（`src/config/shared/azure/common.ts` の `RESOURCE_GROUP`。バックエンドとフロントエンドで使う）は、初回の deploy の前に必要です。cdktn は作りません:

  ```bash
  az group create --name rg_multicloud --location "Japan East"
  ```

- **Container Apps**: リソースプロバイダー `Microsoft.App` を登録します。

  ```bash
  az login
  az provider register --namespace Microsoft.App
  az provider show --namespace Microsoft.App --query registrationState
  ```

- **ロールの割り当て**: cdktn はロールの割り当てを作ります。そのため、cdktn を実行する ID（`ARM_CLIENT_ID`）には、ロールを割り当てる権限が必要です。サブスクリプション（またはリソースグループとその中のリソース）に対する**所有者**か**ユーザー アクセス管理者**を付けてください。使われる場面は次のとおりです。
  - Key Vault（Azure Database と一緒に作られます）: Key Vault に対する `Key Vault Secrets Officer`。
  - フロントエンドの Key Vault（`LETS_ENCRYPT` のときだけ。`src/config/frontend/azure/keyvault.ts`）: cdktn を実行する ID に `Key Vault Secrets Officer`（construct が追加します）。ゲートウェイの ID に `Key Vault Secrets User`。証明書の更新ジョブの ID に、公開ゾーンへの `DNS Zone Contributor` と、Key Vault への `Key Vault Certificates Officer`（`src/stacks/frontend/azure/staticsites.ts`、`src/constructs/container/azurecertjob.ts`）。
  - CI/CD: ACR に対する AcrPush とデプロイ先の Container Apps に対する共同作成者（ビルドのエージェント）、ACR に対する AcrPull（Container Apps）、VNet に対する閲覧者とネットワーク共同作成者（DevOpsInfrastructure）。

### 公開 DNS のサブドメインの委任

クラウドごとに、それぞれのサブドメイン（例: `awstest.example.com`）を持ちます。公開ゾーンを作った後、親ゾーンから委任します。

#### 自動の委任（親ゾーンが別の AWS アカウントの Route 53 にある場合）

親ゾーンが Route 53（通常は別の AWS アカウント）にあるとき、cdktn は deploy の中で各公開ゾーンの NS レコードを親ゾーンに書き込みます（`src/shared/publicdnsdelegation.ts`）。手動の登録は不要で、destroy の後に作り直して（ネームサーバーが変わっても）同じです。cdktn は自分の AWS の認証情報で、親ゾーンのアカウントの IAM ロールを引き受けます。最初に 1 回だけ設定します。

1. cdktn の IAM ユーザー。cdktn のコンテナの認証情報（`.env.<env>` の `AWS_ACCESS_KEY_ID`）で実行します。コンテナには AWS CLI がありません。ホストで実行するときは、アクセスキー ID の先頭を比べて、ホストが同じ IAM ユーザーを使っているか確かめます（シークレットキーは表示しない）。

   ```bash
   aws sts get-caller-identity --query Arn --output text   # ホスト
   aws configure get aws_access_key_id | cut -c1-8          # ホスト
   echo "${AWS_ACCESS_KEY_ID:0:8}"                           # cdktn のコンテナ
   ```

2. **親ゾーンのアカウント**で、ロール `cdktn-ns-delegation` を作ります。信頼ポリシー（cdktn の IAM ユーザーだけが引き受けられる）:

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

   権限ポリシー（サブドメインの NS レコードだけを変更できる。Route 53 の条件キー。名前は小文字で末尾のドットなし）。親ゾーンを使うすべての環境のサブドメインを並べます。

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

   フロントエンドの公開名（例: `feweb.tohonokai.com`。[configuration/frontend.ja.md](configuration/frontend.ja.md) を参照）も、フロントエンドが `delegateFromParent` を使う場合は、上の `ForAllValues` の一覧に入れます。ロールがその NS レコードも変更するためです。

3. **cdktn のアカウント**で、cdktn の IAM ユーザーがロールを引き受けられるようにします（`AdministratorAccess` が直接またはグループ経由で付いていれば不要）。IAM を変更できる認証情報で実行します。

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

4. 確認（cdktn の IAM ユーザーで）: 有効期限の日時が表示されれば成功です。`AccessDenied` のときは、信頼ポリシーの `Principal` と、手順 3 のポリシーの `Resource`（アカウント ID は 12 桁）を確かめます。

   ```bash
   aws sts assume-role \
     --role-arn "arn:aws:iam::${PARENT_ACCOUNT_ID}:role/cdktn-ns-delegation" \
     --role-session-name check --query 'Credentials.Expiration' --output text
   ```

5. 環境ごとに、ロールと親ゾーンを `state/<環境名>/parent-dns.json` に書きます（Git 管理外。ARN にアカウント ID が含まれるため。合成のたびに読むので、コンテナの再起動は不要）。

   ```bash
   cat > state/dev/parent-dns.json <<'EOF'
   { "roleArn": "arn:aws:iam::<親ゾーンのアカウント ID>:role/cdktn-ns-delegation",
     "hostedZoneId": "<親ゾーンの ID>" }
   EOF
   ```

NS レコード（TTL 60）は、以前に手動で登録した同じ名前のレコードを上書きし、destroy で削除されます。ファイルがないときは synth で警告が出て、下の手順で手動で登録します。

#### 手動の委任

`state/<環境名>/parent-dns.json` があれば不要です（deploy が NS レコードを登録します。上記）。親ゾーンが Route 53 にない場合や、ロールとファイルを用意する前に使います（このとき synth で警告が出て、deploy の出力 `aws-ns-*`・`gcp-ns-*`・`azure-ns-*` にネームサーバーが表示されます）。証明書が DNS の検証を待つ場合（AWS のマネージド証明書、Azure の Let's Encrypt のジョブ）は、deploy の実行中に登録します。

各サブドメインのネームサーバーを調べます。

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

親ゾーンに NS レコードとして登録します（例: Route 53）。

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

### CI/CD: GitHub との接続（初回の deploy の前に）

フロントエンドの CI/CD（`features.frontendCicd`、`src/config/frontend/cicd.ts`）は、同じ接続で `Otazoman/multipleclouds-frontend-app` をビルドします。新しい接続は不要です。上で作った接続が使う GitHub App（AWS Connector for GitHub、Google Cloud Build、Azure Pipelines）のそれぞれの「リポジトリへのアクセス」に、このリポジトリを追加してください。**Only select repositories** で作った接続は、リストにないリポジトリを見られません。

`features.cicd` を有効にすると、変更がマージされたときに、各クラウドがアプリのリポジトリをビルドします。GitHub との接続にはブラウザでの承認が必要で、Terraform ではできません。そのため、`cdktn deploy` の**前に**接続を作ります。cdktn は、その接続を名前で参照します。この作業は環境ごとに 1 回行います。以下でインストールする GitHub App は、どれもアプリのリポジトリだけを対象にします。

最初にシェルで名前を設定します（必要に応じて変えてください）。後で、同じ値を cdktn の設定ファイルに書きます。

```bash
# アプリのリポジトリ（プライベート）
GITHUB_OWNER=Otazoman
GITHUB_REPO=multipleclouds-api-app
# AWS
AWS_REGION=ap-northeast-1
AWS_CONNECTION_NAME=multicloud-github
# Google Cloud
GCP_PROJECT=multicloud-sitevpn-project
GCP_REGION=asia-northeast1
GCP_CONNECTION_NAME=multicloud-github
# Azure DevOps
ADO_ORG=otazoman-multicloud
ADO_PROJECT=multicloud-api
```

App をインストールするには、GitHub のリポジトリの管理者権限が必要です。

#### AWS: CodeConnections

1. 接続を作ります（作った直後は `PENDING` の状態です）。

   ```bash
   AWS_CONNECTION_ARN="$(aws codeconnections create-connection \
     --region "$AWS_REGION" --provider-type GitHub \
     --connection-name "$AWS_CONNECTION_NAME" \
     --query ConnectionArn --output text)"
   echo "$AWS_CONNECTION_ARN"
   ```

2. ブラウザで承認します（CLI ではこの手順を完了できません）。
   1. 同じリージョンの AWS コンソールで、**デベロッパー用ツール** → **設定** → **接続** を開き、作った接続を選びます。
   2. **保留中の接続を更新** を選びます。求められたら GitHub にサインインし、**AWS Connector for GitHub** を承認します。
   3. **新しいアプリをインストールする** を選び、アカウント `$GITHUB_OWNER` を選びます。**Only select repositories** → `$GITHUB_REPO` → **Install** を選びます。
   4. コンソールに戻り、**接続** を選びます。

3. 状態が `AVAILABLE` になったことを確認します。

   ```bash
   aws codeconnections get-connection --region "$AWS_REGION" \
     --connection-arn "$AWS_CONNECTION_ARN" \
     --query Connection.ConnectionStatus --output text
   ```

4. App がリポジトリを読めることを確認します。GitHub の **Settings** → **Applications** → **Installed GitHub Apps** → **AWS Connector for GitHub** → **Configure** の **Repository access** に `$GITHUB_REPO` が含まれていること。含まれていないと、CodeBuild のプロジェクトの作成が `OAuthProviderException` で失敗します。同じ画面で、App の権限の承認を求める表示（**Review request**）があれば承認します。承認していないと、webhook の作成が `OAuthProviderException: Failed to create webhook. GitHub API limit reached or permission issue` で失敗します（承認で解消することを確認済み）。
5. cdktn を実行する IAM ユーザーに、上の「AWS」の「CodeBuild / ECR」の `codeconnections` の権限（`GetConnectionToken` を含む）を付けます。

#### Google Cloud: Cloud Build の GitHub 接続（第 2 世代）

1. API を有効にします（有効にした直後は、次の手順が数分間失敗することがあります）。

   ```bash
   gcloud services enable cloudbuild.googleapis.com secretmanager.googleapis.com \
     --project="$GCP_PROJECT"
   ```

2. Cloud Build のサービスエージェントが、GitHub のトークンを Secret Manager に保存できるようにします（プロジェクトごとに 1 回）。

   ```bash
   GCP_PROJECT_NUMBER="$(gcloud projects describe "$GCP_PROJECT" --format='value(projectNumber)')"
   gcloud projects add-iam-policy-binding "$GCP_PROJECT" \
     --member="serviceAccount:service-${GCP_PROJECT_NUMBER}@gcp-sa-cloudbuild.iam.gserviceaccount.com" \
     --role="roles/secretmanager.admin" --condition=None
   ```

   `--condition=None` を付けると、条件なしでロールを付与します。付けないと、プロジェクトに条件付きの権限があるときに、gcloud が条件の指定を求めます。そこで既存の条件（例: 期限切れの時間制限）を選ぶとロールが効かず、次の手順が `Permission 'secretmanager.secrets.create' denied` で失敗します。

3. 接続を作ります。コマンドがリンクを表示します。

   ```bash
   gcloud config set project "$GCP_PROJECT"
   gcloud builds connections create github "$GCP_CONNECTION_NAME" \
     --region="$GCP_REGION"
   ```

   成功すると、出力の最後に `PENDING_USER_OAUTH` とリンクが表示されます。手順 4 に進んでください（接続は**削除しないでください**）。

   **コマンドが失敗した場合だけ**（例: API を有効にした直後）、失敗した接続が残り、次の実行で「すでに存在する」と表示されることがあります。その場合は削除してから、作成のコマンドをもう一度実行します。

   ```bash
   gcloud builds connections delete "$GCP_CONNECTION_NAME" --region="$GCP_REGION"
   ```

4. GitHub にサインインしたブラウザでリンクを開き、**Cloud Build** の GitHub App を承認します（Cloud Build は、トークンをプロジェクトの Secret Manager に保存します）。メッセージはロボット用のアカウントを勧めますが、個人のアカウントのリポジトリなら、そのアカウントで問題ありません。
5. App をインストールします。アカウント `$GITHUB_OWNER` を選び、**Only select repositories** → `$GITHUB_REPO` → **Install** を選びます。
6. `installationState.stage` が `COMPLETE` になったことを確認します。

   ```bash
   gcloud builds connections describe "$GCP_CONNECTION_NAME" \
     --region="$GCP_REGION" --format="value(installationState.stage)"
   ```

   - `PENDING_USER_OAUTH`: 手順 4 がまだ終わっていません。
   - `PENDING_INSTALL_APP`: 承認は終わっていますが、App がリポジトリにインストールされていません。App がすでにアカウントにインストールされている場合は、GitHub の **Settings** → **Applications** → **Installed GitHub Apps** → **Google Cloud Build** の **Configure** を選びます。**Repository access** に `$GITHUB_REPO` を加えて、**Save** を選びます。その後、残りの手順のリンクを開いて、もう一度確認します。

     ```bash
     gcloud builds connections describe "$GCP_CONNECTION_NAME" \
       --region="$GCP_REGION" --format="value(installationState.actionUri)"
     ```

   最初からやり直す場合は、次の順で行い、手順 3 から繰り返します。
   1. 接続を削除します（手順 3 の削除のコマンド）。
   2. **Installed GitHub Apps** で **Google Cloud Build** をアンインストールします。
   3. **Authorized GitHub Apps** で **Google Cloud Build** を取り消します（Revoke）。

#### Azure: Azure DevOps の組織、プロジェクト、GitHub との接続

ここでの作業はすべてブラウザで行います。Azure DevOps は、同じメールアドレスを **2 つのアカウント**として扱います。個人の Microsoft アカウントと、Microsoft Entra のテナント（「既定のディレクトリ」）のメンバーです。組織は個人のアカウントで作り、その後テナントに接続します。接続した後は、テナントのメンバーとして組織を開きます。2 つのアカウントは、プロフィール（表示される名前や国が違うことがあります）も組織の一覧も別々です。

| 画面 | URL | 内容 |
|---|---|---|
| プロフィールと組織の一覧 | `https://aex.dev.azure.com` | プロフィール、**Microsoft account** とテナントを切り替えるドロップダウン、そのアカウントの組織の一覧。選んでいるアカウントの一覧に組織がないときは、必ず **Create new organization** が表示されます |
| 組織 | `https://dev.azure.com/$ADO_ORG` | 組織のプロジェクトの一覧と、**Organization settings**（左下） |
| プロジェクト | `https://dev.azure.com/$ADO_ORG/$ADO_PROJECT` | プロジェクトと、**Project settings**（左下。**Organization settings** とは別のページ） |

1. Azure ポータルで自分のアカウントを確認します。**Microsoft Entra ID** → **概要** にテナント（通常は「既定のディレクトリ」）が表示されます。**ユーザー** で、自分のアカウントの **ユーザーの種類** が **メンバー** であることを確認します（ゲストでは組織を接続できません）。
2. 組織を作ります。
   1. <https://aex.dev.azure.com> を開き（<https://dev.azure.com> からも移動します。Azure ポータルからは **Azure DevOps organizations** → **My Azure DevOps Organizations**）、Azure ポータルと**同じアカウント**でサインインします。プロフィールの画面が開き、名前の下のドロップダウンには **Microsoft account** と表示されます。
   2. **Create new organization** → **Continue**（利用規約）を選びます。
   3. 名前に `$ADO_ORG` を入れ、プロジェクトをホストする地域（例: East Asia）を選び、表示された文字を入力して **Continue** を選びます。

   Azure のサブスクリプションは不要です。サブスクリプションを紐付けるのは、有料の機能（並列ジョブの追加など）を使うときだけです（**Organization settings** → **Billing**）。
3. プロジェクトを作ります。次の画面は **Create a project to get started** です。Project name に `$ADO_PROJECT` を入れ、**Visibility** は **Private** のまま **Create project** を選びます。プロジェクトのトップページ（「Welcome to the project!」）が開きます。そこで操作することはありません。
4. 組織をテナントに接続します。
   1. 画面上部のパンくずリストで組織名（`$ADO_ORG`）を選び、左下の **Organization settings** → **Microsoft Entra** を開きます。**Connect directory** と表示されます（まだ接続していない状態）。
   2. **Connect directory** → 手順 1 のテナントを選び、**Connect** を選びます。組織の中身は消えません。
   3. 求められたら **Sign out** を選びます。
5. サインインし直し、テナントのメンバーとして組織を開きます。
   1. aex.dev.azure.com ではなく、`https://dev.azure.com/$ADO_ORG` を**直接**開き、同じメールアドレスでサインインします。アカウントの種類を聞かれたら、「職場または学校アカウント」を選びます。
   2. 組織の画面に、プロジェクト `$ADO_PROJECT` が表示されます。右上のイニシャルが前と違うことがありますが、テナントのメンバーのプロフィールだからです。
   3. **Organization settings** → **Microsoft Entra** に、テナント名が表示されていることを確認します。
   4. `https://dev.azure.com/$ADO_ORG` をブックマークします。<https://aex.dev.azure.com> の一覧は、**Microsoft account** とテナントのどちらを選んでも空のまま、**Create new organization** が表示されることがあります。**組織を作り直さず**、URL で開いてください。
6. プロジェクトから GitHub に接続します（手順 5 のとおり、テナントのメンバーとして開きます）。
   1. `https://dev.azure.com/$ADO_ORG/$ADO_PROJECT` → 左下の **Project settings** → **Boards** → **GitHub connections** を開きます。
   2. **New connection** → **GitHub** を選び、`$GITHUB_OWNER` で GitHub にサインインし、求められたら承認します。
   3. GitHub App のインストールを求められたら、**Only select repositories** → `$GITHUB_REPO` を選びます。Azure DevOps 側でも `$GITHUB_REPO` だけを選んで保存します。
   4. 一覧に、接続 `$GITHUB_OWNER`（認証方式 **GitHub App**、リポジトリ `$GITHUB_OWNER/$GITHUB_REPO`）が表示されます。

   GitHub の <https://github.com/apps/azure-pipelines> から始めないでください。そこから始めると **Setup your Azure Pipelines project** の画面が開きます。この画面は新しい組織を作るためのもので、テナントに接続した組織は選べません。この画面が開いた場合は、**Continue** を押さずに閉じてください。
7. パイプラインが使うサービス接続を確認します。同じ **Project settings** で、**Pipelines** → **Service connections** を開きます。
   - 名前が `github.com_$GITHUB_OWNER`（例: `github.com_Otazoman`）で、種類が **GitHub — using azure pipelines app** の接続があることを確認します。この名前を cdktn の設定に使います。ID は不要です（cdktn が名前から検索します）。
   - 手順 6 の **GitHub connections** の接続と、このサービス接続は別のものです。cdktn が使うのはサービス接続だけです。
   - サービス接続がない場合は、プロジェクトの左メニューの **Pipelines** → **Create Pipeline** → **GitHub** を選び、`$GITHUB_REPO` を選びます。App の承認を求められたら承認し、**Configure your pipeline** の画面は保存せずに閉じます（パイプラインは cdktn が作ります）。その後、もう一度確認します。

   CLI で確認する場合（`az login` でテナントのメンバーとしてサインインして）:

   ```bash
   az devops service-endpoint list --organization "https://dev.azure.com/$ADO_ORG" \
     --project "$ADO_PROJECT" \
     --query "[].{name:name, type:type, auth:authorization.scheme}" --output table
   ```

   GitHub App の接続は、種類が `GitHub`、認証方式が `InstallationToken` です。

8. cdktn を実行するサービスプリンシパルを、組織に追加します。ビルドのエージェントプール（Managed DevOps Pool）は作成時に組織に登録されるため、cdktn の ID（`.env.<環境名>` の `ARM_CLIENT_ID`）が、下の権限を持つメンバーである必要があります。`.env.<環境名>` は変更しません。
   1. ホストで表示名を調べます（コンテナには Azure CLI がありません。先に `az login` します）。`ARM_CLIENT_ID` の値は表示されません。

      ```bash
      cd <リポジトリの直下>
      ARM_CLIENT_ID="$(grep '^ARM_CLIENT_ID=' .env.<環境名> | cut -d= -f2- | tr -d "\"'")"
      az ad sp show --id "$ARM_CLIENT_ID" --query displayName --output tsv
      unset ARM_CLIENT_ID
      ```

      Azure ポータルで調べる場合は、**Microsoft Entra ID** → **アプリの登録** → **すべてのアプリケーション** で、**アプリケーション (クライアント) ID** が `ARM_CLIENT_ID` と同じものの表示名です。`az ad sp create-for-rbac` で作ったサービスプリンシパルの名前は `azure-cli-<日時>` です。分かりやすい名前（例: `cdktn-dev`）に変える場合は、追加する前にそこで変えます（ID は変わりません）。
   2. `https://dev.azure.com/$ADO_ORG` → **Organization settings** → **Users** → **Add users** を開き、**Users or Service Principals** に表示名、**Access level** に **Basic**、**Add to projects** に `$ADO_PROJECT`、**Azure DevOps Groups** に **Project Administrators** を指定して **Add** を選びます（メールの招待はサービスプリンシパルには関係ありません）。
   3. **Organization settings** → **Pipelines** → **Agent pools** → **Security** → **Add** で、サービスプリンシパルにロール **Administrator** を付けます。
   4. プロジェクト → **Project settings** → **Service connections** → `github.com_$GITHUB_OWNER` → **⋮** → **Security** → **User permissions**（**Project** タブ）→ **Add** で、サービスプリンシパルにロール **Administrator** を付けます（パイプラインにこの接続の利用を許可するために必要）。一覧に、Access が **Assigned** で表示されます。**Pipeline permissions**（「No permitted pipelines」）はそのままにします。パイプラインを作るときに許可されます。

   8.3 と 8.4 は、必要と見込まれる最小限の権限です。Azure の CI/CD の最初の deploy で権限が足りないと表示されたら、追加して、この手順書を更新してください。

9. ビルドのエージェントのリソースプロバイダーを登録します。**サブスクリプションごとに 1 回**、Azure の CI/CD を初めて deploy する前に行います。あなたのアカウントでサインインした Azure CLI（Azure ポータルの Cloud Shell（上部の `>_`）か、`az login` した端末）で実行します。

   ```bash
   az provider register --namespace Microsoft.DevOpsInfrastructure
   az provider register --namespace Microsoft.DevCenter
   ```

   コマンドはすぐに「Registering is still on-going」と表示して終わります。登録は通常数分（長いと 15 分ほど）かかります。2 つとも `Registered` になるまで待ちます。

   ```bash
   for ns in Microsoft.DevOpsInfrastructure Microsoft.DevCenter; do
     until [ "$(az provider show --namespace "$ns" --query registrationState -o tsv 2>/dev/null)" = "Registered" ]; do
       echo "$ns: waiting..."; sleep 30
     done
     echo "$ns: Registered"
   done
   ```

   Azure CLI 自身が出す `SyntaxWarning`（Python 3.14 の環境などで出ます）は無視してかまいません。30 分以上 `Registering` のままの場合は、ポータルで状態を確認してください。

   画面で行う場合は、**サブスクリプション** → 対象のサブスクリプション → **設定** → **リソース プロバイダー** → `Microsoft.DevOpsInfrastructure` を選び **登録** を選びます。`Microsoft.DevCenter` も同じように登録し、状態が **Registered** になるまで待ちます。
10. サービスプリンシパル **DevOpsInfrastructure** のオブジェクト ID を `.env.<環境名>` に書きます。**Microsoft Entra のテナントごとに 1 回**の作業です（このサービスプリンシパルと ID は変わらず、同じテナントの環境では同じ値を使います）。`.env.<環境名>` を用意するとき、つまりコンテナを起動する前（1 章）に行います。Managed DevOps Pool は、このサービスプリンシパルを通してエージェントを VNet に接続するため、VNet に対する閲覧者とネットワーク共同作成者の権限が必要です。この 2 つは、cdktn がプールを作る前に自動で割り当てます。
    1. 手順 9 の後に、次を実行します（`Microsoft.DevOpsInfrastructure` の登録でテナントに現れます。何も表示されない場合は、数分待ってからもう一度実行します）。

       ```bash
       az ad sp list --display-name DevOpsInfrastructure --query "[0].id" -o tsv
       ```

       画面で調べる場合は、**Microsoft Entra ID** → **エンタープライズ アプリケーション** → フィルター **アプリケーションの種類 == エンタープライズ アプリケーション** を外す → `DevOpsInfrastructure` を検索 → **オブジェクト ID** です。
    2. `.env.<環境名>` に `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID=<オブジェクト ID>` を追加します。

    書かない場合は synth で警告が出て、2 つの権限を手作業で付けていない限り、プールの作成は失敗します。
11. アプリのリポジトリに `azure-pipelines.yml`（ビルド、ACR への push、`az containerapp update`）を追加します。パイプライン、その変数と利用許可は cdktn が作ります。パイプラインは `cicdTrigger.branches` への push で起動します。

#### cdktn の設定ファイルに値を書く

| 値 | ファイル | 項目 |
|---|---|---|
| `$GITHUB_OWNER`、`$GITHUB_REPO` | `src/config/backend/cicd.ts` | `appRepository`（全クラウドで共通） |
| ビルドを起動するブランチ | `src/config/backend/cicd.ts` | `cicdTrigger.branches`（`byEnv`。dev `dev`、stg `staging`、prod `prod`） |
| `$AWS_CONNECTION_NAME` | `src/config/backend/aws/cicd.ts` | `codebuild.codeConnectionName`（`byEnv`。既定は `multicloud-github`）。ARN は plan のときに名前から引きます |
| `$GCP_CONNECTION_NAME` | `src/config/backend/google/cicd.ts` | `githubTrigger.connectionName`（接続は `cloudbuildPrivatePool.location` のリージョン、つまり `$GCP_REGION` に作ります） |
| `$ADO_ORG`、`$ADO_PROJECT`、手順 7 のサービス接続の名前（`github.com_$GITHUB_OWNER`） | `src/config/shared/azure/cicd.ts` | `organization`、`project`、`githubServiceConnectionName`（`byEnv`）。手順 8 のサービスプリンシパルは設定ファイルへの記載不要（cdktn は `ARM_CLIENT_ID` / `ARM_CLIENT_SECRET` / `ARM_TENANT_ID` でサインインする） |
| 手順 10 のオブジェクト ID | `.env.<環境名>` | `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` |

`codeConnectionName` を空にすると、synth が警告を表示し、CodeBuild のプロジェクトは webhook なしで作られます（プライベートのリポジトリを読めません）。

## 6. 設定

すべての設定項目は [configuration/](configuration/README.md)（共通、AWS、Google Cloud、Azure、および [フロントエンド](configuration/frontend.ja.md)。英語）で説明しています。

環境ごとに違う値は、その値を書く場所で `byEnv()`（`src/config/environment.ts`）を使って書きます。例:

```ts
instanceType: byEnv({ dev: "t3.micro", stg: "t3.small", prod: "t3.medium" }),
build: byEnv({ default: false, stg: true }),   // 既定値 + 違う環境だけ
```

すべての環境で一意である必要がある名前（Key Vault、ACR、Azure Database のサーバー、ストレージアカウント）は、`envScopedName()` を使います。`dev` は名前をそのまま使い、ほかの環境では環境名を付けます。

全体の切り替えは `src/config/commonsettings.ts` にあります。

| 設定 | 内容 |
|---|---|
| `accounts` | 環境ごとのアカウント ID（2 章） |
| `vpnMode` | `"singleTunnel"`: トンネル 1 本の VPN と静的ルート。`"haBgp"`: BGP を使う HA VPN。既定値: `dev`・`stg` は `singleTunnel`、`prod` は `haBgp` |
| `useVpn` | VPN のリソースを作るかどうか |
| `awsToGoogle`、`awsToAzure`、`googleToAzure` | 2 つのクラウドを **直接** VPN でつなぎます。2 つを有効にすると（例: AWS–Azure と Google–Azure）、共通のクラウドがハブになり、残りの 2 つの間を BGP で中継します（`haBgp` のみ） |
| `hostZones` | プライベート DNS ゾーンと、クラウド間の DNS 転送を作ります |
| `clouds.<cloud>.enabled` | そのクラウドのネットワークと、その上のすべてを作ります（`<cloud>`: `aws`、`google`、`azure`） |
| `clouds.<cloud>.features` | クラウドごとの機能: `vms`、`dbs`（マネージド DB）、`storage`（ファイルストレージ）、`containers`（マネージドコンテナとそのロードバランサー）、`cicd`、`dns`（公開 DNS ゾーンとレコード）、`alerting`（通知先とアラーム）、`logArchive`（コンテナのログをオブジェクトストレージに保管） |

`haBgp` で使う、VPN のペアごとの BGP の内側のアドレス（APIPA）は `src/config/backend/vpn/addressplan.ts` に書きます。`npx jest __tests__/backend/addressplan.test.ts` で確認できます。ASN はクラウドごとに `src/config/backend/<cloud>/vpn.ts` に書きます。

機能は VPN の接続に依存しません。クラウドと機能が有効なら、`useVpn = false` でも作られます。

クラウドごとの設定（ネットワーク、VM のサイズ、DB エンジン、コンテナイメージ、ロードバランサー、VPN のパラメータなど）は、`src/config/backend/aws/`、`src/config/backend/azure/`、`src/config/backend/google/` にあります。

### リソースの名前

すべてのリソースの名前（Application Gateway のリスナーや IP 構成などのサブリソースも含む）は、そのリソースを作る機能の設定ファイルに書きます（例: VPN の名前は `src/config/backend/<cloud>/vpn.ts`、サブネットの名前は `src/config/backend/<cloud>/vpc*/subnets.ts`）。

- 項目の `name` がほかの設定から参照される論理名の場合、クラウド上の実際の名前は別に書きます（`resourceName`、またはその項目のために作るリソースの `names`）。
- 名前を省略すると、既定の名前 `<PROJECT_NAME>-<cloud>-<リソースの種類>[-<key>]` が作られます。名前は、リソースの命名規則（使える文字、最大の長さ）に合わせて調整されます。`PROJECT_NAME` は `src/config/naming.ts` にあります。
- クラウド側で決まっている名前（例: Azure の `GatewaySubnet`、`AzureBastionSubnet`、`privatelink.file.core.windows.net`）は変えられません。

名前を変えると、通常はクラウド側でリソースが作り直されます。名前を変えたときは、deploy の前に `cdktn diff` を確認してください。

ほとんどの項目の Terraform のアドレス（construct ID）は、項目の名前から作られます。名前を変えても Terraform に新しいリソースとして扱わせたくない場合は、`key` に以前の名前を書きます（例: `key: "old-name"`）。Azure Files の共有は `shareKey`、Container Apps の環境は `environmentKey` を使います。

## 7. 初回の deploy

その環境のコンテナ（1 章）の中で実行します。

最初の deploy の前に、有効にした機能の準備ができているかを確認します。

| 機能 | 確認すること |
|---|---|
| すべて | `.env.<環境名>` を、コンテナを起動する前に用意したこと（1 章）。コンテナの中で `npm install` と `cdktn get` を実行したこと |
| AWS の CI/CD | CodeConnections の接続が `AVAILABLE`、GitHub App の対象にリポジトリがある、IAM ユーザーに `codebuild` / `ecr` / `codeconnections` の権限がある（5 章「AWS」） |
| Google の CI/CD | API を有効にした（Service Networking を含む）、GitHub の接続が `COMPLETE`、cdktn のサービスアカウントに 3 つの IAM のロールがある（5 章「Google Cloud」） |
| Azure の CI/CD | 「Azure: Azure DevOps ...」の手順 1〜10（組織、プロジェクト、GitHub のサービス接続、組織へのサービスプリンシパルの追加、リソースプロバイダー、`AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID`）、ロールを割り当てる権限（5 章「Azure」）、アプリのリポジトリの `azure-pipelines.yml` |
| AWS の HTTPS のロードバランサー | 証明書があること（AWS マネージド証明書なら `features.dns`、または証明書ファイル（`IMPORT`））。ない場合は HTTP のパターンを使う（synth で警告が出る） |
| Azure の HTTPS の Application Gateway | `LETS_ENCRYPT`（既定）: `features.dns`（Key Vault は `features.dbs` がなくても作られる）、親ゾーンへの公開ゾーンの NS の登録（`state/<環境名>/parent-dns.json` があれば自動。なければ deploy が証明書のジョブを待つ間に登録する）、cdktn の ID がロールを割り当てられること。`IMPORT`: PFX ファイルと `AZURE_APPGW_SSL_CERT_PASSWORD` |
| Google の HTTPS のロードバランサー | `CERTIFICATE_MANAGER`（既定）: `features.dns`、親ゾーンへの公開ゾーンの NS の登録（`state/<環境名>/parent-dns.json` があれば自動）、Certificate Manager API。`IMPORT`: 証明書ファイル。ゾーンがないと証明書を作らない（synth で警告が出る） |
| フロントエンド: Azure の静的サイト | リソースグループ `rg_multicloud` がある（5 章「Azure」）。Basic SKU を使う場合は `AllowApplicationGatewayBasicSku` が `Registered`（1 章）。Azure で `features.frontend` と `features.dns` が有効 |
| フロントエンド: 公開名 | AWS の認証情報がある（公開名のゾーンは AWS の子アカウントにある）。親アカウントのポリシーの `ForAllValues` の一覧に公開名がある（5 章「公開 DNS のサブドメインの委任」、[frontend.ja.md](configuration/frontend.ja.md)） |
| フロントエンド: 証明書のアラート | `FRONTEND_ALERT_EMAILS`（または `ALERT_EMAILS`）の各アドレスの購読を、us-east-1 の SNS のトピック `<PROJECT_NAME>-frontend-cert-alerts` で確認した（AWS が確認のメールを送る） |

```bash
echo "$DEPLOY_ENV"      # このコンテナの環境
npx tsc --noEmit -p .   # 型チェック
cdktn diff base backend frontend # plan を確認する
cdktn deploy base backend frontend
```

deploy が権限のエラー（`AccessDenied`、`not authorized`、`403`、`setIamPolicy ... denied`）で止まった場合は、メッセージに出ている権限を付けて、もう一度 `cdktn deploy` を実行します。作成済みのリソースは state に記録されているので、二重には作られません。足りなかった権限は、この手順書に追記してください。

state は `state/<環境名>/base.tfstate`、`state/<環境名>/backend.tfstate`、`state/<環境名>/frontend.tfstate` に書き込まれます（Git の管理外。作業端末で管理してください）。

削除の手順と既知の問題は [operations.md](operations.md) を参照してください。
