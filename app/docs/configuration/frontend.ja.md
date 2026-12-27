# フロントエンドの設定

[English](frontend.md)

ディレクトリ：`src/config/frontend/`。フロントエンドのサイトは `frontend` スタック（`src/stacks/frontend/frontendstack.ts`）が作ります。このスタックは `base` だけに依存します。共通の決まり（`build`、`key`、`names`、名前による参照）は [README.ja.md](README.ja.md) にあります。AWS、Google、Azure の静的サイトを実装しています。

## サイト（`sites.ts`）

`frontendSiteConfigs`：公開サイトごとに 1 エントリー。各クラウドの部分は、そのクラウドの静的サイトを名前で参照します。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | サイトを作り、検証する | `boolean` | **必須** | `false`：検証も作成もしない。`true` でも、クラウドが有効で `clouds.<クラウド>.features.frontend` が `true`（`src/config/commonsettings.ts`）のときだけ作ります。そうでなければ警告を出して、サイトを飛ばします |
| `name` | サイトの論理名 | 文字列 | **必須** | |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | 名前を変えるときも保つ |
| `clouds.aws.staticSite` | サイトを配信する AWS の静的サイト（`src/config/frontend/aws/staticsites.ts`） | 作成対象の AWS 静的サイトの名前 | — | `aws/staticsites.ts` で `build: true` でなければ、synth がエラーで止まる |
| `clouds.google.staticSite` | サイトを配信する Google の静的サイト（`src/config/frontend/google/staticsites.ts`） | 作成対象の Google 静的サイトの名前 | — | AWS の `clouds.aws.staticSite` と同じ決まり |
| `clouds.azure.staticSite` | サイトを配信する Azure の静的サイト（`src/config/frontend/azure/staticsites.ts`） | 作成対象の Azure 静的サイトの名前 | — | AWS の `clouds.aws.staticSite` と同じ決まり |
| `clouds.aws.weight` | 公開の名前での AWS の重み | 0〜255 の整数 | `1`（`FRONTEND_DEFAULT_WEIGHT`） | `publicName` と一緒に使う（クラウドごと） |
| `clouds.google.weight`、`clouds.azure.weight` | Google、Azure も同じ | 0〜255 の整数 | `1` | 同上 |
| `healthCheck.path` | ヘルスチェックのパス | 文字列 | `/`（`FRONTEND_DEFAULT_HEALTH_PATH`）。`api.enabled` のとき `/api/readyz`（`FRONTEND_API_HEALTH_PATH`） | `publicName` と一緒に使う（各クラウド自身のホスト名を HTTPS で確認）。[API ルート](#api-ルートapi) を参照 |
| `healthCheck.requestInterval` | ヘルスチェックの間隔（秒） | 数値 | `30`（`FRONTEND_DEFAULT_REQUEST_INTERVAL`） | `publicName` と一緒に使う |
| `healthCheck.failureThreshold` | 外すまでの失敗回数 | 数値 | `3`（`FRONTEND_DEFAULT_FAILURE_THRESHOLD`） | `publicName` と一緒に使う |
| `publicName` | サイトを有効な全クラウドで提供する 1 つの名前（環境ごと、`byEnv`） | DNS 名 | なし（公開の名前なし） | 各クラウドに証明書が要る（`certificateConfig.enabled: true`）。Google・Azure は専用の入り口のみ。AWS はどの静的サイトでも可 | 有効なクラウドが 1 つもこの公開の名前を配信しなければ、警告を出して飛ばします（ゾーン、レコード、ヘルスチェックを作らない）。
| `zone.createZone` | `publicName` の Route 53 公開ゾーンを作る（AWS の子アカウント） | `true` | なし | `true` が必要（既存のゾーンは未対応） |
| `zone.delegateFromParent` | そのゾーンの NS レコードを親ゾーンに追加する | 真偽値 | なし | `state/<env>/parent-dns.json` が要る（[../getting-started.ja.md](../getting-started.ja.md)）。ない場合は NS を手で登録する（警告が出る） |
| `api` | API ルート：サイトの `/api` と `/api/*` を各クラウドの API に転送する | `{ enabled: 真偽値, hostNames?: { aws?, google?, azure? } }` | なし（API ルートなし） | 下の「API ルート（`api`）」を参照 |

`src/config/commonsettings.ts` で `enabled: false` のクラウドは、公開の名前の重み付けレコードに入りません。

### API ルート（`api`）

例（`src/config/frontend/sites.ts`、`feweb` サイト）：

```ts
api: { enabled: true },
```

サイトの各クラウドの部分は、`/api` と `/api/*` を同じクラウドの API に転送します。パスは書き換えません。API はすべてのパスを `/api` の下でも返すためです。ブラウザはサイト自身の名前で `/api/graphql` を呼ぶので、CORS は要りません。

クラウドの既定の API ホスト名は `api.<PUBLIC_DOMAIN>`（`src/config/shared/<クラウド>/common.ts`）です。別の名前にするには `hostNames.aws`、`hostNames.google`、`hostNames.azure` を設定します。

クラウドごとに作るもの：

- **AWS**：CloudFront のディストリビューションに、カスタムのオリジン（API のホスト名、HTTPS のみ）と、`/api` と `/api/*` のキャッシュの動作を作ります。キャッシュしません（マネージドポリシー `CachingDisabled`）。すべてのメソッドを許可し、ビューアーのヘッダー、Cookie、クエリ文字列を転送します（`Host` を除く。マネージドのオリジンリクエストポリシー `AllViewerExceptHostHeader`）。
- **Google Cloud**：グローバルのロードバランサーに、グローバルのインターネット NEG（API のホスト名、ポート 443）とバックエンドサービス（HTTPS）を作ります。そのカスタムのリクエストヘッダーで `Host` を API のホスト名に置き換えます。URL マップは `/api` と `/api/*` をこのバックエンドに送ります。専用のロードバランサーでは、すべてのホストにパスのマッチャーを付けます。グローバルのインターネット NEG には、ロードバランサーのヘルスチェックを付けません。
- **Azure**：Application Gateway に、API のホスト名を指すバックエンドプール（HTTPS 443、プローブ `/healthz`）を作ります。サイトを配信するリスナーに URL パスマップを付け、パスのルール `/api` と `/api/*` を入れます。ヘッダーを足す書き換えルールセットも作ります。

**ヘッダー**：`.env.<env>` に `ORIGIN_VERIFY_TOKEN` を設定すると、転送する要求に `X-Origin-Verify: <値>` が付きます。同じ値を持つ API は、このヘッダーがない要求を拒否します。変数を設定しないとヘッダーは付かず、API も確認しません。詳しくは [../operations.ja.md](../operations.ja.md) の「オリジン検証トークン」を参照してください。

**ヘルスチェック**：`api` を持つサイトは、既定で `/api/readyz` を確認します。API が止まったクラウドは、公開の名前の重み付けレコードからも外れます。ほかのサイトは `/` を確認します。`healthCheck.path` を書くと、どちらの既定値も上書きされます。AWS では、`ORIGIN_VERIFY_TOKEN` があり構築の段階 3 以降のとき、このヘルスチェックを us-east-1 のアラーム（`src/config/frontend/notification.ts` の `frontendNotifications.aws.apiHealth`）が監視し、フロントエンドの通知先に知らせます。AWS の ALB の死活監視はヘッダーを送れないための代わりです。`api` を持つサイトに `publicName` がないと、AWS の API が入口経由で監視されないという警告が出ます。

**制限**：

- AWS：`cloudfront.spaFallback: true` は API ルートと一緒に使えません。CloudFront のエラー応答が API の 403 と 404 の応答を置き換えてしまうため、synth はエラーで止まります。
- Azure（Basic SKU）：ゲートウェイのバックエンドプールは最大 5 個です。API ルートを持つサイトは 2 個使うので、上限を超えると synth はエラーで止まります。Basic SKU がパスのルールとヘッダーの書き換えを受け付けるかは、まだ確認していません。実際のデプロイで確認してください。

### セキュリティヘッダー（`securityheaders.ts`）

`src/config/frontend/securityheaders.ts` は、フロントエンドの入口（CloudFront、Google のグローバルロードバランサー、Azure の Application Gateway）ごとに同じ応答ヘッダーを付けます。付ける先は、すべての静的サイトの静的ファイルと、`/api/*` です（`Cache-Control` は `/api/*` だけ）。サイトごとに変える仕組みはありません。`enabled: false` にすると付けなくなり、入口は以前と同じ応答を返します。

| ヘッダー | 値 | 静的ファイル | `/api/*` |
|---|---|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'` | あり | あり |
| `Strict-Transport-Security` | `max-age=31536000` | 証明書のあるサイトだけ | 証明書のあるサイトだけ |
| `X-Content-Type-Options` | `nosniff` | あり | あり |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | あり | あり |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` | あり | あり |
| `X-Frame-Options` | `DENY` | あり | あり |
| `Cache-Control` | `no-store` | なし | あり |

- **Content-Security-Policy**: ページが読み込めるスクリプトとスタイルは、同じオリジンのファイルだけです。HTML の中の `<script>` と `<style>`、第三者のスクリプトやフォント（CDN、解析ツール）、`eval` は止まります。他のサイトによるフレームへの埋め込みや、他のオリジンへのフォームの送信も止まります。JavaScript が DOM に設定するスタイル（React の `style` プロパティ）は通る見込みです。変更の後は画面を確認してください。止まったリソースは、ブラウザーのコンソールにだけ表示されます。
- ポリシーを変えるには、設定の `contentSecurityPolicy` を編集して、フロントエンドを deploy します（`CDKTN_STACKS=base,frontend cdktn deploy base frontend`）。deploy の後、`curl -sI https://<サイト>/` と `curl -s -o /dev/null -D - https://<サイト>/api/readyz` で上の表のヘッダーが付いていることを確かめ、ブラウザーでも画面を確認してください。
- **HSTS**: HTTPS の応答だけに付き、証明書のあるサイトだけが付けます（Azure ではゲートウェイの証明書）。ブラウザーは、サイトのホスト名について 1 年間（31536000 秒）覚えます。`includeSubDomains` と `preload` は付けていません。そのため対象はホスト名だけで、ブラウザーの事前読み込みリストにも載りません。一度受け取ったブラウザーは、ヘッダーを外しても期限まで HTTPS だけで接続します。`includeSubDomains` を付ける前に、ドメイン配下のすべてのホスト名が HTTPS で応答することを確認してください。
- **`/api/*`**: API の応答に `Cache-Control: no-store` を付け、ブラウザーやプロキシーに保存させません。アプリの JSON の応答には `content-type` だけが付いています。
- **設定の場所**: AWS は、静的ファイル用（既定の動作）の応答ヘッダーのポリシーを CloudFront のディストリビューションごとに 1 つ作り、`/api/*` には専用のポリシーを付けます。CSP・HSTS・`nosniff`・Referrer・フレームのオプションはポリシーのセキュリティの設定に、`Permissions-Policy` と `Cache-Control` はカスタムヘッダーに入ります。Google は、サイトのバックエンドバケットと API のバックエンドサービスの `customResponseHeaders` に入ります。URL マップは複数のサイトで共有されるため変えていません。Azure は、リスナーの既定の経路に書き換えルールセット `static-headers-<サイト>`、`/api` のパスルールに `api-headers-<サイト>` を付けます（`ORIGIN_VERIFY_TOKEN` があれば、`api-headers-<サイト>` は `X-Origin-Verify` も付けます）。リダイレクト（HTTP から HTTPS）のリスナーには付けません。

### サイトの CI/CD（`cicd.ts`、機能 `frontendCicd`）

`src/config/frontend/cicd.ts`（`frontendCicdConfig`）に、各クラウドがサイトをビルドしてアップロードする方法を書きます。`src/stacks/frontend/cicd.ts` が作り、`frontendstack.ts` から呼ばれます。各クラウドは、そのクラウドのサービスでフロントエンドのリポジトリをビルドし、環境のブランチへの push で、そのクラウドのサイトへアップロードします。VPC は使わず、鍵は保存しません。

クラウドごとに次の条件をすべて満たすときだけ CI/CD を作ります。

- `clouds.<cloud>.enabled` が有効で、`clouds.<cloud>.features.frontendCicd` が有効（`src/config/commonsettings.ts`。既定ではすべてのクラウドで無効）。
- そのクラウドがサイトをビルドする（`sites.ts` の `clouds.<cloud>` があり、`features.frontend` が有効）。

フラグは有効でもビルドするサイトがないクラウドには、警告を出して何も作りません。

クラウドごとに作るもの：

- **AWS**：CodeBuild プロジェクト（VPC なし、特権モードなし）、そのビルドロール、CloudWatch Logs のロググループ、ブランチへの push で起動する webhook。ロールに許可するのは、自分のロググループへの書き込み、CodeConnections 接続の利用、サイトのバケットのオブジェクトの一覧・書き込み、サイトの CloudFront ディストリビューションの無効化だけです。環境変数は `S3_BUCKET` と `CLOUDFRONT_DISTRIBUTION_ID`。ビルドは `buildspec.yml` を読みます。
- **Google Cloud**：プロジェクトの `logging.logWriter` と、サイトのバケットだけの `storage.objectAdmin` と `storage.legacyBucketReader`（`gcloud storage rsync` がバケットの情報を読むため）を持つサービスアカウント、既存の接続を使う 2nd gen のリポジトリ、ブランチ用の（リージョナルな）Cloud Build トリガー。ビルドは `cloudbuild.yaml` を読み、置換変数 `_GCS_BUCKET` を受け取ります。
- **Azure**：サイトのストレージアカウントだけに Storage Blob Data Contributor を持つユーザー割り当てマネージド ID、Azure DevOps のサービス接続（ワークロード ID フェデレーション。シークレットなし）とそのフェデレーション資格情報、パイプライン（`azure-pipelines.yml`、変数 `STORAGE_ACCOUNT`）。Microsoft がホストするプール "Azure Pipelines" で動き、サービス接続の使用を許可されます。

ブランチは環境ごとに `branches` で決めます。`dev` は `["dev"]`、`stg` は `["staging"]`、`prod` は `["prod"]` です。いずれも完全一致のブランチ名です。

GitHub との接続は、バックエンドが使っているものです。フロントエンドのリポジトリ（`Otazoman/multipleclouds-frontend-app`）を、AWS の CodeConnections 接続、Google Cloud Build の接続、Azure DevOps の GitHub サービス接続のすべてでカバーしておく必要があります（[getting-started.ja.md](../getting-started.ja.md) を参照）。新しい接続は作りません。

設定（`src/config/frontend/cicd.ts`）：

| 項目 | 説明 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `name` | 論理名（構成要素の ID と既定のリソース名） | 文字列 | `feweb` | |
| `site` | ビルドしてアップロードするフロントエンドのサイト | `sites.ts` のビルドするサイトの名前 | `feweb` | 違う場合、フラグが有効なクラウドがあると合成が止まる |
| `repository.owner`、`repository.name` | フロントエンドアプリケーションの GitHub リポジトリ | 文字列 | `Otazoman`、`multipleclouds-frontend-app` | |
| `branches` | ビルドを起動するブランチ（環境ごと） | 完全一致のブランチ名のリスト | `dev` / `staging` / `prod`（`byEnv`） | |
| `aws.codeConnectionName` | GitHub への CodeConnections 接続（名前で探す） | 文字列 | `multicloud-github` | バックエンドと同じく手で作る |
| `aws.computeType` | CodeBuild のコンピュートタイプ | CodeBuild の値 | `BUILD_GENERAL1_SMALL` | |
| `aws.image` | CodeBuild のイメージ（Node.js 22 を含むこと） | CodeBuild のイメージ識別子 | `aws/codebuild/amazonlinux-x86_64-standard:5.0` | Amazon Linux 2 のイメージは Node.js 22 を一覧に載せていない |
| `aws.buildspec` | リポジトリのビルド定義 | パス | `buildspec.yml` | |
| `aws.logRetentionInDays` | ビルドログの保存日数 | CloudWatch Logs の値 | `30` | |
| `google.connectionName` | GitHub への Cloud Build 接続（2nd gen） | 文字列 | `multicloud-github` | `google.location` にある接続 |
| `google.location` | 接続とトリガーのリージョン | リージョン | `asia-northeast1`（共通の `LOCATION`） | |
| `google.filename` | リポジトリのビルド定義 | パス | `cloudbuild.yaml` | |
| `azure.githubServiceConnectionName` | Azure DevOps プロジェクトの GitHub サービス接続 | 文字列 | `src/config/shared/azure/cicd.ts` の値 | |
| `azure.azureServiceConnectionName` | サブスクリプションへの Azure DevOps サービス接続 | 文字列 | `frontend-deploy` | `azure-pipelines.yml` の `azureSubscription` と一致させる |
| `azure.ymlPath` | リポジトリのビルド定義 | パス | `azure-pipelines.yml` | |
| `azure.agentPoolName` | エージェントプール | 文字列 | `Azure Pipelines` | Microsoft がホストするプール。作成するものはない |
| `names.awsRole`、`names.awsProject`、`names.googleServiceAccount`、`names.googleTrigger`、`names.azureIdentity`、`names.azurePipeline` | リソース名（任意） | 文字列 | `<PROJECT_NAME>-<クラウド>-<種類>-<name>` | Google のサービスアカウント ID は 30 文字以内 |

ビルド定義はフロントエンドのリポジトリにあります（`buildspec.yml`、`cloudbuild.yaml`、`azure-pipelines.yml`）。サイトに内容が入るまでに、各パイプラインを一度手で実行する必要があります（[operations.ja.md](../operations.ja.md) を参照）。

### 公開の名前（`publicName`）

例（`src/config/frontend/sites.ts`、環境ごとの dev の名前）：

```ts
publicName: byEnv({ default: undefined, dev: "feweb.tohonokai.com" }),
zone: { createZone: true, delegateFromParent: true },
```

`publicName` を持つ built サイトで作るもの：

- **ゾーン**：子の AWS アカウント（フロントエンドのプロバイダー）に、名前の Route 53 公開ホストゾーン。`delegateFromParent` のとき、その NS レコードを親ゾーンに書きます（`ns-delegation-<名前>`、UPSERT）。
- **証明書**：公開の名前は各クラウドの証明書の SAN になります。ACM（AWS）は新しいゾーンで検証します。Google は DNS 認証のレコードを Route 53 のゾーンに書きます。Azure の Let's Encrypt ジョブは公開の名前を要求し、`_acme-challenge.<公開の名前>` は（Route 53 の）`_acme-challenge-public.<Azure のホスト名>` への CNAME です。lego はこれをたどります（lego v4.35.2 は既定で CNAME に対応）。
- **重み付けレコード**：名前のゾーンに、クラウドごとの `A` レコードを 1 つずつ。`set_identifier` はクラウド、`weight` と、そのクラウド自身のホスト名に対する Route 53 ヘルスチェック（HTTPS、`healthCheck.*`）。AWS は CloudFront へのエイリアス、Google と Azure はロードバランサー・Application Gateway の IP への `A` レコードです。

**運用者の作業（親アカウント、`delegateFromParent` を使う最初のデプロイの前）**：`parent-dns.json` のロールが新しい名前の NS レコードを変更できるように、ポリシーの Route 53 の条件に名前を足します（既存の名前は残す）。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "route53:ChangeResourceRecordSets",
      "Resource": "arn:aws:route53:::hostedzone/<親のホストゾーン ID>",
      "Condition": {
        "ForAllValues:StringEquals": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": [
            "<既存の名前>",
            "feweb.tohonokai.com"
          ]
        }
      }
    }
  ]
}
```

`cdktn deploy` の前に、親アカウントのポリシーを確認してください（デプロイは利用者が行います）。`ForAllValues` の一覧には、ロールが変更する名前をすべて入れます。

### 重み付けレコードの混在（dev で確認）

エイリアスレコード（AWS）と通常の `A` レコード（Google、Azure）を、それぞれヘルスチェック付きで 1 つの重み付けセットに混ぜる構成は未確認です。dev で、Route 53 がエイリアスレコードにヘルスチェックを付けられること、ヘルスチェックが失敗したクラウドが答えから外れることを確認してください（FEAT-05 §12）。

### 証明書の期限と更新の監視（`notification.ts`）

`src/config/frontend/notification.ts`：宛先の既定は `ALERT_EMAILS`（`src/config/shared/notifications.ts`）。フロントエンドの通知だけ別の宛先にするには `.env.<env>` に `FRONTEND_ALERT_EMAILS`（カンマ区切り）を設定します。

| クラウド | 内容 | 閾値の設定 |
|---|---|---|
| AWS | CloudFront の証明書ごとの `DaysToExpiry` アラーム（メトリクスと SNS トピックは us-east-1） | `aws.expiryThresholdDays`（30） |
| Google | 専用の入り口のサイトのホスト名を `validateSsl` で監視する稼働監視と、SSL 証明書の残り期間のアラート（宛先ごとのメールチャネル） | `google.expiryThresholdDays`（30） |
| Azure | フロントエンドの Log Analytics ワークスペース（更新ジョブのログ、保持 `azure.logAnalytics.retentionInDays`、既定 30 日）と、更新失敗時のスケジュールされたクエリのアラート（アクショングループ） | `azure.logAnalytics.retentionInDays` |

Azure の更新アラートは、スケジュールされたクエリのルールが 2 つ（同じアクショングループ、15 分の時間枠、一致すれば通知）です。

1. **コンソールの行**（ジョブ自身の失敗）。`scripts/azure/cert-renew.sh` の `[cert-renew]` の行のうち、失敗を報告するもの：`returned HTTP`（Key Vault）または `ERROR`（lego）。テーブルは `ContainerAppConsoleLogs_CL`：

   ```kusto
   ContainerAppConsoleLogs_CL
   | where Log_s has "[cert-renew]" and (Log_s has "returned HTTP" or Log_s has "ERROR")
   ```

   このスクリプトはバックエンドの更新ジョブと共用なので、このアラートのために変更していません。これらの行を出さない失敗は、Container Apps が `Error` のシステムメッセージを書く場合にだけルール 2 で拾えます。

2. **ジョブの環境のシステムエラー**（スクリプトには見えない失敗：イメージの取得、コンテナの起動、リビジョンのエラー）。テーブルは `ContainerAppSystemLogs_CL`。環境名（`EnvironmentName_s`）と、Container Apps が書く `Error` のメッセージで絞り込みます：

   ```kusto
   ContainerAppSystemLogs_CL
   | where EnvironmentName_s == "<フロントエンドの証明書用環境の名前>" and Log_s has "Error"
   ```

テーブル名と列名は、Log Analytics を送り先にした Container Apps で Microsoft が文書化しているもの（`ContainerAppSystemLogs_CL`、`ContainerAppConsoleLogs_CL`、`ContainerAppName_s`、`EnvironmentName_s`、`Log_s`）です。Microsoft のログ監視のページには、ジョブの実行が失敗したときの理由は載っていません。そのためルール 2 は、文書化された `Error` のメッセージに一致させています（ジョブ実行の理由には一致しません）。失敗した実行がどのメッセージを書くかは、dev で更新を失敗させ、ジョブ名で `ContainerAppSystemLogs_CL` を検索して確認してください。

両ルールは、クエリの検証なし（`skipQueryValidation`）で作成されます。`_CL` テーブルは最初のログが届いたときに初めて現れるためです。そのためクエリに誤りがあっても、デプロイでは報告されません。最初のログが届いたら、Log Analytics で両方のクエリを実行して確認してください。

## AWS の静的サイト（`aws/staticsites.ts`）

`awsStaticSiteConfigs`：サイトごとに 1 エントリー。1 エントリーは、非公開の S3 バケット 1 つと、それを配信する CloudFront ディストリビューション 1 つ（オリジンアクセスコントロール）を作ります。サイトのホスト名は、それを含む AWS の公開ゾーンに A・AAAA のエイリアスレコードを持ちます。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | サイトを作り、検証する | `boolean` | **必須** | |
| `name` | 論理名。`sites.ts` から参照する | 文字列 | **必須** | 作成対象の AWS 静的サイトの中で一意 |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | |
| `names.bucket` | S3 バケット名 | 文字列 | 自動：`<PROJECT_NAME>-aws-frontend-bucket-<key>` の接頭辞（37 文字以内、末尾は `-`）。AWS が一意な接尾辞を付ける | S3 のバケット名は全世界で一意。正確な名前を使うなら指定する |
| `names.distribution` | ディストリビューションの Name タグ | 文字列 | `<PROJECT_NAME>-aws-frontend-distribution-<key>` | CloudFront には名前がないため、`Name` タグに使う |
| `names.originAccessControl` | オリジンアクセスコントロールの名前 | 文字列 | `<PROJECT_NAME>-aws-frontend-oac-<key>` | |
| `hostName` | サイトを公開する名前 | ドメイン名 | `<name>.<PUBLIC_DOMAIN>`（`src/config/shared/aws/common.ts`） | 作成対象の AWS 公開ゾーン（`src/config/publiczones.ts`）に含まれること。なければ synth がエラーで止まる。作成対象のサイトの中で一意 |
| `certificateConfig.enabled` | `hostName` の証明書を作る | `boolean` | **必須** | `true` には `clouds.aws.features.dns` が必要（AWS の公開ゾーンは、その場合だけ base スタックが作る）。なければ synth がエラーで止まる。`false`：CloudFront の既定ドメイン（`xxxx.cloudfront.net`）で、CloudFront の既定の証明書を使って配信する。エイリアスも DNS レコードも作らない |
| `certificateConfig.mode` | 証明書の取得方法 | `"AWS_MANAGED"` \| `"IMPORT"` | **必須** | `AWS_MANAGED`：ACM が `hostName` のゾーンで DNS 検証して発行する。`IMPORT`：下のファイルを ACM に取り込む |
| `certificateConfig.certificatePath` | `IMPORT`：証明書ファイル | パス | — | synth のときに読む |
| `certificateConfig.privateKeyPath` | `IMPORT`：秘密鍵ファイル | パス | — | synth のときに読む。コミットしない |
| `certificateConfig.certificateChainPath` | `IMPORT`：チェーンファイル | パス | — | 省略可 |
| `cloudfront.priceClass` | 使うエッジロケーションの範囲 | `"PriceClass_All"` \| `"PriceClass_200"` \| `"PriceClass_100"` | `PriceClass_200` | |
| `cloudfront.defaultRootObject` | `/` で配信するオブジェクト | 文字列 | `index.html` | |
| `cloudfront.spaFallback` | 403 と 404 の応答を `/index.html`（ステータス 200）で返す | `boolean` | `false` | シングルページアプリケーション向け |
| `forceDestroy` | destroy のとき、バケットの中身ごと削除する | `boolean` | **必須** | `byEnv` を使える。`false` の場合は中身が残り、空にするまで destroy は失敗する |
| `tags` | バケットとディストリビューションに付ける追加のタグ | マップ | — | `Name` と `ManagedBy: "CDKTN"` は常に付く |

証明書は、どちらのモードでも `us-east-1` に作ります（CloudFront がそのリージョンの証明書を要求するため）。作成対象のサイトごとに、次のリソースを作ります：パブリックアクセスをすべてブロックしたバケット、所有権の設定（バケット所有者を強制）、AES256 の暗号化、オリジンアクセスコントロール、ディストリビューション、バケットポリシー（このディストリビューションだけが読める）。証明書があるときは A・AAAA のエイリアスレコードも作ります。

出力：バケット名、ディストリビューション ID、ディストリビューションのドメイン名（`aws-static-<key>-bucket-name`、`aws-static-<key>-distribution-id`、`aws-static-<key>-distribution-domain`）。

## Google の静的サイト（`google/staticsites.ts`、`google/loadbalancers.ts`）

`googleStaticSiteConfigs`：サイトごとに 1 エントリー。1 エントリーは、非公開の Cloud Storage バケット 1 つを作り、それを**グローバル外部 Application Load Balancer** のバックエンドバケットで配信します。サイトは `dedicated`（専用の LB を持つ）か `shared`（`googleFrontendLbConfigs` の LB を、複数のサイトで共有する）のどちらかです。サイトのホスト名は、それを含む Google の公開ゾーンに、LB の固定 IP を指す A レコードを持ちます。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | サイトを作り、検証する | `boolean` | **必須** | |
| `name` | 論理名。`sites.ts` から参照する | 文字列 | **必須** | 作成対象の Google 静的サイトの中で一意 |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | |
| `names.bucket` | バケット名 | 文字列 | `<PROJECT_NAME>-frontend-<key>`（`src/config/shared/google/common.ts` の `PROJECT_NAME`。Google のプロジェクト ID） | Cloud Storage のバケット名は全世界で一意。最大 63 文字で、`google` を含めない。違えば synth がエラーで止まる。既定の名前が使われていれば指定する |
| `names.backendBucket` | バックエンドバケットの名前 | 文字列 | `<PROJECT_NAME>-google-frontend-backend-bucket-<key>`（`src/config/naming.ts` の `PROJECT_NAME`） | |
| `hostName` | サイトを公開する名前 | ドメイン名 | `<name>.<PUBLIC_DOMAIN>`（`src/config/shared/google/common.ts`） | 作成対象の Google 公開ゾーン（`src/config/publiczones.ts`）に含まれること。作成対象のサイトの中で一意 |
| `location` | バケットのロケーション | 文字列（例：`ASIA-NORTHEAST1`） | **必須** | |
| `entry` | サイトの LB | `{ type: "dedicated", certificateConfig }` \| `{ type: "shared", lbName }` | **必須** | `dedicated`：サイト専用の LB を作り、`hostName` の証明書を持つ。`shared`：`lbName` は `loadbalancers.ts` の作成対象のエントリーでなければ synth がエラーで止まる |
| `website.mainPageSuffix` | バケットのメインページ | 文字列 | `index.html` | |
| `website.notFoundPage` | バケットの見つからないときのページ | 文字列 | — | |
| `spaFallback` | シングルページアプリケーション：見つからないページを `index.html` にする | `boolean` | `false` | 下の注記を参照 |
| `enableCdn` | バックエンドバケットで Cloud CDN を使う | `boolean` | `false` | |
| `forceDestroy` | destroy のとき、バケットの中身ごと削除する | `boolean` | **必須** | `byEnv` を使える。`false` の場合は中身が残り、空にするまで destroy は失敗する |
| `labels` | バケットのラベル | マップ | — | `managed_by = "cdktn"` は常に付く |

共有の LB（`loadbalancers.ts`）は `googleFrontendLbConfigs` に並びます。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | LB を作り、検証する | `boolean` | **必須** | 作成対象のサイトがどれも使わない構築済みの LB は、警告を出して飛ばす（何も作らない） |
| `name` | 論理名。`entry.lbName` から参照する | 文字列 | **必須** | |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | |
| `names.staticIp` / `urlMap` / `httpsProxy` / `sslPolicy` / `httpProxy` / `forwardingRule` / `certificateMap` | リソース名 | 文字列 | `<PROJECT_NAME>-google-frontend-<種類>-<key>`（`src/config/naming.ts` の `PROJECT_NAME`） | 専用のサイトも、自分の鍵で同じ既定値を使う |
| `certificateConfig.enabled` | サイトのホスト名すべてに証明書を付け、443 で HTTPS にする | `boolean` | **必須** | `true` には `clouds.google.features.dns` が必要。`false`：80 の HTTP だけ。証明書はない |
| `certificateConfig.mode` | `"CERTIFICATE_MANAGER"` \| `"IMPORT"` | **必須** | `CERTIFICATE_MANAGER`：ホスト名すべてを含む Google 管理の証明書を 1 つ。`IMPORT`：ホスト名すべてを含む証明書ファイルの組を 1 つ |
| `certificateConfig.certificatePath` / `privateKeyPath` | `IMPORT`：PEM ファイル | パス | — | synth のときに読む。鍵はコミットしない |
| `labels` | 固定 IP のラベル | マップ | — | |

専用のサイトの `entry.certificateConfig` は、LB の `certificateConfig` と同じ項目です（`hostName` の証明書を 1 つ持つ）。

作成対象のサイトごとに作るもの：バケット（均一なバケットレベルのアクセス制御、公開アクセス防止 `enforced`、ウェブサイトの設定）、バックエンドバケット、そして LB のサービスエージェント `service-<プロジェクト番号>@https-lb.iam.gserviceaccount.com` に、そのバケットの読み取り専用ロール `roles/storage.objectViewer` を付ける IAM バインディング。バケットは非公開のままで、`allUsers` には付与しません。バインディングはバックエンドバケットの後に作ります。サービスエージェントは、バックエンドバケットを 1 つ作ったときに初めて存在するためです。

LB ごとに作るもの：グローバルの固定 IP、URL マップ（最初のサイトが既定。共有の LB は、ホスト規則でホスト名ごとにサイトへ振り分ける）、そして次のどちらか。

- 証明書があるとき：ホスト名ごとのエントリーを持つ証明書マップ、マップと SSL ポリシー（`MODERN` プロファイル、TLS 1.2 以上）を使う HTTPS プロキシ（443）、HTTPS へリダイレクトする URL マップを持つ HTTP プロキシ（80）。
- 証明書がないとき：HTTP プロキシ（80）だけ。

証明書は、ロケーション `global` の Certificate Manager の証明書です。`CERTIFICATE_MANAGER` は、ホスト名ごとに DNS 認証（`PER_PROJECT_RECORD`）を使い、その CNAME レコードを Google の公開ゾーンに書きます。発行と更新は Google が行います。`IMPORT` は PEM ファイルを自己管理の証明書として取り込みます（Google は更新しません。期限を監視してください）。バックエンドの LB の、リージョンの証明書には影響しません。

出力：バケット名、バックエンドバケット名、LB の IP（`google-static-<key>-bucket-name`、`google-static-<key>-backend-bucket-name`、`google-static-<key>-lb-ip`）。

注記：

- `spaFallback` は、バケットの `notFoundPage` を `index.html` にします。確認できた Google のドキュメントには、バックエンドバケットの場合に LB がバケットの見つからないページを返すかどうかの記載がありません。そのため未確認です。最初の構築のあとで確かめてください。URL マップのカスタムエラー応答は使っていません。今使っているプロバイダーのバージョンにはパスの指定がなく、`/index.html` を返せないためです。
- バケットは LB からだけ読まれます。Google のドキュメントは、プライベートなバックエンドバケットを、LB のサービスエージェントの読み取り専用アクセスとして説明しています（https://docs.cloud.google.com/load-balancing/docs/https/ext-load-balancer-backend-buckets）。

## Azure の静的サイト（`azure/staticsites.ts`、`azure/appgateways.ts`、`azure/network.ts`、`azure/keyvault.ts`）

`azureStaticSiteConfigs`：サイトごとに 1 エントリー。各エントリーは、1 つのストレージアカウント（静的サイト `$web`）を作り、フロントエンド専用の VNet（`azure/network.ts`）の **Application Gateway** で配信します。サイトは `dedicated`（サイト専用の Gateway）か `shared`（`azureFrontendAppGwConfigs` の Gateway を複数のサイトで共有。ホスト名ごとの HTTPS リスナー）のどちらかです。ホスト名には、それを含む Azure の公開ゾーンに、Gateway の公開 IP への A レコードを作ります。

複数の Gateway（専用サイトと共有 Gateway）は、フロントエンドの VNet の Gateway 用 subnet（`10.200.0.0/24`、v2 では `/24` を推奨）を共有します。Gateway ごとに、パブリック IP、ID、証明書、更新ジョブ、リスナーの上限（Basic は Gateway 1 つあたりリスナー 5、ルーティング規則 5）を持ちます。同じリソース名になる Gateway が 2 つ以上ある場合（例：専用サイトのキーが共有 Gateway のキーと同じ）は synth が止まります。

**最初の deploy の前に、リソースグループを手で作ってください。** cdktn は作りません。名前は `frontendAzureNetworkConfig.resourceGroupName`（既定は `src/config/shared/azure/common.ts` の `RESOURCE_GROUP`）です。フロントエンドのリソースはこのグループに作られます。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | サイトを作り、検査する | `boolean` | **必須** | |
| `name` | 論理名。`sites.ts` から参照する | 文字列 | **必須** | 作成対象の Azure 静的サイトの中で一意 |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | |
| `names.storageAccount` | ストレージアカウント名 | 3〜24 文字の小文字英数字 | `<PROJECT_NAME>azurefe<key>` | ストレージアカウント名は全世界で一意。既定の名前が無効なら synth が止まるので、名前を指定する |
| `names.appGateway` | 専用サイトの Application Gateway | 文字列 | `<PROJECT_NAME>-azure-fe-appgw-<key>` | |
| `hostName` | サイトを公開する名前 | ドメイン名 | `<name>.<PUBLIC_DOMAIN>`（`src/config/shared/azure/common.ts`） | 作成対象の Azure 公開ゾーン（`src/config/publiczones.ts`）に含まれること。作成対象のサイトの中で一意 |
| `entry` | サイトの Gateway | `{ type: "dedicated", sku, capacity?, certificateConfig }` \| `{ type: "shared", lbName }` | **必須** | `dedicated`：サイト専用の Gateway を作り、`hostName` の証明書を付ける。`shared`：`lbName` は `appgateways.ts` の作成対象の項目であること。でなければ synth が止まる |
| `entry.sku`（dedicated） | Gateway の SKU | `"Basic"` \| `"Standard_v2"` | **必須** | 下の Basic の注意 |
| `entry.capacity`（dedicated） | インスタンス数 | 数値 | `1` | `Basic` は 1 または 2 |
| `entry.certificateConfig`（dedicated） | `hostName` の証明書 | 下の証明書の表 | **必須** | |
| `website.indexDocument` | 索引ドキュメント | 文字列 | `index.html` | |
| `website.error404Document` | 404 のドキュメント | 文字列 | — | |
| `spaFallback` | 1 ページアプリ。404 のドキュメントを `index.html` にする | `boolean` | `false` | `website.error404Document` があれば無視される |
| `probePath` | Gateway のヘルスプローブのパス | 文字列 | `/` | ストレージの Web エンドポイントのホスト名に HTTPS で 30 秒ごとに問い合わせ、3 回失敗したら外す |

共有の Gateway（`appgateways.ts`、`azureFrontendAppGwConfigs`）：

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | Gateway を作り、検査する | `boolean` | **必須** | 作成対象のサイトがどれも使わない構築済みの Gateway は、警告を出して飛ばす（何も作らない） |
| `name` | 論理名。`entry.lbName` から参照する | 文字列 | **必須** | |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | |
| `names.gateway` / `publicIp` / `identity` | リソース名 | 文字列 | `<PROJECT_NAME>-azure-fe-appgw-<key>`、`<PROJECT_NAME>-azure-appgw-pip-<gateway>`、`<PROJECT_NAME>-azure-frontend-identity-<key>` | |
| `sku` | Gateway の SKU | `"Basic"` \| `"Standard_v2"` | **必須** | |
| `capacity` | インスタンス数 | 数値 | `1` | `Basic` は 1 または 2 |
| `certificateConfig` | この Gateway のサイトのホスト名の証明書 | 下を参照 | **必須** | `LETS_ENCRYPT`：1 つの証明書が Gateway の全ホスト名を含む（同じ Azure 公開ゾーンにあること） |

証明書（`certificateConfig`。専用サイトと共有 Gateway で同じ項目）：

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `enabled` | 証明書で HTTPS を配信する | `boolean` | **必須** | `false`：80 の HTTP だけ。証明書・Key Vault・更新ジョブは作らない。単一のサイトは任意のホスト名を受ける |
| `mode` | 証明書の取得方法 | `"LETS_ENCRYPT"` \| `"IMPORT"` | **必須** | `LETS_ENCRYPT` は `clouds.azure.features.dns` が必要（base スタックはそのときだけゾーンを作る）。なければ synth が止まる |
| `keyVaultCertificateName` | `LETS_ENCRYPT`：Key Vault の証明書名 | 文字列 | `<PROJECT_NAME>-azure-frontend-cert-<key>` | |
| `acmeServer` | `LETS_ENCRYPT`：ACME のディレクトリ | `"production"` \| `"staging"` | `production` | テスト用は `staging`（ブラウザーは信頼しない） |
| `renewalJobName` | `LETS_ENCRYPT`：更新ジョブの名前（32 文字以内） | 文字列 | `<PROJECT_NAME>-azure-fe-cert-<key>`（短縮） | |
| `data` | `IMPORT`：PFX ファイル（または base64 データ） | パス | — | synth のときに読む |
| `password` | `IMPORT`：PFX のパスワード | 文字列 | — | `process.env` から設定し、ファイルには書かない。`IMPORT` では必須 |

作られるもの（フロントエンドの VNet、サイトのストレージと Gateway、証明書を使うときはその部品）：

- VNet `10.200.0.0/16`（`frontendAzureNetworkConfig.vnetAddressSpace`）と、Gateway だけを置く subnet `10.200.0.0/24`。バックエンドの VNet（`10.0.0.0/16`、`10.1.0.0/16`、`10.2.0.0/16`、`10.100.0.0/16`）と重ならない（フロントエンドのテストで確認）。
- ストレージアカウント（StorageV2、LRS、TLS 1.2 以上、HTTPS のみ、匿名の BLOB コンテナーなし）と静的サイト。Gateway のバックエンドは、このアカウントの Web エンドポイント（`primary_web_host`）。HTTPS の 443 で、Host ヘッダーはそのホスト名に置き換え、ヘルスプローブも同じホスト名を使う。
- Gateway：Standard の固定パブリック IP、ホスト名ごとの 443 の HTTPS リスナー（証明書付き）、ホスト名ごとの 80 の HTTP リスナー。証明書があれば HTTPS へ転送し、なければサイトを配信する。1 つの Gateway の複数のサイトは Host ヘッダーで振り分ける。
- `LETS_ENCRYPT` のときだけ：Key Vault `multicloud-fe-kv-001`（`src/config/frontend/azure/keyvault.ts`。全世界で一意の名前、3〜24 文字）を **公開ネットワークアクセス有効・RBAC のみ** で作る（プライベートエンドポイントも Private DNS ゾーンもなし）。Gateway のユーザー割り当てマネージド ID に、この Key Vault の「Key Vault Secrets User」を付ける。VNet のない Container Apps 環境（`frontend-cert-env`）に、Gateway ごとの更新ジョブを置く（`src/constructs/container/azurecertjob.ts`。バックエンドのスクリプト `scripts/azure/cert-renew.sh` を使う）。ジョブのシステム ID には、Azure 公開ゾーンに「DNS Zone Contributor」、Key Vault に「Key Vault Certificates Officer」を付ける。deploy はジョブを 1 回起動して終わるまで待つ（`scripts/azure/cert-job-wait.sh`）。そのため、Gateway を作る前に証明書がある。Gateway はバージョンなしで証明書を参照するので、更新も拾う。
- ホスト名ごとの A レコード（`features.dns`）。Azure 公開ゾーンに、Gateway の公開 IP を指す。

出力：ストレージアカウント名、Web ホスト、Gateway の公開 IP（`azure-static-<key>-storage-account-name`、`azure-static-<key>-web-host`、`azure-static-gateway-<Gateway の key>-ip`）。

Basic SKU の注意（preview。サブスクリプションで機能 `AllowApplicationGatewayBasicSku` の登録が必要）：

- 固定の容量は 1 または 2。自動スケールなし。ルールには優先度を付ける（v2 の SKU では必須）。
- Gateway ごとの上限：リスナー 5、ルール 5、バックエンドプール 5。サイトごとに、バックエンドプール 1、HTTP リスナー 1、ルール 1 を使い、証明書があると HTTPS のリスナーとルールが増える。そのため、共有の Basic の Gateway は、証明書なしなら 5 サイトまで、証明書ありなら 2 サイトまでになる。上限を超えると synth が止まる。サイトを減らすか、`Standard_v2` にする。
- ここでは使わない：WAF、URL の書き換え、相互 TLS、Private Link。

ストレージアカウントを削除すると、中身も消える（Azure にストレージアカウントの `forceDestroy` の設定はないので、設定は作らない）。残したい内容は、destroy の前に別に退避する。

## 入口の WAF と回数制限（`src/config/shared/waf.ts`、`frontend`）

フロントエンドの WAF の ON/OFF と上限は、このスタックの設定にはありません。`src/config/shared/waf.ts` の `frontend` にあります（[運用](../operations.ja.md#フロントエンドの入口frontend)を参照）。このスタックの設定ファイルでは切り替えられません。注意点は次のとおりです。

- WAF は、そのクラウドで作られるサイトすべてに効きます（AWS は配信それぞれ、Google はサイトごとの `/api` のバックエンドサービス、Azure は入口の Gateway）。サイトの `api` ルートでは ON/OFF を切り替えられません。
- Google では、API ルートがないサイトには Cloud Armor のポリシーが付きません（警告が出ます）。静的ファイルには回数制限をかけられないためです。
- Azure で `frontend.azure.enabled` が `true` のとき、入口の Gateway は WAF_v2 になり、`azure/appgateways.ts` と `azure/staticsites.ts` の各 Gateway の `sku` は使われません。WAF_v2 の TLS ポリシーは `AppGwSslPolicy20220101` です。Basic のポリシー `AppGwSslPolicy20170401S` は Basic のときだけ使われます。

## 例

`feweb` は、`build: true` と証明書の有効化で、`sites.ts`（公開の名前 `feweb.tohonokai.com`。名前は環境ごとに `byEnv` で設定）と、`aws/staticsites.ts`、`google/staticsites.ts`、`azure/staticsites.ts` に宣言されています。3 つの専用サイトが `feweb` を配信します。例そのものは何も切り替えません。各クラウドは、`src/config/commonsettings.ts` の `clouds.<クラウド>.enabled` と `features.frontend` が有効なときだけ作ります。無効なクラウドは、合成時に警告を出して飛ばします。

共有の例（`google/loadbalancers.ts` の `frontend-shared`、`azure/appgateways.ts` の `frontend-appgw`）は `build: true` ですが、まだそれを使う構築済みのサイトがありません。そのため、それぞれ警告を出して飛ばし、何も作りません。使うには、その名前の `entry: { type: "shared", lbName }` を持つ構築済みのサイトを追加します。

コミットされた設定（AWS と Google は無効、Azure は有効で `features.dns`）では、frontend は Azure の例、公開の名前のゾーン、そのヘルスチェックとレコードを作ります。AWS と Google の部分は警告を出して飛ばします。

### クラウドごとの前提

| クラウド | 必要な設定（`src/config/commonsettings.ts`） | 備考 |
|---|---|---|
| AWS | `clouds.aws.enabled: true`、`features.frontend: true`、`features.dns: true`（`PUBLIC_DOMAIN` のゾーンは `dns` のときだけ作られる） | 公開の名前のゾーンは AWS の子アカウントに作られるため、AWS のクラウドが他で無効でも AWS の認証情報が要ります |
| Google | `clouds.google.enabled: true`、`features.frontend: true`、`features.dns: true`。Google のプロジェクト `PROJECT_NAME`（`src/config/shared/google/common.ts`） | ホスト名の Google の公開ゾーンが `src/config/publiczones.ts` で構築されている必要があります |
| Azure | `clouds.azure.enabled: true`、`features.frontend: true`、`features.dns: true`。Application Gateway の Basic SKU。専用の証明書に Let's Encrypt | |
| `feweb.tohonokai.com`（公開の名前） | 親ゾーンへの委任（`state/<環境名>/parent-dns.json`、または NS レコードを手で追加） | ファイルがなければ警告が出ます |

各クラウドのホスト名 `feweb.<PUBLIC_DOMAIN>` には、そのクラウドの公開ゾーン（`src/config/publiczones.ts` で構築したもの）が要ります。
