# 共通の設定

[English](common.md)

ファイル: `src/config/commonsettings.ts`、`src/config/environment.ts`、`src/config/naming.ts`、`src/config/backend/vpn/addressplan.ts`、リポジトリ直下の `.env`、`.env.<環境名>`。

コードでは `commonsettings.ts` の値を直接 import せず、`src/config/features.ts`（`isCloudEnabled`、`isFeatureEnabled`）と `src/config/connections.ts`（`vpnConnections`、`isConnected`）を使います。

## 環境

環境ごとにコンテナを 1 つ（と `.env.<環境名>` を 1 つ）使います。環境は、コンテナを起動するときに `DEPLOY_ENV` で選びます（`DEPLOY_ENV=dev docker compose -p cdktn-dev up -d`）。

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `DEPLOY_ENV`（環境変数） | deploy する環境 | `dev`、`stg`、`prod`（`src/config/environment.ts` の一覧 `ENVIRONMENTS`） | **必須** | 未指定や不明な値では synth が止まる。`compose.yaml` が設定する |
| `CDKTN_STACKS`（環境変数。コマンドで指定する） | `app.ts` が合成するスタック。`base`、`backend`、`frontend` をカンマで区切って指定する | 必須ではない。指定がない場合のデフォルト値は 3 つすべてのスタック | コマンドごとに指定します（例: `CDKTN_STACKS=base,frontend cdktn deploy base frontend`）。`.env.<環境名>` には入れません。不明な名前では synth が止まります。[operations.ja.md](../operations.ja.md#はじめに作業用のシェルを開く) のスタックの表を参照 |
| `ENVIRONMENTS` | 環境名の一覧 | 文字列の配列 | `["dev", "stg", "prod"]` | 環境を増やすとき: ここに追加し、`.env.<環境名>` を作り、`default` のない `byEnv` をすべて埋める（型エラーで場所が分かる） |
| `byEnv({...})` | 環境ごとの値 | すべての環境（`{ dev, stg, prod }`）、または `{ default, <環境名>?: ... }` | — | 設定ファイルの読み込み時に評価される |
| `envScopedName(base, { hyphen })` | 環境ごとに一意である必要がある名前 | `-` を使えない名前は `hyphen: false` | `hyphen: true` | `dev` は `base` のまま。ほかの環境は `-<環境名>`（または `<環境名>`）が付く。Key Vault、ACR、Azure DB のサーバー、Azure Files のアカウントで使う |
| state のファイル | Terraform の state | `state/<環境名>/base.tfstate`、`state/<環境名>/backend.tfstate`、`state/<環境名>/frontend.tfstate` | — | ローカル、Git の管理外。秘密の値が平文で含まれる |

## アカウント（`accounts`）

ある環境の認証情報で別の環境を変更できないように、環境ごとのアカウントを書きます。provider は、ほかのアカウントでの実行を拒否します。

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `accounts.awsAccountId` | AWS のアカウント ID | 12 桁の文字列 | —（確認しない） | AWS の provider に `allowedAccountIds` として渡す |
| `accounts.azureSubscriptionId` | Azure のサブスクリプション ID | GUID の文字列 | —（`ARM_SUBSCRIPTION_ID` を使う） | azurerm の provider に `subscriptionId` として渡す |
| Google Cloud のプロジェクト | 環境のプロジェクト | `src/config/shared/google/common.ts` の `PROJECT_NAME`（[google.ja.md](google.ja.md) を参照） | Google Cloud を有効にする環境では**必須** | 空だと synth が止まる |

例: `byEnv({ default: {}, stg: { awsAccountId: "123456789012", azureSubscriptionId: "..." } })`。

## クラウドと機能の切り替え（`clouds`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `clouds.<aws\|google\|azure>.enabled` | そのクラウドのネットワークと、それに依存するすべてを作る | `boolean` | すべてのクラウドで `true` | `false` にすると、VPN の端も含めてそのクラウドを丸ごと作らない |
| `...features.vms` | VM | `boolean` | `true`（すべてのクラウド） | |
| `...features.dbs` | マネージドのリレーショナル DB（とそのシークレット） | `boolean` | `false`（すべてのクラウド） | PostgreSQL のみ |
| `...features.storage` | ファイルストレージ（EFS / Filestore / Azure Files） | `boolean` | `false` | |
| `...features.containers` | マネージドコンテナとそのロードバランサー | `boolean` | `false` | |
| `...features.cicd` | CI/CD（バックエンドのもの。アプリのリポジトリをビルドする） | `boolean` | `false` | |
| `...features.frontendCicd` | フロントエンドのサイトの CI/CD（`src/config/frontend/cicd.ts`）。`cicd` とは別。クラウドが有効で、そのクラウドがサイトをビルドするときだけ作る（`features.frontend` と `sites.ts` のビルドするサイト）。これが有効でもビルドするサイトがないクラウドには、警告だけを出して何も作らない | `boolean` | `false`（すべてのクラウド） | |
| `...features.dns` | 公開 DNS のゾーンとレコード | `boolean` | `false` | `false` では公開ゾーンと A レコードを作らない。AWS のマネージド証明書は検証に公開ゾーンが必要なため、これも作られない。`true` では、1 つのクラウドで作る 2 つのロードバランサーが同じホスト名（`dnsConfig`）を使えない。親ゾーンからの委任では、2 つのクラウドが同じ公開ゾーンを使えない。どちらも synth が名前を示して止まる |
| `...features.alerting` | 通知先とアラーム / アラートポリシー | `boolean` | AWS `false`、Google `false`、Azure `true` | |
| `...features.logArchive` | コンテナのログをオブジェクトストレージに保管する | `boolean` | `false` | バケット / アカウントの名前を、そのクラウドの監視の設定に書く必要がある |
| `...features.frontend` | フロントエンドの静的サイトと公開名（`src/config/frontend/`） | `boolean` | `true`（すべてのクラウド） | `build: true` のフロントエンドのサイトは、クラウドが有効で、これが `true` のときだけ作ります。そうでなければ、合成時に警告を出して、そのサイトを飛ばします（エラーにはしません）。公開名は、有効なクラウドのうち、この設定が `true` のものだけが配信します。残るクラウドがなければ、警告を出して、その公開名を飛ばします |

機能は、クラウドとその機能の両方が有効なときに作られます。VPN の接続は、これらの切り替えに影響しません。

### 親ゾーンからの委任（`src/config/base/parentdns.ts`）

| 項目 | 説明 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `state/<環境名>/parent-dns.json` | 各公開ゾーン（`features.dns`）の NS レコードを cdktn が書き込む、Route 53（別の AWS アカウント）の親ゾーン | `{ "roleArn": "arn:aws:iam::<12 桁>:role/<名前>", "hostedZoneId": "<親ゾーンの ID>" }` | なし（NS レコードは手動で登録。synth で警告が出る） | Git 管理外。合成のたびに読む。ロールとポリシーは docs/getting-started.ja.md の「公開 DNS のサブドメインの委任」。プロバイダーはロールのアカウント以外を拒否する |
| `PARENT_NS_TTL` | NS レコードの TTL | 秒 | `60` | |

## クラウド間の VPN

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `useVpn` | VPN のリソースをそもそも作るか | `boolean` | `true` | |
| `awsToGoogle` | AWS と Google Cloud の直接の VPN | `boolean` | `true` | |
| `awsToAzure` | AWS と Azure の直接の VPN | `boolean` | `true` | |
| `googleToAzure` | Google Cloud と Azure の直接の VPN | `boolean` | `true` | 直接の接続を 2 つ持つクラウドは、残りの 2 つのハブになる（BGP、`haBgp` のみ） |
| `vpnMode` | VPN の方式 | `"singleTunnel"`: 接続ごとにトンネル 1 本、静的ルート（Google Cloud は Classic VPN）。`"haBgp"`: 接続ごとにトンネル 2 本、BGP（HA VPN） | `byEnv`: `dev` `singleTunnel`、`stg` `singleTunnel`、`prod` `haBgp` | [VPN](../networking/vpn.ja.md) を参照 |
| `hostZones` | プライベート DNS ゾーンと、クラウド間の DNS 転送 | `boolean` | `false` | 無くてもクラスタは動く（費用を抑えるときなど）。その場合データベースには接続先のエンドポイントと、記録した Azure のデータベースのプライベート IP で接続する（下の `topology`） |

### VPN のアドレスの割り当て（`src/config/backend/vpn/addressplan.ts`、`haBgp` のみ）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `vpnAddressPlan.awsAzure.tunnels[i][t]` | AWS–Azure のトンネルの BGP の内側のアドレス（`i`: Azure のゲートウェイのインスタンス、`t`: AWS のトンネル） | `{ insideCidr, awsIp, azureIp }`。`169.254.0.0/16` の中の `/30` | `169.254.21.0/30`、`.21.4/30`、`.22.0/30`、`.22.4/30` | 両方の IP が `/30` のホストアドレスであること。Azure 側は `169.254.21.0`〜`169.254.22.255` の中。`__tests__/backend/addressplan.test.ts` で確認 |
| `vpnAddressPlan.googleAzure.tunnels[i]` | Google–Azure の同じもの | `{ insideCidr, googleIp, azureIp }` | `169.254.21.8/30`、`169.254.22.8/30` | すべてのペアで `/30` の範囲が重ならないこと |
| `vpnAddressPlan.googleAzure.presharedKey` | Google–Azure のトンネルの事前共有鍵 | `GOOGLE_AZURE_VPN_PRESHARED_KEY` の文字列 | Google–Azure では**必須** | AWS–Google は AWS が割り当てるアドレスを使う（項目なし） |

ASN は、各クラウドの `vpn.ts` に書きます。

## CI/CD（`src/config/backend/cicd.ts`）

すべてのクラウドの CI/CD（機能 `cicd`）で共通です。ビルドの定義は、アプリのリポジトリ（`buildspec.yml`、`cloudbuild.yaml`）にあります。

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `appRepository.owner`、`appRepository.name` | アプリの GitHub のリポジトリ | 文字列 | `Otazoman`、`multipleclouds-api-app` | `appRepositoryUrl` はこれから作られる |
| `cicdTrigger.branches` | push（マージされたプルリクエスト）でビルドを起動するブランチ | ブランチ名そのもの、`byEnv` | dev `["dev"]`、stg `["staging"]`、prod `["prod"]` | クラウドごとに正規表現に変換される |

## API コンテナ（`src/config/shared/apicontainer.ts`）

API コンテナの設定。各クラウドの CI/CD のデプロイ先（ECS サービス、Cloud Run サービス、Container App）に、そのクラウドの `dbs` 機能が有効なときに適用します。`topology` が `cluster` ならノードは `dbs` が有効なクラウド、`independent` なら各クラウドが単体のノードです（`PEER_NODES` は空）。各 API には `CLOUD_ID`、`DB_HOST`、`DB_NAME`、`DB_USER`、`DB_SSLMODE`、`PEER_NODES`、`DB_<NODE>_HOST` を平文の変数として、`DB_PASSWORD` とすべての `DB_<NODE>_PASSWORD` を自クラウドのシークレット `db-api-password` から渡します。`DB_HOST` は自クラウドの PostgreSQL の接続先です（Aurora のクラスタのエンドポイント、Cloud SQL のプライベート IP、Azure の FQDN。そのクラウドで作る PostgreSQL はちょうど1つであること）。このため、クラウド単体では VPN もプライベート DNS も不要です。`DB_<NODE>_HOST` は他ノードのプライベート DNS 名です（ECS は `secrets` と実行ロールへの読み取り権限、Cloud Run はシークレットの参照と既定の Compute サービスアカウントへの読み取り権限、Container Apps は Key Vault の参照とユーザー割り当てのマネージド ID への「Key Vault Secrets User」）。

| 項目 | 説明 | 指定できる値 | 既定 | 備考 |
|---|---|---|---|---|
| `database.name` | 各ノードの API のデータベース | 文字列 | `appdb` | アプリのスクリプトは全ノードで1つの名前を使う |
| `database.user` | API が接続するロール | 文字列 | `app_api` | アプリの `scripts/api-role-setup.sh` が作る |
| `database.sslMode` | `DB_SSLMODE` | `disable`、`require`、`verify-full` | `require` | |
| `topology` | `cluster`：データベースのあるクラウドで1つのクラスタになる（2つ以上なら `useVpn` とそれらの間の VPN 接続が必要。無ければ合成が失敗する）。`hostZones` があれば API とデータベースはプライベート DNS の名前で接続し、無ければ（費用を抑えるとき）Aurora のクラスタのエンドポイント、Cloud SQL のプライベート IP、構築の段階と一緒に記録した Azure のデータベースのプライベート IP（`npm run build-stage -- 2 --azure-db-ip <IP>`。段階 2 から必須。変わったら記録し直す）で接続し、deploy の最後にアプリの `scripts/cluster-setup.sh` 用の接続先を表示する（出力 `cluster-setup-hosts`）。`independent`：各クラウドが自分のデータで単体で動く | `cluster`、`independent`、`byEnv` | `cluster`。dev は `independent` | 単体のクラウドを後からクラスタにすると、データが残るのは1つのクラウドだけ |
| `database.privateDnsNames.<cloud>` | 各ノードのデータベースのプライベート DNS 名。他のクラウドの API が使う（`DB_<NODE>_HOST`） | プライベート DNS 名 | `aurora-postgres.aws.inner`、`cloudsql-postgres.google.inner`、`postgres-prod.azure.inner` | クラスタのみ。プライベート DNS のレコードと合わせる |
| `database.azurePrivateIp` | プライベート DNS の無いクラスタでの Azure のデータベースのプライベート IP | 構築の段階と一緒に記録：`npm run build-stage -- 2 --azure-db-ip <IP>`（`state/<環境名>/build-stage.json`。合成のたびに読む。コンテナの環境変数 `AZURE_DB_PRIVATE_IP` があればそちらが優先） | — | 最初の deploy の後に調べる：`az network private-dns record-set a list -g <リソースグループ> --zone-name privatelink.postgres.database.azure.com --query '[].aRecords[0].ipv4Address' -o tsv` |
| `passwordSecretKey` | `app_api` のパスワードのシークレット | `src/config/backend/<cloud>/secret.ts` のキー | `db-api-password` | すべてのクラウドで同じ値 |
| `azureSecretReady` | Container App から Key Vault のシークレットを参照する | 構築の段階 | 段階 2 から有効 | 構築の段階で決まる（`src/config/buildstage.ts`。Azure の VM からシークレットを設定した後に `npm run build-stage -- 2`。[operations.ja.md](../operations.ja.md#環境を構築する)） |
| `readinessProbe` | `/readyz` を readiness（ALB のターゲットグループ、Cloud Run の startup probe、Container Apps の readiness probe）、`/healthz` を liveness に使う | 構築の段階 | 段階 3 で有効 | 仮のイメージは `/` にしか応答しない。CI/CD が API をデプロイした後に `npm run build-stage -- 3` |

| `journalPrune.enabled` | 古い変更履歴（ジャーナル）を削除するスケジュール実行のジョブ（アプリの `node dist/prune.js`）。データベースのあるすべてのクラウドに作る | 構築の段階 | 段階 3 で有効 | 段階 3、CI/CD が API をデプロイした後（ジョブが最初から API のイメージで動くように。先に作ると、CI/CD が更新するまで仮のイメージで動く。[operations.ja.md](../operations.ja.md#環境を構築する)）。Azure は `azureSecretReady` も必要。Google Cloud は Cloud Scheduler API が必要 |
| `journalPrune.retentionDays` | ジョブの `JOURNAL_RETENTION_DAYS` | 日数 | `30` | 冪等キーの有効期間でもある |
| `journalPrune.schedules.<cloud>` | クラウドごとの毎日の実行時刻（各クラウドの書式） | cron | AWS `cron(0 3 * * ? *)`、Google `20 3 * * *`（`timeZone`）、Azure `40 18 * * *`（UTC） | クラウドごとに時刻をずらす。削除するのはプライマリだけ |
| `journalPrune.timeZone` | AWS と Google Cloud のスケジュールのタイムゾーン | IANA の名前 | `Asia/Tokyo` | Container Apps のジョブは UTC |
| `journalPrune.names.<cloud>` | ジョブの名前 | 文字列 | `<PROJECT_NAME>-<cloud>-journal-prune` | |
| `replicationMonitoringConfig.job.enabled` | レプリケーションの確認ジョブ（アプリの `node dist/replication-check.js`）と `replication-check-failed` のアラート。データベースのあるすべてのクラウド | 構築の段階 | 段階 3 で有効 | `journalPrune.enabled` と同じ理由。`src/config/backend/replicationmonitoring.ts` |
| `replicationMonitoringConfig.schedules.<cloud>` | 確認ジョブの実行間隔（各クラウドの書式） | cron | AWS `cron(0/5 * * * ? *)`、Google `*/5 * * * *`（`timeZone`）、Azure `*/5 * * * *`（UTC） | 5 分ごと |
| `replicationMonitoringConfig.timeZone` | AWS と Google Cloud のスケジュールのタイムゾーン | IANA の名前 | `Etc/UTC` | Container Apps のジョブは UTC |
| `replicationMonitoringConfig.thresholds.maxSlotWalBytes` | スロットが保持する WAL。ジョブの `REPLICATION_MAX_SLOT_WAL_BYTES`、Aurora と Azure のデータベースのアラート | バイト | `1073741824`（1 GiB） | 仮の値。最初の構築で実測する |
| `replicationMonitoringConfig.thresholds.maxReceiveDelayMinutes` | ジョブの `REPLICATION_MAX_RECEIVE_DELAY_MINUTES`：サブスクリプションが最後にメッセージを受け取ってからの分 | 分 | `10` | 仮の値 |
| `replicationMonitoringConfig.thresholds.maxDiskUsagePercent` | Azure（`storage_percent`）と Google Cloud SQL（`disk/utilization`）のアラートが鳴るディスク使用率 | パーセント | `80` | Google Cloud SQL は小数（0.8）で指定 |
| `replicationMonitoringConfig.names.<cloud>` | ジョブの名前 | 文字列 | `<PROJECT_NAME>-<cloud>-replication-check` | Azure は `<PROJECT_NAME>-azure-repl-check`。Azure のジョブ名は 32 文字まで |

ジョブは API のイメージを API と同じ設定で実行します。AWS は EventBridge Scheduler が API のタスク定義の最新のリビジョンをコマンドを差し替えて実行します（CI/CD の手順は不要）。Google Cloud は Cloud Scheduler が Cloud Run のジョブを、Azure はスケジュール実行の Container Apps のジョブを起動し、これらのイメージは CI/CD が API と一緒に更新します（`_PRUNE_JOB`、`PRUNE_JOB_NAME`）。レプリケーションの確認ジョブも CI/CD が同じ方法で更新します（`_REPLICATION_CHECK_JOB`、`REPLICATION_CHECK_JOB_NAME`）。cdktn がこれらを設定する前に、アプリのパイプラインが対応している必要があります（[operations.ja.md](../operations.ja.md#アラートが届いたとき)）。

ECS サービスはタスク定義の変更を無視します（CI/CD が新しいリビジョンをデプロイするため）。環境変数を変えると、ファミリーの新しいリビジョンとして登録され、アプリの `buildspec.yml` が次のデプロイでそれを元にします（`TASK_FAMILY`）。

## 命名

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `PROJECT_NAME`（`src/config/naming.ts`） | 既定の名前の接頭辞 | 文字列 | `multicloud` | 既定の名前: `<PROJECT_NAME>-<cloud>-<リソースの種類>[-<key>]`。リソースの命名規則（文字、長さ）に合わせて調整される。`src/config/shared/google/common.ts` の Google Cloud の `PROJECT_NAME` とは別物 |

## 認証情報と秘密の値（リポジトリ直下）

| ファイル | 内容 |
|---|---|
| `.env` | ツールのバージョンだけ（`NODE_VERSION`、`TERRAFORM_VERSION`、`OPENTOFU_VERSION`）。イメージのビルドと、`compose.yaml` の `${}` に使う |
| `.env.<環境名>` | 1 つの環境の認証情報と秘密の値（`.env.ENV.sample` をコピー）。Git の管理外 |

| 変数 | 内容 | 使われる場所 | 備考 |
|---|---|---|---|
| `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` | AWS の認証情報 | AWS の provider | `accounts.awsAccountId` を設定したときは、そのアカウントと一致すること |
| `ARM_SUBSCRIPTION_ID`、`ARM_CLIENT_ID`、`ARM_CLIENT_SECRET`、`ARM_TENANT_ID`、`ARM_ENVIRONMENT` | Azure のサービスプリンシパル | azurerm の provider | `ARM_ENVIRONMENT`: `public` など |
| `GOOGLE_CLOUD_KEYFILE_JSON` | コンテナ内のサービスアカウントキーのファイルのパス | Google の provider | 環境ごとに 1 つのキー |
| `GOOGLE_CLOUD_PROJECT` | プロジェクト ID | Google の provider | 実際に使うプロジェクトは `src/config/shared/google/common.ts` の `PROJECT_NAME` |
| `AWSDB_ROOT_USER`、`AWSDB_ROOT_PASSWORD` | RDS / Aurora のマスターユーザー | `src/config/backend/aws/aurorards/aurorards.ts` | |
| `GOOGLEDB_ROOT_USER`、`GOOGLEDB_ROOT_PASSWORD` | Cloud SQL の管理者ユーザー | `src/config/backend/google/cloudsql/cloudsql.ts` | |
| `AZUREDB_ROOT_USER`、`AZUREDB_ROOT_PASSWORD` | Azure Database for PostgreSQL の管理者ユーザー | `src/config/backend/azure/azuredatabase/database.ts` | |
| `AZURE_APPGW_SSL_CERT_PASSWORD` | PFX 証明書のパスワード | `src/config/shared/azure/applicationgateways.ts` | PFX を取り込む HTTPS のパターンのときだけ |
| `GOOGLE_AZURE_VPN_PRESHARED_KEY` | 事前共有鍵 | `src/config/backend/vpn/addressplan.ts` | |
| `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` | サービスプリンシパル DevOpsInfrastructure のオブジェクト ID | `src/config/shared/azure/cicd.ts` | Azure の CI/CD のみ。秘密の値ではないが、テナントごとの値なので Git に入れない |
| `ALERT_EMAILS` | アラートの通知先のアドレス（カンマ区切り） | `src/config/shared/notifications.ts`（各クラウドの通知先 `ops`） | Git に入れない |
| `FRONTEND_ALERT_EMAILS` | フロントエンドのアラートの通知先のアドレス（カンマ区切り）。任意 | `src/config/frontend/notification.ts`（既定: `ALERT_EMAILS`） | Git に入れない。[frontend.ja.md](frontend.ja.md) を参照 |
| `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` | Key Vault のシークレットを設定できるオブジェクト ID（カンマ区切り） | `src/config/backend/azure/secret.ts`（`secretsOfficerPrincipalIds`） | 秘密の値ではないが、テナントごとの値なので Git に入れない |
| `ORIGIN_VERIFY_TOKEN` | 任意。フロントエンドが API に送る `X-Origin-Verify` ヘッダーの値。空のときは確認しない。英字と数字だけの 32 〜 128 文字 | `src/config/shared/apicontainer.ts`（`token`） | 秘密の値。[operations.ja.md](../operations.ja.md#origin_verify_token-を入れる変える) を参照 |
| `SESSION_SECRET` | API のログインのセッションに署名する鍵（32 バイト以上。`openssl rand -hex 32`）。dbs のあるクラウドの API は、これがないと起動しない。すべてのクラウドで同じ値 | `src/config/shared/apicontainer.ts`（`session.secret`） | 秘密の値。[operations.ja.md](../operations.ja.md#session_secret-と-allowed_origin-を入れる変える) を参照 |
| `ALLOWED_ORIGIN` | API が POST リクエストの `Origin` ヘッダーで受け付けるフロントエンドのオリジン（スキームとホスト。パスと末尾のスラッシュは付けない）。未設定のときは `https://<サイトの公開名>`。空と未設定は同じ扱いで、既定値を使う | `src/config/shared/apicontainer.ts`（`session.allowedOrigin`）。公開名は `src/config/shared/frontendname.ts` | 公開名は、そのファイル一か所だけを変えます。`ALLOWED_ORIGIN` はオリジンを上書きします。[operations.ja.md](../operations.ja.md) を参照 |

引用符: `.env.<環境名>` は Docker Compose が読みます。`$` を含む値は**シングルクォート**で囲みます（囲まないと、ダブルクォートの中でも `$...` が展開されます）。` #` を含む値も引用符で囲みます。

## ログ

ログは、リソースごとに `logs` で ON/OFF を切り替えます。保存期間は、ログを保存する場所で設定します。

| クラウド | リソース | 切り替え | 保存先 | 保存期間 |
|---|---|---|---|---|
| AWS | VPN のトンネル | `customerGateways.<peer>.logs`（`src/config/backend/aws/vpn.ts`） | ロググループ（`logGroupName`） | ロググループごと（`src/config/backend/aws/cloudwatchlogs.ts`） |
| AWS | ECS | 常に ON | ロググループ（`cloudwatchLogGroupName`） | ロググループごと |
| Google Cloud | VPN ゲートウェイと Cloud Router | `logs` / `logBucket`（`src/config/backend/google/vpn.ts`） | ログバケット（`src/config/backend/google/cloudlogging.ts`） | ログバケットごと（`retentionDays`） |
| Google Cloud | Cloud Run | サービスごとの `logs` / `logBucket`（`src/config/backend/google/cloudrun.ts`） | ログバケット | ログバケットごと |
| Azure | VPN ゲートウェイ | `logs`（`src/config/backend/azure/vpn.ts`） | Log Analytics ワークスペースの `AzureDiagnostics` テーブル | テーブルごと（`azureMonitorConfig.deferredTableRetention`。構築の段階 3 から） |
| Azure | Container Apps の環境 | `azureAcaEnvironmentDefaults` / `azureAcaEnvironmentSettings`（`src/config/backend/azure/containerapps.ts`） | Log Analytics ワークスペースの `ContainerAppConsoleLogs` / `ContainerAppSystemLogs` | テーブルごと |

- Google Cloud: `logs: true` では、ログはログバケットに送られ、`_Default` バケットからは除外されます。そのため、保存（と課金）は 1 回だけです。`logs: false` では除外だけが行われます（保存されません）。
- Google Cloud: 削除したログバケットは 7 日間 `DELETE_REQUESTED` の状態になり、その ID は再利用できません。destroy から 7 日以内にもう一度 deploy するには、次のどれかを行います。
  - `src/config/backend/google/cloudlogging.ts` で別の `bucketId` を指定する。
  - 7 日以内にバケットを復元する（`gcloud logging buckets undelete <バケット ID> --location=<ロケーション>`。失敗した deploy でバケットが tainted になっていれば、`terraform untaint` も行う）。
  - destroy と deploy を頻繁に繰り返す環境では、`googleUseLogBuckets` を `false` にする（`dev` は既定で `false`）。ログは `_Default` バケット（30 日）に残り、ログバケットは作られません。

  バケットのロケーションは作成後に変えられません。30 日を超える保存は課金されます。
- Azure: VPN ゲートウェイのログは、共有の `AzureDiagnostics` テーブルにしか送れません。そのため、このテーブルの保存期間は、「Azure 診断」モードでログを送るすべてのリソースに適用されます。`tableRetention` から項目を削除すると、そのテーブルはワークスペースの保存期間に戻ります。
- Azure: `AzureDiagnostics` テーブルは、最初のログが届いたときに Azure が作ります。それより前には保存期間を設定できません（deploy が `ResourceNotFound: The specified table: 'AzureDiagnostics' was not found` で失敗します）。そのため、このテーブルの保存期間は `deferredTableRetention` に書き、Azure の VPN ゲートウェイを `logs` 付きで作り、構築の段階が 3 のときだけ設定します。それまでは、ワークスペースの保存期間が使われます。ゲートウェイは、ゲートウェイと接続を作ったとき（段階 1）に設定のログを出し、ログは数分後に届きます。段階 3 になってから初めて VPN を有効にすると、ゲートウェイと保存期間が同じ deploy で作られ、このエラーで失敗します。ゲートウェイのログが届くまで待って（数分。もっとかかることもあります）、もう一度 `cdktn deploy` を実行してください。
- AWS: 既存の VPN トンネルの `logOutputFormat`（`text` / `json`）を変えると、各トンネルが数分間切断されます。ECS の Container Insights（`src/config/backend/aws/ecs.ts` の `awsEcsClusterSettings`）と awslogs のモード（サービスごとの `logMode` / `logMaxBufferSize`）は、指定しなければアカウントの設定を使います。

## オートスケーリング

スケーリングは、ワークロードごとに設定ファイルで指定します。

| クラウド | 設定 | 内容 |
|---|---|---|
| AWS ECS | サービスごとの `autoScaling`（`src/config/backend/aws/ecs.ts`） | `minCapacity` / `maxCapacity`、`cpuThreshold` / `memoryThreshold`（%）と `requestCountPerTarget`（タスクあたりの ALB のリクエスト数。ROLLING のデプロイで、ALB の `targetGroupName` がある場合のみ）によるターゲット追跡、クールダウン |
| Google Cloud Run | サービスごと（`src/config/backend/google/cloudrun.ts`） | `minInstances` / `maxInstances`、`maxInstanceRequestConcurrency`（既定値 80）。Cloud Run は CPU 使用率と同時リクエスト数でスケールします。CPU の目標値は設定できません |
| Azure Container Apps | アプリごと（`src/config/backend/azure/containerapps.ts`） | `minReplicas` / `maxReplicas`、`scaleRules`（`http` / `tcp`: 同時リクエスト数、`cpu` / `memory`: 使用率 %）。ルールがなければ HTTP で、レプリカあたり同時リクエスト 10。CPU / メモリのルールでは 0 までスケールインできません。API は最低 1 台を動かします（`minReplicas: 1`）。0 台だと、しばらくアクセスがなかった後の最初のリクエストが、レプリカの起動を待ちます |

## ログのアーカイブ

`clouds.<cloud>.features.logArchive` を有効にすると、クラウドごとにコンテナのログをオブジェクトストレージに保管します。バケット / ストレージアカウントの名前は必須（全世界で一意）です。ライフサイクルのルールで、古いログを安いストレージに移し、削除します。

| クラウド | 設定 | 方法 | 対象のログ |
|---|---|---|---|
| AWS | `awsLogArchiveConfig`（`src/config/backend/aws/monitoring.ts`） | `mode: "firehose"`: サブスクリプションフィルター → Firehose → S3（継続的、`<prefix>/YYYY/MM/DD/HH/`、gzip）。`mode: "export"`: EventBridge Scheduler → Lambda（`assets/lambda/cwl-export`）→ エクスポートタスク → S3（1 日 1 回、`<prefix>/YYYY/MM/DD/`） | `logGroups`（`cloudwatchlogs.ts` の名前） |
| Google Cloud | `googleLogArchiveConfig`（`src/config/backend/google/monitoring.ts`） | ログシンク → Cloud Storage（1 時間ごとにまとめて） | Cloud Run のサービス（`cloudRunServices`。既定は作成したすべて）、または `filter` |
| Azure | `azureLogArchiveConfig`（`src/config/backend/azure/monitoring.ts`） | Container Apps の環境の診断設定 → ストレージアカウント（`insights-logs-<カテゴリ>`、1 時間ごと） | `logs: true` の環境（`acaEnvironments`。既定はすべて） |

- `deleteOnDestroy: true`（既定）では、destroy のときにアーカイブを中身ごと削除します。`false` では、S3 / Cloud Storage は `force_destroy = false` のままになり、Azure のストレージアカウントには `prevent_destroy` が付きます。そのため destroy は失敗します（AWS / Google Cloud では、バケットが空でない間）。アーカイブを残す場合は、destroy の前に state から外してください。
- AWS の `export` モード: 毎回、終わってから 12 時間以上たった直近の UTC の 1 日分をエクスポートします（ログはエクスポートできるようになるまで最大 12 時間かかります）。エクスポートタスクはアカウントごとに 1 つずつしか動かず、Lambda は 15 分で止まります。ロググループの数を少なくするか、`firehose` を使ってください。
- AWS の `firehose` モード: 1 つのロググループに付けられるサブスクリプションフィルターは 2 つまでです。
- Azure: アーカイブのストレージアカウントは HTTPS（TLS 1.2 以上）だけを受け付け、Microsoft が管理するキーで保存時に暗号化されます。`infrastructureEncryption: true` で二重に暗号化します。これはアカウントの作成時にしか設定できません（変えるとアカウントが作り直され、アーカイブしたログは削除されます）。
