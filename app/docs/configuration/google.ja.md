# Google Cloud の設定

[English](google.md)

ディレクトリ: `src/config/backend/google/`。`common.ts` と `cloudloadbalancing.ts` は、複数のスタックが使うため `src/config/shared/google/` にあります。機能の ON/OFF は [common.ja.md](common.ja.md#クラウドと機能の切り替えclouds) にあります。共通の決まり（`build`、`key`、名前での参照）は [README.ja.md](README.ja.md) にあります。

## 共通（`common.ts`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `PROJECT_NAME` | 環境の Google Cloud のプロジェクト ID。すべてのリソースの `project` と provider で使う | プロジェクト ID の文字列、`byEnv` | `dev`: `multicloud-sitevpn-project`、`stg`・`prod`: 空 | 環境ごとに**必須**。Google Cloud が有効なのに空だと synth が止まる。`src/config/naming.ts` の名前の接頭辞 `PROJECT_NAME` とは別物 |
| `LOCATION` | リージョン | リージョンコード | `asia-northeast1` | |
| `PUBLIC_DOMAIN` | 公開 DNS のドメイン。LB のホスト名（`api.<ドメイン>`）、マネージド証明書のドメイン、公開ゾーンはここから作られる | ドメインの文字列、`byEnv` | すべての環境で `googletest.tohonokai.com` | `features.dns` または HTTPS のパターンを使うときだけ使われる |

## VPC（`vpc/vpc.ts`、`vpc/subnets.ts`、`vpc/firewallrules.ts`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `vpcName` | VPC の名前 | 文字列 | `multicloud-gcp-vpc` | |
| `vpcCidrblock` | VPC の CIDR（ファイアウォールと VPN のルートで使う） | CIDR | `10.1.0.0/16` | AWS / Azure と重ならないこと |
| `vpcLabels` | ラベル | マップ | — | |
| `subnets[]` | サブネット: `{ name, resourceName, cidr, region, labels? }` | | **必須** | `name`（例: `app-subnet`）で参照する。`resourceName` が実際の名前（インスタンスから参照するときは VPC の名前が前に付く） |
| `proxySubnets[]` | リージョンの LB 用のプロキシ専用サブネット: `{ name, resourceName, cidr, region }` | | `10.1.110.0/24` | リージョンの外部アプリケーション LB に必要 |
| `firewallIngressRules[]` | 受信のルール: `{ name, resourceName, permission: { protocol, ports? }, sourceRanges, priority }` | `protocol`: `tcp`、`udp`、`all` など | **必須** | クラウド間の CIDR と、PostgreSQL（5432）、NFS（2049、111、20048）をここに書く |
| `firewallEgressRules[]` | 送信のルール: 受信と同じ形に `destinationRanges` を加えたもの | | **必須** | |
| `natConfig.enable` | Cloud NAT | `boolean` | `true` | |
| `natConfig.name`、`ipName`、`routerName`、`region` | NAT、アドレス、ルーターの名前 | 文字列 | | |

## GCE（`gce.ts`、`gceInstancesParams`、機能 `vms`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `project` | プロジェクト | `PROJECT_NAME` | | |
| `instanceConfigs[].build` | 作る | `boolean` | **必須** | |
| `name`、`key` | インスタンスの名前、アドレスのキー | 文字列 | **必須**、key = `name` | |
| `machineType`、`zone` | サイズとゾーン | 文字列 | **必須** | |
| `tags`、`labels` | ネットワークタグ、ラベル | `string[]`、マップ | `tags` は**必須** | |
| `bootDiskImage`、`bootDiskSize`、`bootDiskType`、`bootDiskDeviceName` | ブートディスク | イメージのパス、GiB、`pd-standard` など、文字列 | **必須** | |
| `subnetworkName` | サブネット | サブネットの `name` | **必須** | |
| `serviceAccountScopes` | 既定のサービスアカウントの OAuth スコープ | URL | **必須** | |
| `startupScriptPath` | 起動スクリプト | パス | — | `./scripts/vm-init.sh` |

## プライベート サービス アクセス（`psa.ts`、`googlePsaConfig`）

1 つのピアリング接続に、重ならない予約範囲を複数登録します。

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `psaConstructId` | 1 つだけ作るリソースの construct ID | 文字列 | `google-psa` | deploy 後は変えないこと |
| `isExisting` | 作らずに既存のアドレスを参照する | `boolean` | `false` | |
| `serviceRanges.cloudSql[]` | Cloud SQL の範囲 | `{ rangeName, address, prefixLength, key? }` | `10.100.16.0/20` | |
| `serviceRanges.filestore[]` | Filestore の範囲 | 同上 | `10.100.10.0/24`、`10.100.11.0/24` | `rangeName` は `filestore.ts` の `reservedIpRange` と同じであること。BASIC のインスタンスには最低 /29 が必要 |
| `serviceRanges.cloudbuild[]` | Cloud Build のプライベートプールの範囲 | 同上 | `10.110.0.0/16` | |

## Cloud SQL（`cloudsql/cloudsql.ts`、`cloudSqlConfig`、機能 `dbs`）— PostgreSQL のみ

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `project` | プロジェクト | `PROJECT_NAME` | | |
| `instances[].build` | 作る | `boolean` | **必須** | |
| `name` | インスタンスの名前 | 文字列 | **必須** | 削除した名前は約 1 週間再利用できない。サンプルの名前には日付が付いている |
| `aRecordName` | プライベートゾーン `google.inner` の A レコード | FQDN | — | |
| `edition` | エディション | `ENTERPRISE`、`ENTERPRISE_PLUS` | **必須** | `ENTERPRISE_PLUS` には `db-perf-optimized-*` のティアが必要 |
| `databaseVersion` | バージョン | 例: `POSTGRES_18` | **必須** | |
| `tier` | マシンのティア | 例: `db-custom-2-8192` | **必須** | |
| `region` | リージョン | | **必須** | |
| `availabilityType` | 可用性 | `ZONAL`、`REGIONAL` | **必須** | `REGIONAL` で高可用性（別ゾーンに待機系。費用は約 2 倍） |
| `diskType`、`diskSize`、`diskAutoresize`、`diskAutoresizeLimit` | ディスク | `PD_SSD`/`PD_HDD`、GiB、`boolean`、GiB | **必須** | |
| `username`、`password` | 管理者ユーザー | `GOOGLEDB_ROOT_USER`、`GOOGLEDB_ROOT_PASSWORD` から | | |
| `managedPasswordEnabled` | パスワードを Google が管理する | `boolean` | **必須** | |
| `privateNetwork` | PSA を通したプライベート IP | `boolean` | **必須** | |
| `authorizedNetworks` | 許可するパブリックのネットワーク | CIDR の一覧 | **必須**（`[]`） | |
| `backupEnabled`、`backupStartTime`、`backupRetainedBackups`、`backupTransactionLogRetentionDays` | バックアップ | `boolean`、`HH:MM`（UTC）、個数、日数 | **必須** | |
| `pointInTimeRecoveryEnabled` | ポイントインタイム リカバリ | `boolean` | — | |
| `maintenanceWindowDay`、`maintenanceWindowHour`、`maintenanceUpdateTrack` | メンテナンス | 1（月）〜7、0〜23、`stable`、`canary`、`week5` | **必須** | |
| `highAvailabilityEnabled` | 高可用性 | `boolean` | **必須** | |
| `insightsEnabled`、`queryStringLength`、`recordApplicationTags`、`recordClientAddress` | Query Insights | `boolean`、数値、`boolean`、`boolean` | **必須** | |
| `deletionProtection` | 削除保護 | `boolean` | **必須** | `true` では destroy できない |
| `labels` | ラベル | マップ | **必須** | |
| `databaseFlagsFile` | DB のフラグのファイル | パス | — | `postgresparameters.ts` は `postgresDatabaseFlags[]` `{ name, value }` を export する。アクティブ / アクティブのために `cloudsql.logical_decoding=on` を設定している |

## Filestore（`filestore.ts`、`filestoreConfigs`、機能 `storage`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `project` | プロジェクト | `PROJECT_NAME` | | |
| `instances[].build` | 作る | `boolean` | **必須** | |
| `name`、`key` | 名前、アドレスのキー | 文字列 | **必須**、key = `name` | |
| `location` | ゾーン | 例: `asia-northeast1-a` | **必須** | |
| `tier` | ティア | `BASIC_HDD`、`BASIC_SSD`、`HIGH_SCALE_SSD`、`ENTERPRISE`、`ZONAL`、`REGIONAL` | **必須** | |
| `fileShare.name`、`fileShare.capacityGb` | 共有 | 文字列、GiB | **必須** | |
| `networkName` | VPC | `vpcName` | **必須** | |
| `connectMode` | 接続方式 | `DIRECT_PEERING`、`PRIVATE_SERVICE_ACCESS` | provider の既定 | |
| `reservedIpRange` | PSA の範囲の名前 | `psa.ts` の `rangeName` | — | |
| `aRecordName` | `google.inner` の A レコード | FQDN | — | |
| `labels` | ラベル | マップ | — | |

## シークレット（`secret.ts`、`googleSecretsConfig`、機能 `dbs`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `project` | プロジェクト | `PROJECT_NAME` | | |
| `initialValue` | 最初のバージョンのダミーの値 | 文字列 | `CHANGE_ME` | state に残る。本当の値は `gcloud` で新しいバージョンとして追加する（[operations.ja.md](../operations.ja.md) を参照） |
| `secrets[].key` | キー | 文字列 | **必須** | |
| `secrets[].name` | シークレットの ID | 文字列 | `<PROJECT_NAME>-google-secret-<key>` | |
| `secrets[].description` | 説明 | 文字列 | **必須** | |

## コンテナ（機能 `containers`）

### Cloud Run（`cloudrun.ts`、`gcpRunConfigs[]`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `build` | 作る | `boolean` | **必須** | |
| `name`、`key` | サービスの名前、アドレスのキー | 文字列 | **必須**、key = `name` | |
| `project`、`location` | プロジェクトとリージョン | | **必須** | |
| `image` | コンテナイメージ | 文字列 | **必須** | |
| `port` | コンテナのポート | 数値 | **必須** | |
| `cpu`、`memory` | リソース | `"1"`、`"0.5"`、`"512Mi"` | `"0.5"`、`"256Mi"` | |
| `minInstances`、`maxInstances` | スケーリング | 数値 | `0`、`3` | |
| `maxInstanceRequestConcurrency` | インスタンスあたりの同時リクエスト数 | 数値 | `80` | |
| `cpuAlwaysAllocated` | リクエストの間も CPU を割り当てたままにする | `boolean` | `false` | |
| `allowUnauthenticated` | 誰でも呼び出せる（`allUsers`） | `boolean` | `false` | |
| `useLb` | ロードバランサー経由でだけ到達できる | `boolean` | `false` | `true`: 上り（ingress）は `INTERNAL_LOAD_BALANCER`、`false`: すべてのトラフィック |
| `subnetworkName` | ダイレクト VPC 下りのサブネット | サブネットの `resourceName` | — | |
| `logs`、`logBucket` | ログをログバケットに送る | `boolean`、`cloudlogging.ts` のキー | — | `logs: false` は `_Default` から除外するだけ |

### Cloud Load Balancing（`cloudloadbalancing.ts`、`gcpLbConfigs[]`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `build` | 作る | `boolean` | **必須** | HTTP、リージョンの HTTPS、グローバルの HTTPS を別の項目として残し、`build` で切り替える |
| `name`、`key` | LB の名前、アドレスのキー | 文字列 | **必須**、key = `name` | |
| `names` | `staticIp`、`proxy`、`forwardingRule`、`sslPolicy` の名前 | 文字列 | `<PROJECT_NAME>-google-lb-ip-<name>` など。`sslPolicy` は `<PROJECT_NAME>-google-region-ssl-policy-<name>` | |
| `project`、`region` | | | **必須** | |
| `loadBalancerType` | 範囲 | `"REGIONAL"`、`"GLOBAL"` | **必須** | リージョンの LB にはプロキシ専用サブネットが必要 |
| `protocol`、`port` | フロントエンド | `"HTTP"`、`"HTTPS"`、数値 | **必須** | |
| SSL ポリシー（HTTPS） | TLS の最低バージョン | 固定 | `MODERN` プロファイル、TLS 1.2 以上（`google_compute_region_ssl_policy`。グローバルのロードバランサーは `google_compute_ssl_policy`） | HTTPS プロキシに付けます。名前は `names.sslPolicy` です |
| `reserveStaticIp` | IP を予約する | `boolean` | **必須** | |
| `networkTier`、`loadBalancingScheme` | | `PREMIUM`、`EXTERNAL_MANAGED` | provider の既定 | |
| `dnsConfig.subdomain`、`dnsConfig.fqdn` | 公開ゾーンとレコード | 文字列 | — | `PUBLIC_DOMAIN` から作る。`features.dns` で A レコードを作る |
| `managedSsl` | 証明書 | `{ mode?, certificateName?, domains, validationZone?, dnsAuthorizationNames?, certificatePath?, privateKeyPath? }` | — | `mode: "CERTIFICATE_MANAGER"`（リージョンのみ）: Certificate Manager の Google マネージド証明書（Google が発行・更新）。ドメインごとに DNS 認証（`PER_PROJECT_RECORD`）と、公開ゾーン `validationZone` への CNAME レコードを作る。`features.dns`（ゾーンがないと証明書を作らず、synth で警告が出る）と Certificate Manager API が必要。`dnsAuthorizationNames` の既定は `<PROJECT_NAME>-google-dns-authorization-<LB の名前>-<ドメイン>`。それ以外（`IMPORT` または省略）: ファイルを指定: 自己管理の証明書をアップロード（リージョン）。ファイルなし: Google マネージド（グローバル）。名前の既定は `<PROJECT_NAME>-google-ssl-certificate-<LB の名前>` |
| `sslCertificateNames` | 既存の証明書 | 名前 | — | |
| `backends[]` | バックエンド | `{ name, key?, names?: { serverlessNeg?, healthCheck? }, protocol, loadBalancingScheme, timeoutSec?, cloudRunServiceName?, healthCheck?: { requestPath, port } }` | **必須** | `cloudRunServiceName` は作成する Cloud Run のサービスと一致すること |
| `defaultBackendName` | 既定のバックエンド | `backends[].name` | **必須** | |
| `hostRules[]`、`pathMatchers[]` | ホスト / パスでのルーティング | `{ hosts, pathMatcher }`、`{ name, defaultBackendName, pathRules: [{ paths, backendName }] }` | — | |
| `verifyOrigin` | リージョンの LB だけ。ヘッダー `X-Origin-Verify`（`ORIGIN_VERIFY_TOKEN`）がない要求に、URL マップが 403 を返す。ただし `apiContainerConfig.originVerify.exemptPaths`（`/`、`/healthz`、`/readyz`、`/api`、`/api/`、`/api/healthz`、`/api/readyz`）は除く | `boolean` | なし（確認しない） | トークンが要る。トークンがなければ何もしない。`cloudloadbalancing.ts` の両方の項目で `true`。HTTP の項目は値を平文で送るため、本番では使わない。`GLOBAL` はエラーになる。`hostRules`・`pathMatchers` とは一緒に使えない（この確認が独自のホストとパスのルールを作るため） |
| `gcpPublicZoneNames` | ドメインごとの公開ゾーンのリソース名 | マップ | `<PROJECT_NAME>-google-public-zone-<ドメイン>` | |

## API の WAF と回数制限（`src/config/shared/waf.ts`、`api.google`）

- `api.google.enabled`（既定は `false`）で、リージョナルの Cloud Armor ポリシー `<PROJECT_NAME>-google-armor-policy-api-<LB 名>` を作り、`verifyOrigin: true` の作られるロードバランサー（`src/config/shared/google/cloudloadbalancing.ts`）のリージョナルなバックエンドサービスに付けます。GLOBAL のロードバランサーはヘッダーを確認できないため、ポリシーは付けません。
- ルールは優先度の順に、事前定義の WAF ルールセット `sqli-v422-stable` と `xss-v422-stable`（感度 1。優先度 1000 と 1001。`managedRules: "log"` のときは preview、つまり記録だけ）、ログインの回数制限（2000）、すべてのリクエストの回数制限（3000）、既定のルール（許可）です。回数制限は超えると **429** を返し、`X-Client-Ip` ヘッダーで数えます。
- `api.google.disabledRules`（既定は `942290` と `942550`）のルールは、ルールセットから外します（`opt_out_rule_ids`）。どちらも普通の GraphQL のリクエストに一致するためです。
- `api.google.rateLimit`（既定は `true`。`enabled` のときだけ効きます）で、2 つの回数制限を ON/OFF します。
- 回数制限が ON のとき、フロントエンドのグローバルな API のバックエンドサービスは、リクエストに `X-Client-Ip: {client_ip_address}` を足します。
- 事前定義のルールセットは、リージョナルなポリシーで動きます（dev、2026-12-29、記録だけのモード）。

## CI/CD（`cicd.ts`、`googleCicdConfigs[]`、機能 `cicd`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `build`、`name`、`project` | 作る、パイプラインの名前、プロジェクト | | **必須** | |
| `artifactRegistry.repositoryId`、`location`、`format`、`description` | Artifact Registry | 文字列。`format`: `DOCKER` など | `description` 以外は**必須** | |
| `cloudbuildPrivatePool.workerPoolName`、`location`、`key?` | プライベートプール | 文字列 | **必須** | PSA の `cloudbuild` の範囲が必要 |
| `cloudbuildPrivatePool.machineType` | マシンタイプ | 文字列 | `e2-standard-2` | |
| `cloudbuildPrivatePool.diskSizeGb` | ディスク | GiB | `100` | |
| `cloudbuildPrivatePool.peeredNetworkIpRange` | ピアリング内の範囲 | CIDR または空 | provider が選ぶ | |
| `githubTrigger.build` | トリガーを作る | `boolean` | — | |
| `githubTrigger.name`、`key` | トリガーの名前、アドレスのキー | 文字列 | **必須**、key = `name` | |
| `githubTrigger.connectionName` | Cloud Build の GitHub 接続（第 2 世代） | 名前 | **必須** | deploy の前に gcloud で作って承認する。リージョンは `cloudbuildPrivatePool.location`（[getting-started/google.ja.md](../getting-started/google.ja.md#github-との接続)） |
| `githubTrigger.repositoryName`、`remoteUri` | 接続に登録するリポジトリ | 名前、HTTPS の URL | `appRepository`（`src/config/backend/cicd.ts`） | |
| `githubTrigger.filename` | リポジトリ内のビルドの定義 | パス | `cloudbuild.yaml` | |
| `githubTrigger.serviceAccountId` | ビルドを実行するサービスアカウント（cdktn が作る） | 6〜30 文字 | `cloudbuild-deployer` | `logging.logWriter`、`cloudbuild.workerPoolUser`（プロジェクト）、`artifactregistry.writer`（リポジトリ）が付く |
| `githubTrigger.deployTarget.cloudRunServiceName` | ビルドがデプロイする Cloud Run のサービス | `cloudrun.ts` のサービスの `name`（`build: true`） | — | `_SERVICE` として渡す。サービスアカウントには、そのサービスへの `run.developer` と、既定の Compute のサービスアカウントへの `iam.serviceAccountUser` が付く。そのサービスのイメージは Terraform が無視する。指定しないと、`cloudbuild.yaml` はデプロイの手順で失敗する |
| トリガーのブランチ | push でビルドを起動するブランチ | `src/config/backend/cicd.ts` の `cicdTrigger.branches` | dev `dev`、stg `staging`、prod `prod` | `_REGION`、`_AR_REPOSITORY`、`_WORKER_POOL` は常に渡す |
| `tags` | ラベル | マップ | — | |

## ログ（`cloudlogging.ts`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `googleUseLogBuckets` | `logs: true` のリソースのログを、下のログバケットに送る | `boolean`、`byEnv` | `dev`: `false`、ほか: `true` | `false`: ログバケットとシンクを作らず、ログは `_Default`（30 日）に残る。destroy から 7 日以内にもう一度 deploy する環境向け（削除したバケットの ID は 7 日間再利用できないため） |
| `googleLogBucketsConfig[].key` | `logBucket` から参照するキー | 文字列 | **必須** | 参照されたバケットだけが作られる |
| `bucketId` | バケットの ID | 文字列 | `<PROJECT_NAME>-google-logs-<key>` | 削除した ID は 7 日間再利用できない |
| `location` | ロケーション | リージョン | **必須** | 作成後は変えられない |
| `retentionDays` | 保存期間 | 1〜3650 | **必須** | 30 日を超えると課金される |
| `enableAnalytics` | Observability Analytics | `boolean` | `false` | 一度有効にすると無効にできない |
| `googleLogRouteNames` | 経路（`vpn`、`cloudrun-<サービス>`）ごとのシンクと除外の名前 | `{ sinkName?, exclusionName? }` | `<PROJECT_NAME>-google-log-sink-<経路>` / `-log-exclusion-<経路>` | |

## 監視（`monitoring.ts`）

### アラート（機能 `alerting`、`googleAlertingConfig`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `notificationTargets[]` | メールの通知チャネル | `{ key, name?, emails[] }` | `ALERT_EMAILS` を使う `ops` | `name` の既定は `<PROJECT_NAME>-google-alerts-<key>` |
| `logMetrics[]` | ログベースのメトリクス | `GcpLogMetricDefinition`（`src/constructs/observability/googlecloudmonitoring.ts` を参照） | `[]` | メトリクスの種類は `logging.googleapis.com/user/<name>` |
| `alertPolicies[]` | アラートポリシー | `notificationChannels` を除いた `GcpAlertPolicyDefinition` に、`notify?: string[]`、`loadBalancer?: string`、`cicd?: boolean`、`dbs?: boolean`、`fromStage?`、`enabled?: boolean` を加えたもの。`severity?`：`CRITICAL`、`ERROR`、`WARNING`。`comparison?`：`COMPARISON_GT`、`COMPARISON_LT` | Cloud SQL のディスク使用率が 80 % 超（`dbs`）、レプリケーションの確認ジョブの失敗、API のエラー、削除ジョブの失敗、各リージョンのロードバランサーの 5xx と応答の時間（`total_latencies` の p95 が 1 秒超）、Cloud Build の結果（`cloud-build-succeeded`、`cloud-build-failed`） | `notify`：`notificationTargets` のキー。`loadBalancer`：`cloudloadbalancing.ts` の名前。そのロードバランサーが作られているときだけ作る。`cicd`：`cicd` が有効なときだけ作る。`logMatchFilter`：しきい値の代わりにログ一致の条件（一致するログごとに 1 通、最短 5 分に 1 通）。`enabled: false`：作らない |
| `uptimeCheck` | 作られているロードバランサーごとに `/readyz` の稼働時間チェックとアラートポリシー（構築の段階 3 から） | `{ enabled, period, timeout, selectedRegions?, failedRegionsAbove, duration, notify[] }` | `true`、`60s`、`10s`、すべてのリージョン、`1`、`120s`、`ops` | `failedRegionsAbove` より多いリージョンで `duration` の間失敗すると通知する（Google の推奨の条件）。`period`：`60s`、`300s`、`600s`、`900s` |

### ログのアーカイブ（機能 `logArchive`、`googleLogArchiveConfig`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `deleteOnDestroy` | destroy のときにバケットとログを削除する | `boolean` | `true` | |
| `bucket.name` | Cloud Storage のバケット | 全世界で一意な文字列 | `logArchive` が有効なときは**必須** | 環境ごとの名前は `byEnv` で書く |
| `bucket.location` | ロケーション | リージョン | `LOCATION` | |
| `bucket.lifecycle` | ストレージクラスの変更 / 削除 | `{ toArchiveClassDays?, deleteDays? }` | `30`、`365` | |
| `sinkName` | ログシンク | 文字列 | `<PROJECT_NAME>-google-log-archive` | |
| `cloudRunServices` | アーカイブするサービス | 名前 | 作成したすべてのサービス | |
| `filter` | 代わりに使うログのクエリ | 文字列 | — | |
| `labels` | ラベル | マップ | — | |

## プライベート DNS（`privatezone.ts`、`googlePrivateZoneParams`、`hostZones` が有効なとき）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `enableForwarding` | ほかのクラウドのプライベートドメインを転送する | `boolean` | `true` | |
| `forwardingDomains` | ドメイン | 文字列 | Azure の PostgreSQL / Private Link / Azure Files のドメイン、`azure.inner`、`aws.inner` | |
| `forwardingZoneNames`、`privateZoneNames` | ドメインごとのゾーンの名前 | マップ | `<PROJECT_NAME>-google-forwarding-zone-<ドメイン>` / `-private-zone-<ドメイン>` | 相手の DNS に到達できるときは転送ゾーン、そうでなければプライベートゾーン |
| `forwardingZoneDescription`、`privateZoneDescription`、`labels` | 説明とラベル | | | |
| `inboundServerPolicyName` | AWS / Azure からの問い合わせを受け付けるポリシー | 文字列 | `gcp-resolver-inbound` | |
| `peeredDnsDomainNames` | Service Networking のピアリングされた DNS ドメイン（転送するドメイン → ピアリングの名前）。Google のサービス提供側のネットワークにある Cloud SQL が、これらのドメインを VPC 経由で解決し、レプリケーションのサブスクリプションが他の DB にプライベート DNS の名前で接続できる | ドメイン → 文字列 | `aws.inner` → `aws-inner`、`azure.inner` → `azure-inner` | 接続している転送ドメインについて、Private Service Access の接続があるとき（dbs か storage）に作る。Google のドキュメントでは Cloud SQL は DNS ピアリングの対象外とされているが、PostgreSQL の論理レプリケーションで動作を確認済み（2026-10-25）。Cloud DNS API が必要 |
| `cloudSqlARecords`、`filestoreARecords` | 短い名前のゾーン `google.inner` | `{ internalZoneName, zoneResourceName, zoneDescription }` | `google.inner` | 2 つで 1 つのゾーンを共有する |

## VPN（`vpn.ts`、`googleVpnParams`）

| 項目名 | 設定する内容 | 設定できる値 | 指定がない場合のデフォルト値 | 備考 |
|---|---|---|---|---|
| `logs`、`logBucket` | VPN と Cloud Router のログ | `boolean`、`cloudlogging.ts` のキー | `true`、`vpn` | |
| `vpnGatewayName`、`connectDestination` | ゲートウェイの名前、共有のゲートウェイのラベル | 文字列 | **必須** | |
| `gatewayIpName`、`forwardingRuleNames` | トンネル 1 本（Classic VPN）のアドレスと、ルール `esp`、`udp500`、`udp4500` | 文字列 / マップ | | `singleTunnel` のみ |
| `haIpNames` | HA VPN のアドレス（2 つ） | 文字列 | | `haBgp` のみ |
| `peers.<aws\|azure>` | 相手ごとの名前: `externalGatewayName`、`tunnelNames`、`routeNames`（静的ルート、`singleTunnel` のみ）、`routerInterfaceNames`、`routerPeerNames` | 文字列。順番どおりに使う | `<PROJECT_NAME>-google-<種類>-<相手>-<n>` | AWS はトンネル 4 本（接続 2 つ × トンネル 2 本） |
| `cloudRouterName` | Cloud Router | 文字列 | **必須** | |
| `bgpGoogleAsn` | Google 側の BGP の ASN | 数値 | `65000` | |
| `ikeVersion` | IKE のバージョン | `1`、`2` | `2` | |
| `customIpRanges` | ルーターが広告する範囲 | CIDR の一覧 | `10.100.0.0/16`、`35.199.192.0/19` | Cloud SQL / Filestore（PSA）と Google の DNS |
| `labels` | ラベル | マップ | — | |

## カスタムロール（削除した部品）

部品 `src/constructs/iam/googleiam.ts`（クラス `GcpIamResources`）は、Google Cloud のカスタム IAM ロール、サービスアカウント、そのサービスアカウントへのプロジェクトレベルのロールの割り当てを作るものでした。どのスタックも使っていなかったため、ファイルを削除しました。

- コンストラクタ：`new GcpIamResources(scope, id, provider, config)`。`provider` は `GoogleProvider`。
- `GcpIamResourcesConfig`：`projectId`（必須）、`customRoles?`（`GcpCustomRoleDefinition[]`：`roleId`、`title`、`permissions`、`description?`）、`serviceAccounts?`（`GcpServiceAccountDefinition[]`：`accountId`、`displayName?`、`projectRoles?`。同じ部品のカスタムロールは `roleId` で指定し、ほかのロール名はそのまま使う）、`hooks?`（`onCustomRoleCreated`、`onServiceAccountCreated`）。
- 作られたリソースは `createdCustomRoles`（`roleId` で引く）と `createdServiceAccounts`（`accountId` で引く）に保持されます。

最小の使用例（スタックのコンストラクタの中。import のパスは呼び出し元のファイルから見た相対パスに合わせます）：

```ts
import { GcpIamResources } from "../constructs/iam/googleiam";

const iam = new GcpIamResources(this, "gcp-iam", provider, {
  projectId: "my-project-id",
  customRoles: [
    { roleId: "appDeployer", title: "App deployer", permissions: ["run.services.get"] },
  ],
  serviceAccounts: [
    {
      accountId: "app-deployer",
      displayName: "App deployer",
      projectRoles: ["appDeployer", "roles/logging.logWriter"],
    },
  ],
});
```

部品を復元するには、リポジトリのルートで実行します（`<commit>` は、ファイルを削除したコミット。`git log` の出力の 1 行目）：

```bash
git log --diff-filter=D --oneline -- app/src/constructs/iam/googleiam.ts
git show <commit>^:app/src/constructs/iam/googleiam.ts > app/src/constructs/iam/googleiam.ts
```
