# 運用

[English](operations.md)

deploy / destroy の手順と既知の問題です。コマンドはすべて、その環境の `cdktn-webinfra` コンテナの中で、`/app` から実行します（getting-started.ja.md の「環境」を参照）。

## 環境

各コンテナは 1 つの環境（コンテナの起動時に指定した `DEPLOY_ENV`）を扱います。その環境の認証情報（`.env.<環境名>`）、設定（`src/config/` の `byEnv`）、state（`state/<環境名>/base.tfstate`、`backend.tfstate`、`frontend.tfstate`。「スタック」を参照）を使います。

```bash
# ホストで
DEPLOY_ENV=stg docker compose -p cdktn-stg up -d
docker compose -p cdktn-stg exec cdktn-webinfra bash
# コンテナの中で
echo "$DEPLOY_ENV"   # diff / deploy / destroy の前に環境を確認する
```

同時に操作する環境は 1 つだけにしてください。コンテナは `app/` とその `cdktf.out/` を共有しています。

## スタック

アプリのスタックは 3 つです（`app.ts`）。

| スタック | 内容 | state |
|---|---|---|
| `base` | クラウドの公開ゾーン（`src/config/publiczones.ts`、features.dns）と、親ゾーンへの NS レコード | `state/<環境名>/base.tfstate` |
| `backend` | それ以外すべて：ネットワーク、データベース、基盤、ロードバランサー、DNS の A レコード、プライベート DNS | `state/<環境名>/backend.tfstate` |
| `frontend` | フロントエンドのサイト（`src/config/frontend/`）：AWS の静的サイト（S3 バケット、CloudFront、証明書、サイトの DNS レコード）、Google の静的サイト（Cloud Storage バケット、グローバルのロードバランサー、証明書、サイトの DNS レコード）、Azure の静的サイト（静的 Web サイトのストレージ、Application Gateway、証明書。Let's Encrypt は Key Vault と更新ジョブを使う）。公開名（重み付きの Route 53 レコードとヘルスチェック、`src/stacks/frontend/publicname.ts`）。証明書の監視（`src/stacks/frontend/monitoring.ts`） | `state/<環境名>/frontend.tfstate` |

backend と frontend はゾーンを名前で探すため、`base` を先に deploy し、最後に destroy します。frontend は backend に依存しません。この手順書のコマンドは 3 つのスタックすべてを指定します：

```bash
cdktn diff base backend frontend      # 3 つのスタックの plan を確認する
cdktn deploy base backend frontend
cdktn destroy frontend backend base   # frontend と backend を先に、次に base
```

frontend だけを deploy・diff・destroy するには（base だけが必要です）、コマンドごとに `CDKTN_STACKS` を指定します：

```bash
CDKTN_STACKS=base,frontend cdktn diff base frontend
CDKTN_STACKS=base,frontend cdktn deploy base frontend
CDKTN_STACKS=base,frontend cdktn destroy frontend base
```

cdktn は、コマンドにスタック名の一部しか指定しなくても、アプリのすべてのスタックを合成します。`CDKTN_STACKS=base,frontend` では backend がアプリに含まれないため、backend の設定の誤りで実行が止まることはなく、`destroy frontend base` に `backend` を指定する必要もありません。この変数がないと、`cdktn destroy frontend base` は「The following dependant stacks are not included in the stacks to run: backend」で失敗します。backend だけの場合は `CDKTN_STACKS=base,backend` で同じようにできます。変数は、`.env.<環境名>` ではなくコマンドの行に指定してください。

Google の静的サイト（`src/config/frontend/google/`）の注意：

- 中身のあるバケットは、`forceDestroy` が `true` でなければ削除されません。例の設定では dev だけ `true` にしています（`byEnv`）。ほかの環境では、`cdktn destroy` の前にバケットを空にしないと destroy が失敗します。
- Google 管理の証明書（`CERTIFICATE_MANAGER`）は、DNS レコードがあり Google がその検証を終えたあとに発行されます。最初の deploy は、証明書が有効になる前に終わることがあり、それまで HTTPS は失敗します。発行にかかる時間は、まだ測っていません。

Azure の静的サイト（`src/config/frontend/azure/`）の注意：

- フロントエンドのリソースグループは、最初の deploy の前に存在している必要があります。cdktn は作りません。
  `az group create --name rg_multicloud --location "Japan East"`（名前は `src/config/frontend/azure/network.ts` の `frontendAzureNetworkConfig.resourceGroupName`）。
- Basic の SKU は preview です。サブスクリプションごとに一度、機能を登録し、`Registered` になるまで待ち、リソースプロバイダーを登録します：
  `az feature register --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku`、
  `az feature show --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku --query properties.state`、
  `az provider register --namespace Microsoft.Network`。
- ストレージアカウントは中身ごと削除されます。残したい内容は、`cdktn destroy` の前に別に退避してください。
- フロントエンドの Key Vault（Let's Encrypt のときだけ）は、RBAC のみでインターネットから到達できます。証明書は、フロントエンドの Container Apps 環境の更新ジョブが更新します。失敗は、ジョブの実行一覧（`az containerapp job execution list`）で確認できます。

フロントエンドの CI/CD（任意。`src/config/frontend/cicd.ts`。既定では無効。フラグは `src/config/commonsettings.ts` の `frontendCicd`）。各クラウドが、`Otazoman/multipleclouds-frontend-app` の環境のブランチへの push で、そのクラウドのサービスでサイトをビルドし、そのクラウドのサイトへアップロードします：

1. バックエンドが使う接続（AWS の CodeConnections `multicloud-github`、Google Cloud Build の `multicloud-github`、Azure DevOps の GitHub サービス接続）が、フロントエンドのリポジトリもカバーしていることを確認します。新しい接続は不要です。
2. ビルド定義（`buildspec.yml`、`cloudbuild.yaml`、`azure-pipelines.yml`）をフロントエンドのリポジトリに置きます。
3. サイトをビルドするクラウドごとに、`src/config/commonsettings.ts` で `frontendCicd: true` にします。
4. `CDKTN_STACKS=base,frontend cdktn diff base frontend` の後、`CDKTN_STACKS=base,frontend cdktn deploy base frontend` を実行します。
5. 新しいサイトは、各パイプラインを一度手で実行するまで空です。CodeBuild プロジェクト、Cloud Build トリガー（Run trigger）、Azure DevOps のパイプラインを手で起動し、それぞれがサイトへアップロードしたことを確認してください。

詳しくは [configuration/frontend.ja.md](configuration/frontend.ja.md) の「サイトの CI/CD」を参照してください。

本文の `cdktn deploy`・`cdktn diff`・`cdktn destroy` は、スタック名を付けない場合も上のコマンドを指します。1 つのスタックだけを実行するには `--ignore-missing-stack-dependencies` を付けます。例：`cdktn deploy backend --ignore-missing-stack-dependencies`。

**既存の deploy：** このスタック分割の前に deploy した環境の公開ゾーンは、古い state にあります。`base` へ移す（state の移行）手順は用意しません。そのような環境は、先に前の版で destroy してから、この構成を deploy してください（`cdktn deploy base backend frontend`）。

環境ごとの state を入れる前の deploy（state は `terraform.app.tfstate`）も移行しません。先に前の版で destroy してから、この構成を deploy してください。この構成では、認証情報と秘密の値を `.env.<環境名>`（テンプレート: `.env.ENV.sample`）に入れ、`.env` にはツールのバージョンだけを残します。

## 環境を構築する

初回のデプロイ（または destroy の後のデプロイ）です。インフラの手順に、アプリのリポジトリの手順が間に入ります
（そのリポジトリの getting-started の「全体の流れ」）。

`cdktn deploy` は 3 回実行します。2 つの設定は、cdktn の外の作業が終わってからでないと有効にできないためです。
環境の**構築の段階**がそれらを決めます（`src/config/buildstage.ts`）。cdktn のコンテナで `npm run build-stage -- <段階>` で
設定し、`npm run build-stage` で表示します。段階は Terraform の state と同じ `state/<環境名>/build-stage.json` に
記録されます（Git の管理外）。ファイルがなければ段階 1 です。

| 段階 | deploy | API コンテナの設定（`src/config/shared/apicontainer.ts`） | 先に有効にできない理由 |
|---|---|---|---|
| 1 | 1 回目（手順 3） | `azureSecretReady`・`readinessProbe`・`journalPrune.enabled`・`replicationMonitoringConfig.job.enabled` を無効 | — |
| 2 | 2 回目（手順 5）、シークレットを入れた後 | `azureSecretReady` を有効 | Azure の Container App は Key Vault のシークレットがないと起動できず、シークレットは 1 回目で Key Vault ができた後にしか入れられない（VNet の中から。AWS と Google Cloud のダミーの値と違い、cdktn は作れない） |
| 3 | 3 回目（手順 8）、CI/CD がすべてのクラウドに API をデプロイした後 | 3 つとも有効 | 仮のイメージは `/` にしか応答しない（`/readyz` のヘルスチェックが失敗する）。変更履歴の削除ジョブとレプリケーションの確認ジョブも、最初から API のイメージで動くよう、ここで作る |

3 回目が本当に必要なのは `readinessProbe` だけです。削除ジョブは、もっと前に作ることもできます（AWS と Google Cloud は
1 回目から、Azure はジョブが Key Vault のシークレットを使うので 2 回目から）。その場合ジョブは仮のイメージで作られ、
CI/CD が API のイメージに切り替えます。ただ、API のデプロイより前にスケジュールの時刻が来ると失敗するため、
`readinessProbe` と一緒に作ります。

フロントエンドのスタックは構築の段階に依存しません（`src/stacks/frontend/` と `src/config/frontend/` は `src/config/buildstage.ts` を使わない）。そのため、どの段階でも同じ手順で deploy します。

| # | 作業 | 場所 |
|---|---|---|
| 1 | 事前準備（一度だけ）：`.env.<環境名>`（Key Vault 用の自分のオブジェクト ID `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` を含む）、クラウドの権限と API、親ゾーンからの委任（親ゾーンのアカウントの IAM ロールと `state/<環境名>/parent-dns.json`。ファイルがなければ deploy 中に NS レコードを手動で登録） | [getting-started.ja.md](getting-started.ja.md) の「公開 DNS のサブドメインの委任」 |
| 2 | `npm run build-stage` で段階 1 であることを確認（`npm run before-destroy` が 1 に戻す。そうでなければ `npm run build-stage -- 1`）。destroy の後は、まだ再利用できない名前も変える（下の「destroy の後にもう一度 deploy する」） | cdktn のコンテナ、設定ファイル |
| 3 | `cdktn diff base backend frontend` の後、`cdktn deploy base backend frontend`（下の「deploy」） | cdktn のコンテナ |
| 4 | すべてのクラウドにパスワードを入れる：`scripts/secrets-set.sh <cloud>`（アプリのリポジトリ。下の「シークレット」） | AWS と Google Cloud は Cloud Shell か VM、Azure は VM |
| 5 | `npm run build-stage -- 2` の後、`cdktn deploy base backend frontend`。プライベート DNS の無いクラスタ（`hostZones` が無効）は `npm run build-stage -- 2 --azure-db-ip <IP>`（下記） | cdktn のコンテナ |
| 6 | データベースのセットアップと最初の利用者の作成（アプリのリポジトリの getting-started）：クラスタはどれか1台の VM で `scripts/cluster-setup.sh <cloud>`、クラウド単体は各クラウドの VM で `scripts/node-setup.sh <cloud>`。利用者がいなければ、セットアップが最初の利用者を尋ねる。プライベート DNS が無いときは、deploy が表示した 1 行（出力 `cluster-setup-hosts`）をコマンドの前に付ける | VM（最初の利用者には Node.js 24 が必要） |
| 7 | API のデプロイ：インフラを構築した直後はマージする新しいコミットがないので、`scripts/run-pipelines.sh` を実行する（アプリのリポジトリの getting-started）。すべてのクラウドの API とフロントエンドのパイプラインを `dev` で開始し、終わるまで待って結果の表を 1 つ表示する。パイプライン：`api-service-cicd`（`src/config/backend/aws/cicd.ts`）、`github-push-trigger`（`src/config/backend/google/cicd.ts`）、`multicloud-api-deploy`（`src/config/shared/azure/cicd.ts`）、およびフロントエンドのもの。ビルドの結果はメールでも届く（下の「アラート」） | 3 つの CLI にサインインした端末（VM でも可） |
| 8 | `npm run build-stage -- 3` の後、`cdktn deploy base backend frontend`：ロードバランサーとコンテナ基盤が `/readyz`・`/healthz` を使い、変更履歴の削除ジョブが作られる。deploy のたびに、各ロードバランサーの API のヘルスチェック用の URL が表示される（出力 `api-health-urls`。`cdktn output` でも表示できる）。AWS でオリジン検証を有効にしている（`verifyOrigin`）場合、この URL はヘッダーがないと 403 を返すので、`curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" <URL>` で確認する | cdktn のコンテナ |

構築の後の API のリリースでは `cdktn deploy` は不要です（環境のブランチへのマージだけ）。段階は 3 のままです。

### プライベート DNS の無いクラスタ

プライベート DNS（`hostZones`）を使うのが本来の構成です。費用を抑えるとき（dev など）は、プライベート DNS が無くてもクラスタは
動きます。API とデータベースは、AWS には Aurora のクラスタのエンドポイント（公開 DNS がプライベート IP を返す）、Google Cloud
には Cloud SQL のプライベート IP（どちらも cdktn が設定）、Azure にはデータベースのプライベート IP で接続します。Azure の IP は
cdktn が調べられないので、手順 5 で記録します：

```bash
# 1 回目の deploy の後（Cloud Shell など、Azure にサインインした端末で）
az network private-dns record-set a list -g rg_multicloud \
  --zone-name privatelink.postgres.database.azure.com \
  --query '[].aRecords[0].ipv4Address' -o tsv
# 手順 5、cdktn のコンテナで（段階 3 でも引き継がれる）
npm run build-stage -- 2 --azure-db-ip <IP>
cdktn deploy base backend frontend
```

deploy の最後に、DB のスクリプト用の接続先が表示されます（出力 `cluster-setup-hosts`。例：`NODE_AWS_HOST=... NODE_GOOGLE_HOST=...
NODE_AZURE_HOST=...`。`cdktn output` でも表示できます）。手順 6 で、その 1 行をコマンドの前に付けます：
`NODE_AWS_HOST=... NODE_GOOGLE_HOST=... NODE_AZURE_HOST=... scripts/cluster-setup.sh aws`。

Azure のデータベースの IP が変わったとき（HA のフェイルオーバーなど。自動では検知しません。Azure からのレプリケーションが止まり、
API のログに接続のエラーが出ます）は、新しい IP を記録し（`npm run build-stage -- <今の段階> --azure-db-ip <IP>`）、`cdktn deploy`
（API の接続先）と、新しい 1 行を付けた `scripts/cluster-setup.sh` の再実行（サブスクリプションの接続先）を行います。

## deploy

```bash
cdktn diff base backend frontend     # 必ず先に plan を確認する
cdktn deploy base backend frontend
```

## destroy

```bash
npm run before-destroy   # 親と一緒に削除されるものを state から外す
cdktn destroy frontend backend base
```

`before-destroy`（`scripts/before-destroy.sh`）は、Azure の PostgreSQL のサーバーのパラメータを Terraform の state から外します。パラメータの destroy はサーバーの値を戻す操作で、データベースに論理レプリケーションのスロットがあると失敗します（下の「Azure — PostgreSQL: サーバーのパラメータを戻せない」）。パラメータはサーバーと一緒に削除されます。クラウドには何も変更しません。

マネージドサービスの中には、リソースを非同期に解放するものがあります。そのため、依存関係の順序が正しくても、destroy がエラーで止まることがあります。下の既知の問題を確認し、指示があれば `cdktn destroy` をもう一度実行してください。

1 つのクラウドで待ちが必要なとき（下の Google Cloud のサブネットなど。1〜2 時間）、Terraform は最初のエラーで止まり、他のクラウドのリソースも残ります。他のクラウドを先に削除し、待つクラウドは後で `cdktn destroy` で削除します：

```bash
cd /app/cdktf.out/stacks/backend
# Azure（AWS は aws_）。削除するものが計画に表示されるので、確認して yes
terraform destroy $(terraform state list | grep -E '^(azurerm_|azuredevops_)' | sed 's/^/-target=/')
```

それらに依存するもの（他のクラウドの Azure との VPN の接続など）も一緒に削除されます。Terraform は一部だけの destroy だという警告を出します。

### destroy の後にもう一度 deploy する

削除したリソースの名前は、しばらく再利用できないものがあります。また、削除したリソースに入れていた値は消えています。`cdktn deploy` の前に：

| # | 対象 | 理由・方法 |
|---|---|---|
| 1 | Google Cloud：Cloud SQL のインスタンスの `name` を変える（`src/config/backend/google/cloudsql/cloudsql.ts`） | 削除したインスタンス名は約1週間再利用できません。末尾の日時を新しくします（例：`cloudsql-postgres-instance-2026-1018-1500`）。この名前を参照している設定は他にありません（API は deploy のときにインスタンスのアドレスを受け取り、プライベート DNS の名前 `aRecordName` は変わりません）。インスタンス名を指定するコマンド（`gcloud sql instances describe` など）は新しい名前で実行します |
| 2 | Google Cloud：ログのバケットの ID（`googleUseLogBuckets` が `true` のときだけ） | 削除したバケットの ID は 7 日間再利用できません（上の「ログ」）。dev は `false` のままにしています |
| 3 | Azure：Key Vault の名前（既にあるというエラーで deploy が失敗したときだけ） | provider は destroy のときに論理削除された Key Vault を完全に削除（purge）します。されなかった場合（purge の権限がないなど）は、`az keyvault purge --name <Key Vault の名前>` を実行します |
| 4 | 構築の段階を 1 にする：destroy の前の `npm run before-destroy` が 1 に戻す（`npm run build-stage` で確認） | 新しい Key Vault にはまだシークレットがなく（参照する Container App は起動できません）、CI/CD が API をデプロイするまでコンテナは仮のイメージで動くためです |

deploy の後は、初回と同じく、シークレットを入れ直し（下の「シークレット」。値はストアと一緒に削除されています）、データベースをセットアップし直し（アプリのリポジトリの getting-started の「データベースのセットアップ」）、API をデプロイし（上と同じくパイプラインを 1 回実行）、構築の段階を進めます（「環境を構築する」の手順 4〜8）。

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

## Azure — Application Gateway の Let's Encrypt の証明書

`mode: "LETS_ENCRYPT"`（`src/config/shared/azure/applicationgateways.ts`）では、deploy が更新ジョブを 1 回起動して証明書を待ちます（`[cert-job-wait]` の行）。その後はジョブが毎日動き、期限の 30 日前に更新します。作業は不要です。

```bash
# ホストの Azure CLI: ジョブの実行の一覧と、今すぐ実行する
az containerapp job execution list -n <ジョブ名> -g <リソースグループ> -o table
az containerapp job start -n <ジョブ名> -g <リソースグループ>
```

ログ（Log Analytics）: `ContainerAppConsoleLogs_CL | where ContainerJobName_s == "<ジョブ名>"`（`[cert-renew]` の行）。deploy が待ちの途中で失敗したら、ログを確かめ（多くは公開ゾーンの DNS の委任か、ロールの割り当ての反映待ち）、もう一度 `cdktn deploy` を実行します。Let's Encrypt は同じ名前の証明書を 7 日に 5 枚までしか発行せず、環境を作るたびに 1 枚使います。もっと頻繁に作り直すときは `acmeServer: "staging"` にします（ブラウザは信頼しない）。

フロントエンドの Application Gateway（`src/config/frontend/azure/` の `mode: "LETS_ENCRYPT"`）も同じように動きます。それぞれに更新ジョブがあり、フロントエンドの Container Apps 環境（`frontend-cert-env`）で動きます。スケジュールと更新の期間は同じです（`src/config/shared/azure/certrenewal.ts`）。詳しくは [configuration/frontend.ja.md](configuration/frontend.ja.md) を参照してください。

## Azure の API の WAF

API の Application Gateway（`src/config/shared/azure/applicationgateways.ts` の `plain-https-appgw` と `plain-http-appgw`）は、WAF（SKU `WAF_v2`。今は dev だけ）を使います。ルールセットは Microsoft の Default Rule Set 2.2（`Microsoft_DefaultRuleSet` 2.2）で、モードは Prevention です。OWASP 3.2 は、`wafConfig` の `ruleSetType` と `ruleSetVersion` で選べます。WAF のログは、Log Analytics ワークスペースのテーブル `AGWFirewallLogs` に送られます（`wafLogs`。テーブルは最初のログが届いたときに作られます）。

誤検知（アプリの正しいリクエストを WAF が拒否すること）を調べるには、Log Analytics でテーブルを検索します:

```kql
AGWFirewallLogs | where TimeGenerated > ago(1h) | take 50
```

各行のルールと動作は、結果の列から読みます（テーブルの意味は Microsoft のリファレンスで確認します）。

アプリの変更を Detection モードで確かめるときは、Gateway の `wafConfig` の `firewallMode` を `"Detection"` にし、backend スタックを deploy して、アプリを使います。Detection モードの WAF は、ログに記録するだけで拒否しません。確かめたら `firewallMode` を `"Prevention"` に戻し、backend スタックをもう一度 deploy します。Detection の間、Gateway は `X-Origin-Verify` ヘッダーのないリクエストを拒否しません。確認するのは API だけです。

アプリの正しいリクエストを標準ルールが拒否するときは、WAF を止めるのではなく、そのルールだけを無効にします。ログにあるルールグループとルールの番号を `disabledRules`（`src/config/shared/azure/applicationgateways.ts` の `API_GATEWAY_WAF`）に書き、backend スタックを deploy します:

```ts
disabledRules: { SQLI: ["942100"] },
```

書いた行を消してもう一度 deploy すると、ルールは有効に戻ります。標準ルールは点数を足していき、点数が高くなりすぎると、ログにルール `949110`（`Inbound Anomaly Score Exceeded`）が出てリクエストが拒否されます。これは合計の点数の結果なので、同じリクエストに一致したほかのルールを探します。Microsoft_DefaultRuleSet 2.2 のルールグループの名前（例：`SQLI`、`XSS`、`PROTOCOL-ENFORCEMENT`）は、OWASP の名前（`REQUEST-942-APPLICATION-ATTACK-SQLI` など）と違います。ルールグループと番号はルールセットごとに違うため、`ruleSetType` や `ruleSetVersion` を変えるときは `disabledRules` も見直します。ルールグループと番号は [Microsoft の一覧](https://learn.microsoft.com/en-us/azure/web-application-firewall/ag/application-gateway-crs-rulegroups-rules) で確認できます。

## WAF と回数制限

API には、各クラウドで Web アプリケーションファイアウォール（WAF）と、クライアントの IP アドレスごとの回数制限があります。どちらも設定ファイル `src/config/shared/waf.ts` の `api` で切り替えます。リソースの側には値を書いていません。ON/OFF と上限は、このファイルから読まれます。

| 設定 | 意味 |
|---|---|
| `api.aws.enabled` | `true` で、リージョナルの Web ACL（AWS WAF）を作り、オリジン用ヘッダーを確認する API の ALB に関連付けます |
| `api.google.enabled` | `true` で、オリジン用ヘッダーを確認する API のリージョナルなロードバランサーに Cloud Armor のポリシーを付けます |
| `api.azure.enabled` | API の Application Gateway の SKU を決めます。`true` は WAF_v2、`false` は Standard_v2 です。Azure の回数制限には `true` が必要です |
| `api.<cloud>.rateLimit` | `true` で、そのクラウドの回数制限のルールを作ります（そのクラウドの WAF が ON のときだけ効きます） |
| `api.google.disabledRules` | 正しいリクエストに一致するため、Google で外す標準ルール。番号はログにあるもの（`preconfiguredExprIds`）。既定は `942290` と `942550`（普通の GraphQL のリクエストに一致する） |
| `api.managedRules` | `"log"` は標準ルールの一致を記録するだけです（AWS と Google）。`"block"` は一致したリクエストを拒否します |
| `api.rateLimits` | `windowSeconds`（60 か 300）、`all`（すべての API パスの、期間ごとの上限）、`login`（ログインのパスの、期間ごとの上限。`all` 以下）。AWS で使える上限は 10 以上です |

既定値は、AWS と Google が OFF、Azure は dev だけ `enabled` です。既定値のままでは、deploy で新しいリソースは作られません。

WAF と回数制限には、`.env.<env>` の `ORIGIN_VERIFY_TOKEN` が必要です。ルールが数えるのは `X-Origin-Verify` ヘッダーを持つリクエストだけです。ロードバランサーは、ほかのリクエストを先に 403 で返すからです。トークンがないと、synth はトークンの値を表示せずにエラーで止まります。

クライアントの IP アドレスは、クライアントではなくフロントエンドから届きます。フロントエンドは、見えた送信元のアドレスを `X-Client-Ip`（AWS と Google）または `X-Forwarded-For`（Azure）に設定し、クライアントが送ったものは上書きします。このヘッダーを付けるのは、そのクラウドの回数制限が ON のときだけです。

### ON と OFF の切り替え

1. `src/config/shared/waf.ts` を編集します（例: `api.aws.enabled` を `true` にする）。最初は `managedRules: "log"` のままにします。
2. **ON にするときは、先に frontend スタック**（`cdktn deploy frontend`）、**次に backend スタック**（`cdktn deploy backend`）を deploy します。回数制限が始まる時点で、フロントエンドがクライアントのアドレスを送っている必要があるためです。逆の順にすると、frontend を deploy するまでの間、Google では全員で 1 つの上限を共有し、AWS と Azure では回数制限が正しく働きません。
3. **OFF にするときは逆の順**です。値を `false` に戻し、backend スタック、frontend スタックの順に deploy します。

環境を最初から作るときは、いつもの順（backend、frontend）で構いません。まだ利用者がいないためです。

### 一致の読み方

- **AWS**: Web ACL は、ルールごとの名前の CloudWatch メトリクスを送ります（`api-login-rate-limit`、`api-all-rate-limit`、`AWSManagedRulesCommonRuleSet`、`AWSManagedRulesKnownBadInputsRuleSet`、`AWSManagedRulesSQLiRuleSet`）。AWS コンソールの Web ACL のサンプリングされたリクエストで、各リクエストと一致したルールを見られます。オリジン用トークン、Cookie、Authorization の値は、サンプルでは置き換えられます（データ保護）。
- **Google**: Cloud Armor のポリシー（既定の名前は `<PROJECT_NAME>-google-armor-policy-api-<ロードバランサー名>`）は、一致を Cloud Logging のロードバランサーのリクエストログに書きます。各ログのルールの優先度と preview の項目を見ます（項目名は Google の Cloud Armor のログの説明にあります）。API のリクエストログは、ポリシーが ON の間だけ書きます。OFF にしたあとも、バックエンドサービスのログの設定が Google 側に残ることがあります。不要ならコンソールで無効にしてください。
- **Azure**: Log Analytics ワークスペースのテーブル `AGWFirewallLogs`（上の「Azure の API の WAF」を参照）。回数制限のルールは、`ApiLoginRateLimit`（優先度 3）と `ApiAllRateLimit`（優先度 4）です。

### ログから block へ

1. `managedRules: "log"` で deploy して、アプリを使います。上のメトリクスやログで、正しいリクエストへの一致を確認します。
2. ログに正しいリクエストへの一致があるときは、まだ `"block"` にしないでください。Google では、そのルールの番号を `api.google.disabledRules` に足し、backend スタックを deploy して、もう一度確かめます。ログに出るのは最初に一致したルールだけなので、別のルールが隠れていることがあります。AWS には、ルールごとの例外の設定がまだありません。管理者に相談してください。
3. `managedRules: "block"` にして backend スタックを deploy します。アプリをもう一度確認します。

回数制限は、すぐに拒否します。期間内の上限は、クライアントの IP アドレスごとに数えます。上限を超えたクライアントには **429 Too Many Requests** が返ります（Azure は、既定では 403 です）。ほかのクライアントには影響しません。同じ IP アドレスの後ろにいる利用者（会社のネットワークなど）は、上限を共有します。上限が低すぎると正しい利用者が拒否されるため、値を下げる前に一致を確認してください。

### この防御の限界

- 上限は IP アドレスごとに数えます。多くのアドレスを使うクライアントは止まりません。
- 数えられるのは、正しいトークンを持つリクエストだけです。トークンは秘密です。持っている人は API を直接呼び出し、任意の `X-Client-Ip`（または `X-Forwarded-For`）を送れるため、その人には上限が効きません。トークンの変更は「Secrets」の「オリジン確認用トークン」の手順で行います。
- 回数制限は、フロントエンドが見たアドレスで数えます。フロントエンドを通るクライアントは、それを変えられません。フロントエンドが上書きするからです。


### フロントエンドの入口（`frontend`）

フロントエンドは、同じファイルの `frontend` に独自の ON/OFF を持ちます。API の ON/OFF とは独立しているため、どちらか片方だけを ON にできます。

| 設定 | 意味 |
|---|---|
| `frontend.aws.enabled` | `true` にすると、作られた配信それぞれに CloudFront の Web ACL（スコープ CLOUDFRONT、作成先は us-east-1）が付きます |
| `frontend.google.enabled` | `true` にすると、API ルートがある作られたサイトそれぞれの `/api` のバックエンドサービスに、グローバルな Cloud Armor ポリシーが付きます |
| `frontend.azure.enabled` | `true` にすると、入口の Gateway が WAF_v2 になり、API と同じポリシー（Microsoft DRS 2.2、Prevention）と回数制限のルールが付きます。`false` なら Basic のままです |
| `frontend.rateLimits.windowSeconds` | 期間。60 か 300 秒です |
| `frontend.rateLimits.all` | クライアントの IP アドレスごとに、期間内に許すリクエスト数。AWS の WAF が ON のときは 10 以上が必要です |

守られるもの: 入口へのすべてのリクエスト、つまり静的ファイルと `/api` のルートです。`/api` のリクエストは、入口の上限を通ってから API の上限を通ります。そのため、`frontend.rateLimits.all` は `api.rateLimits.all` より大きくしてください。そうしないと、入口が先に利用者を止めてしまい、API 側の上限は使われなくなります。

- **429 か 403**: AWS と Google は、上限を超えると **429 Too Many Requests** を返します。Azure のルールの動作は Block で、既定では **403** を返します。そのため、Azure では上限を超えた利用者に 403 が返ります。
- **Google の静的ファイルには回数制限がかかりません**: 静的ファイルはバックエンドバケットから配信され、バックエンドバケットには Cloud Armor の回数制限ルールを付けられないためです。Google では `/api` だけが制限されます。`enableCdn`（`src/config/frontend/google/staticsites.ts`）を ON にすると、Cloud CDN が同じファイルへの繰り返しの読み取りをエッジから返します。バケットへの負荷は下がりますが、リクエストが制限されるわけではありません。AWS と Azure では静的ファイルも制限されます。
- 同じ IP アドレスの後ろにいる利用者は、API と同じく上限を共有します。
- フロントエンドの ON/OFF には、API の ON/OFF のような deploy の順番は要りません（frontend を先に、backend を後に、という順番は不要です）。

**Azure: SKU の変更。** フロントエンドの Gateway を Basic から WAF_v2 に変えることは、azurerm プロバイダーのソースでは、その場での更新です（v4.53.0 で確認しました。`sku` ブロックに `ForceNew` がありません）。固定しているプロバイダー 5.14.0 のソースは読めなかったため、deploy の前に `cdktn diff frontend` で、Gateway が更新され、作り直されないことを確認してください。Azure が、動いている Gateway のこの変更を受け付けるかどうかは試していません。環境を作る前に決めておくのが確実です。

**Azure: WAF のログ。** WAF のログは、フロントエンドに Log Analytics のワークスペースがあるときだけテーブル `AGWFirewallLogs` に送られます（Let's Encrypt の更新ジョブがあるときに作られます）。ないときは、ログは送られません。ログを読むには、Gateway にカテゴリ `ApplicationGatewayFirewallLog` の診断設定を追加してください。

**費用**（WAF が ON のとき。2026-12-27 に確認した価格。`docs/ai/feat11_waf_design.md` §6 を参照）:

- AWS: Web ACL は月およそ 5 USD、ルールは 1 つ月およそ 1 USD、100 万リクエストで 0.6 USD。2027-02-01 からは、保護するリソース 1 つにつき時間単位の料金とリクエスト分に変わります。
- Google: ポリシーは月およそ 5 USD、ルールは 1 つ月およそ 1 USD、100 万リクエストで 0.6〜0.75 USD。
- Azure: Basic の代わりに WAF_v2 にすると、容量 1 の Gateway 1 つにつき、時間あたりおよそ 0.5 USD 増えます（Basic 0.0243 USD/h、WAF_v2 0.522 USD/h）。

## アラート

`src/config/commonsettings.ts` で `clouds.<cloud>.features.alerting` を有効にすると、クラウドごとにアラートを作ります。
通知先は `.env.<環境名>` の `ALERT_EMAILS`（カンマ区切り。公開リポジトリに入れないため。`src/config/shared/notifications.ts`）の
アドレスで、各クラウドの通知先 `ops` がこれを使います。

### 監視している内容

| アラート | AWS | Google Cloud | Azure | 通知される条件 |
|---|---|---|---|---|
| `api-errors` | `/aws/ecs/api-service` のメトリクスフィルター（`"failed" -"Replication check failed" -"Journal pruning failed"`）とアラーム | Cloud Run のサービスのログベースの指標とアラートポリシー | `backend-api-service` の `ContainerAppConsoleLogs` のログアラート | API が 5 分以内にエラーをログに出した（例：DB に接続できない、マイグレーションが足りないときの `Readiness check failed: ...`、`Idle connection to ... failed`） |
| `journal-prune-failed` | 同じロググループ（ジョブは API のタスク定義で動く） | Cloud Run のジョブのログベースの指標 | Container Apps のジョブのログのアラート | 毎日の変更履歴の削除ジョブが失敗した（`Journal pruning failed: ...`） |
| `replication-check-failed`（構築の段階 3 から） | `/aws/ecs/api-service` のログのメトリクスフィルター（`"Replication check failed"`）とアラーム | Cloud Run のジョブのログベースの指標とアラートポリシー | Container Apps のジョブのログのアラート | レプリケーションの確認ジョブが問題を見つけた（5 分ごと。`Replication check failed: ...`。下の「レプリケーションの監視」） |
| レプリケーション（標準の指標） | `aurora-transaction-logs-disk-usage`：Aurora クラスターの `TransactionLogsDiskUsage` | `cloud-sql-disk-utilization`：Cloud SQL インスタンスのディスク使用率 | PostgreSQL サーバーの `postgres-replication-lag`（`logical_replication_delay_in_bytes`）と `postgres-storage-percent`（`storage_percent`） | Aurora：保持する WAL が 1 GiB 超。Google Cloud：ディスクが 80 % 超。Azure：レプリケーションの遅れが 1 GiB 超、ストレージが 80 % 超 |
| `<ロードバランサー>-5xx` | ALB の `HTTPCode_ELB_5XX_Count` と `HTTPCode_Target_5XX_Count` | リージョンのロードバランサーの `request_count`（レスポンスコードのクラス 500） | Application Gateway の `ResponseStatus`（`HttpStatusGroup` が 5xx） | 5 分以内に 5xx が 10 回以上（ロードバランサーが返したもの〔正常な API がないなど〕、または API が返したもの） |
| `<ロードバランサー>-latency` | ALB の `TargetResponseTime` の p95 | リージョンのロードバランサーの `total_latencies` の p95 | Application Gateway の `ApplicationGatewayTotalTime` の平均（この指標には p95 がない） | 応答の時間が 5 分間 1 秒を超えた |
| `<Application Gateway>-unhealthy-hosts` | —（死活監視で代わりにする） | —（死活監視で代わりにする） | Application Gateway の `UnhealthyHostCount` | 正常でないバックエンド（API のレプリカ）が 5 分間あった |
| `<ロードバランサー>-uptime`（構築の段階 3 から） | Route 53 のヘルスチェックで `/readyz`（30 秒ごと、3 回続けて失敗で異常）、アラームは us-east-1。オリジン検証を有効にした ALB には作らない（`verifyOrigin`、下記） | 稼働時間チェックで `/readyz`（60 秒ごと、Google のチェックの各リージョンから） | Application Insights の標準テストで `/readyz`（5 分ごと、3 地点から） | AWS: ヘルスチェックが異常。Google: 2 分間、2 つ以上のリージョンで失敗。Azure: 2 地点以上で失敗。アクセスがなくても API が止まったことに気づける |
| `<サイト>-api-health`（AWS のフロントエンド。構築の段階 3 から、`ORIGIN_VERIFY_TOKEN` があるとき） | サイトの公開の名前（AWS のレコード）を通した `/api/readyz` の Route 53 のヘルスチェック、アラームは us-east-1 | — | — | 入口を通した AWS の API が応答しない。ヘッダーを要求する ALB には死活監視を作れないため、その代わりになる |
| ビルドの結果（`cicd` が有効なとき） | CodeBuild のプロジェクトの状態の変化（`SUCCEEDED`・`FAILED`・`STOPPED`）を EventBridge のルールで SNS のトピックへ（`buildNotifications`） | Cloud Build のログに一致するログ一致のアラートのポリシー：`cloud-build-succeeded`（`DONE`）、`cloud-build-failed`（`ERROR` で始まる行）。それぞれ最短 5 分に 1 通 | —（Azure DevOps がパイプラインを実行した人にメールする） | CI/CD のビルドが終わったとき |

`api-errors` は構築の段階 3 から作られます（段階 1・2 の仮のイメージは、スキャナーのリクエストに対して `failed` をログに出すため）。

AWS では、ジョブは API と同じロググループに出力します。`api-errors` のフィルターは、ジョブの失敗の行（`-"Replication check failed"`、`-"Journal pruning failed"`）を除外するため、ジョブが失敗しても鳴るのは、そのジョブのアラート（`journal-prune-failed` または `replication-check-failed`）だけで、`api-errors` は鳴りません。

### レプリケーションの監視

レプリケーションの確認ジョブ（`node dist/replication-check.js`、アプリの `src/replication-check.ts`）は、データベースのあるすべてのクラウドで、段階 3 から 5 分ごとに、API のイメージと設定で動きます。自分のノードのレプリケーションの状態（`ops.replication_health()`）を読みます：スロットが保持する WAL、サブスクリプションの状態、最後にメッセージを受け取ってからの時間。問題があると `Replication check failed: ...` を出して終了コード 1 になり、`replication-check-failed` のアラートが一致します。閾値は `src/config/backend/replicationmonitoring.ts`（`replicationMonitoringConfig.thresholds`：保持する WAL 1 GiB、メッセージが途絶えた 10 分、データベースのアラートのディスク使用率 80 %）にあり、`REPLICATION_MAX_SLOT_WAL_BYTES` と `REPLICATION_MAX_RECEIVE_DELAY_MINUTES` としてジョブに渡します。ジョブのイメージも、削除ジョブと同じく CI/CD が API と一緒に更新します（Google Cloud Build は `_REPLICATION_CHECK_JOB`、Azure Pipelines は `REPLICATION_CHECK_JOB_NAME`）。アプリのパイプラインが先にこれらに対応している必要があります（マージの順番：アプリのリポジトリ、その後 cdktn）。

ロードバランサーのアラートは、各クラウドの HTTP と HTTPS の両方のロードバランサーについて書いてあり、作られているほうにだけ
作られます。HTTP と HTTPS を切り替えても、アラートの設定を変える必要はありません。

死活監視（`uptime`）は、作られているロードバランサーのアドレス（`dns` が有効ならその FQDN、なければ DNS 名か IP。証明書は
確認しない）の `/readyz` を、インターネットから呼びます。作るのは構築の段階 3 からです。それまでは仮のイメージが
`/readyz` に応答しないためです。オートスケールは代わりになりません。負荷に合わせて台数を変えるだけで、起動してすぐ
落ちるレプリカや、アクセスがない間に止まった API は知らせません。

AWS では、オリジン検証を有効にした ALB（`src/config/shared/aws/albs.ts` の `verifyOrigin`）には死活監視を作りません。ヘルスチェックはヘッダーを送れず、ALB はヘッダーがないと 403 を返すためです。代わりに、フロントエンドの `<サイト>-api-health` のアラート（上記）が、公開の名前を通して `/api/readyz` を確認します。サイトに `publicName` が必要です。ないときは、synth が、AWS の API が入口経由で監視されていないと警告します。

通知が来たら、API のログを確認します：AWS は CloudWatch Logs の `/aws/ecs/api-service`、Google Cloud は Cloud Logging
（Cloud Run のサービス `web-service-with-lb`、またはジョブ `<PROJECT_NAME>-google-journal-prune`）、Azure は Log Analytics の
`ContainerAppConsoleLogs`。エラーの意味と対処は、アプリのリポジトリの運用手順に書いています。

### 設定

| クラウド | 設定 | 通知先 | アラーム |
|---|---|---|---|
| AWS | `src/config/backend/aws/monitoring.ts`（`awsAlertingConfig`） | `notificationTargets`（通知先ごとに SNS トピック 1 つ、アドレスごとにメールのサブスクリプション 1 つ） | `metricFilters`（`cloudwatchlogs.ts` のロググループ）、`alarms`、`uptimeCheck` |
| Google Cloud | `src/config/backend/google/monitoring.ts`（`googleAlertingConfig`） | `notificationTargets`（アドレスごとにメールの通知チャネル 1 つ） | `logMetrics`、`alertPolicies`、`uptimeCheck` |
| Azure | `src/config/backend/azure/monitoring.ts` | `azureMonitorConfig.actionGroups` | `azureAlertingConfig.logAlerts`（スケジュールされたクエリルール、v2 API）、`azureAlertingConfig.metricAlerts`、`azureAlertingConfig.uptimeCheck` |

- アラートを止める：`alarms` / `alertPolicies` / `metricAlerts` の項目に `enabled: false` を書くと、その項目を作りません（既定は作る）。`uptimeCheck.enabled: false` で、そのクラウドの死活監視を作りません。クラウドのアラートをすべて止めるには、`commonsettings.ts` の `alerting` を無効にします。
- 死活監視の設定：AWS は `requestInterval`（30 秒か 10 秒）と `failureThreshold`。Google は `period`、`timeout`、`selectedRegions`、`failedRegionsAbove`、`duration`。Azure は `frequency`（300・600・900 秒）、`timeout`、`locationCount`（候補 `geoLocations` の先頭から使う地点の数。場所のタグ、例 `apac-jp-kaw-edge`。Microsoft は 5 地点以上を推奨）、`failedLocationCount`（Microsoft は `locationCount - 2` を推奨）。Azure は、テストのために Application Insights（`azureMonitorConfig.applicationInsightsName`）を Log Analytics ワークスペースの上に作ります。

- アラームは、`notify` に通知先の `key` を書いて参照します。AWS のアラームは、`notifyOnOk: true` で回復時にも通知します。
- アラームの対象は、設定の名前で書きます（AWS: `ClusterName` / `ServiceName` などのメトリクスのディメンション、ALB の `LoadBalancer` のディメンションは `loadBalancer: <ALB の名前>`。Google Cloud: `resource.labels.service_name` などのラベルのフィルター、そのロードバランサーがあるときだけ作るには `loadBalancer: <名前>`。Azure: `target: { type: "containerApp" | "applicationGateway", name }` と、絞り込みの `dimensions`）。存在しないキーや名前があると、合成がエラーで止まります。
- Azure のログアラートは、`scopes` を指定しなければ、`azureMonitorConfig` の Log Analytics ワークスペースに対して実行されます。
- Google Cloud：アラートポリシーはログベースの指標の直後に作られます。指標がまだ見つからないというエラーで deploy が失敗したら、もう一度実行してください。

### AWS — メールのサブスクリプションを確認する

`cdktn deploy` の後、SNS が各アドレスに確認のメールを送ります。受信者がメールのリンクをクリックするまで、サブスクリプションは `PendingConfirmation` のままで、アラームは届きません。状態は SNS のコンソール（トピック → 対象のトピック → サブスクリプション）で確認します。Terraform ではサブスクリプションを確認できません。

死活監視のアラームは、us-east-1 の別のトピック（`<トピック>-us-east-1`、構築の段階 3 から）を使います。そのため、確認のメールがもう一度届きます。状態は、米国東部（バージニア北部）の SNS のコンソールで確認します。

### フロントエンドの証明書の監視

`frontend` のスタックが、フロントエンドのサイトの証明書を監視します（`src/stacks/frontend/monitoring.ts`。しきい値と通知先は `src/config/frontend/notification.ts`）。通知は `.env.<環境名>` の `FRONTEND_ALERT_EMAILS`（カンマ区切り）に届きます。設定されていなければ `ALERT_EMAILS` に届きます。

| クラウド | 監視する内容 | 発報する条件 |
|---|---|---|
| AWS | 証明書ごとの `DaysToExpiry` のアラーム（CloudFront の証明書。指標と SNS トピックは us-east-1） | 証明書の残りが 30 日以下（`aws.expiryThresholdDays`） |
| Google Cloud | 専用の各サイトのホスト名の稼働確認（`validateSsl`）と、SSL 証明書の有効期間のアラートポリシー（受信者ごとのメールの通知チャンネル） | 証明書の残りが 30 日以下（`google.expiryThresholdDays`） |
| Azure | 更新ジョブに対するスケジュールクエリのアラート（15 分、アクショングループ）。コンソールログの `[cert-renew]` の失敗の行と、`frontend-cert-env` のシステムログのエラー | 更新が失敗する |

AWS の SNS トピックは、受信者ごとに確認のメールを送ります。バックエンドの死活監視のアラームと同じです。米国東部（バージニア北部）の SNS のコンソールで確認してください（上の「AWS — メールのサブスクリプションを確認する」を参照）。

## シークレット

API と論理レプリケーション（FEAT-01）が使う DB のパスワードは、各クラウドのシークレットストアに保存します。`clouds.<cloud>.features.dbs` を有効にすると作られます。cdktn が作るのはストアとダミーの値だけで、本当の値は、作業用の VM から各クラウドの CLI で、自分のアカウントでサインインして入れます。その後、Terraform は値を変えません。

| クラウド | ストア | cdktn が作るもの | 本当の値の入れ方 | 設定 |
|---|---|---|---|---|
| AWS | Secrets Manager | 値が `CHANGE_ME` のシークレット | `aws secretsmanager put-secret-value` | `src/config/backend/aws/secret.ts` |
| Google Cloud | Secret Manager | 最初のバージョンが `CHANGE_ME` のシークレット | `gcloud secrets versions add`（新しいバージョン） | `src/config/backend/google/secret.ts` |
| Azure | Key Vault（プライベートエンドポイントのみ） | Key Vault とロールの割り当て。**シークレットは作らない** | `az keyvault secret set`（Azure の VM からのみ） | `src/config/backend/azure/secret.ts` |

シークレットの名前（既定の名前。設定ファイルを参照）:

| シークレット | AWS | Google Cloud | Azure（Key Vault `multicloud-kv-001`。ほかの環境では `-stg` / `-prod` が付く） |
|---|---|---|---|
| API のロールのパスワード（`DB_PASSWORD`） | `multicloud-aws-secret-db-api-password` | `multicloud-google-secret-db-api-password` | `db-api-password` |
| レプリケーションのロールのパスワード | `multicloud-aws-secret-db-repl-password` | `multicloud-google-secret-db-repl-password` | `db-repl-password` |

API のロールのパスワードは**全ノードで同じ**です。すべてのクラウドの `db-api-password` に同じ値を設定します。
各クラウドの API コンテナは、これを `DB_PASSWORD` とすべての `DB_<NODE>_PASSWORD` に使います
（`src/config/shared/apicontainer.ts`。アプリのリポジトリの getting-started）。レプリケーションのパスワードも全ノードで同じです。

Azure: Container App が Key Vault のシークレットを参照するのは `apiContainerConfig.azureSecretReady` が `true` の
ときだけです（構築の段階 2 以降）。参照するシークレットがないと Container App は起動できません。段階 1 で deploy し、
Azure の VM から `db-api-password` を設定してから、`npm run build-stage -- 2` にしてもう一度 deploy します。

cdktn に渡した値（`CHANGE_ME` と、`.env.<環境名>` の DB の管理者パスワード）は、Terraform の state に残ります。state は作業端末だけに置いてください。

### 前提

- 値を入れるクラウドに、作業用の VM があること。`src/config/commonsettings.ts` の `clouds.<cloud>.features.vms` を有効にして deploy します。Azure の Key Vault にはプライベートエンドポイントからしか接続できないため、Azure の値は Azure の VM（VNet の中）からしか入れられません。作業が終わったら、`vms` を無効に戻してもかまいません。
- 作業用の VM に、AWS CLI v2、Google Cloud CLI、Azure CLI が入っていること（VM の作成時に `scripts/vm-init.sh` がインストールします）。`aws --version`、`gcloud --version`、`az version` で確認します。
- 自分のアカウントに、次の権限があること。
  - AWS: シークレットに対する `secretsmanager:PutSecretValue` と `secretsmanager:GetSecretValue`。
  - Google Cloud: `roles/secretmanager.secretVersionAdder` と `roles/secretmanager.secretAccessor`（Secret Manager API を有効にしておくこと。getting-started.ja.md を参照）。
  - Azure: Key Vault に対する `Key Vault Secrets Officer`。cdktn は、cdktn を実行する ID と、`.env.<環境名>` の `AZURE_KEYVAULT_SECRETS_OFFICER_IDS`（カンマ区切り。自分の ID は `az ad signed-in-user show --query id -o tsv`）のオブジェクト ID に、このロールを割り当てます。値を入れる前に自分の ID を追加して deploy してください。ないと `az keyvault secret set` が `ForbiddenByRbac` で失敗します。割り当ての反映には数分かかることがあります。

### VM でのサインインとサインアウト

自分のアカウントでサインインします。コマンドが URL を表示するので、自分の端末のブラウザで開いてサインインし、求められたらコードを貼り付けます。認証情報は VM のホームディレクトリに保存されるため、作業が終わったらサインアウトしてください。

| クラウド | サインイン | サインアウト |
|---|---|---|
| AWS（コンソールのサインイン） | `aws login --remote --region ap-northeast-1` | `aws logout` |
| AWS（IAM Identity Center） | `aws configure sso`（初回）の後、`aws sso login --use-device-code` | `aws sso logout` |
| Google Cloud | `gcloud auth login --no-launch-browser` の後、`gcloud config set project <プロジェクト ID>` | `gcloud auth revoke --all` |
| Azure | `az login --use-device-code` の後、`az account set --subscription <サブスクリプション ID>` | `az logout` |

CLI を使う前に、サインインできているかを確認してください。次の点に注意します：

| クラウド | 確認 | 注意点 |
|---|---|---|
| AWS | `aws sts get-caller-identity` | 必ず `--remote` を付けます。付けないと、サインインの後に自分の端末のブラウザが `127.0.0.1` に戻ろうとして接続を拒否され、VM 側のコマンドは待ったままになります（Ctrl+C で止め、`--remote` を付けて再実行）。サインインしないと `NoCredentials` で失敗します |
| Google Cloud | `gcloud config list account`（`…-compute@developer.gserviceaccount.com` ではなく自分のアカウント） | サインインするまで、gcloud は VM の既定のサービスアカウントを使います。そのアクセス スコープではこれらのコマンドを実行できず、`PERMISSION_DENIED: Request had insufficient authentication scopes`（`ACCESS_TOKEN_SCOPE_INSUFFICIENT`）になります。サインインしてください（VM のスコープは広げないでください） |
| Azure | `az account show` | — |

### 値を入れる（初回と、パスワードを変えるとき）

2 つのパスワードは、どちらも**すべてのクラウドで同じ値**です：

- `db-api-password`（API のロール `app_api`）：すべての API がすべてのノードに接続するため（アプリのリポジトリの getting-started）。
- `db-repl-password`（レプリケーションのロール `app_repl`）：使うのは DB のスクリプトだけです。1つの値にすると、どれか1台の VM で、そのクラウドのシークレットストアだけからすべてのパスワードを読めます。単体で動かすクラウド（`apiContainerConfig.topology` が `independent`）では使いません。

2 つの値を一度だけ決めて控えます（パスワードマネージャーなど）：

```bash
openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 32; echo   # 2 回実行：API 用、レプリケーション用
```

その後、クラウドごとに、そのクラウドの CLI だけにサインインして（AWS と Google Cloud は Cloud Shell か VM、Azure は VM。Key Vault には Azure の VNet からしか接続できません）、アプリのリポジトリのスクリプトをクラウドの名前を付けて実行し、聞かれたら 2 つの値を貼り付けます：

```bash
git clone https://github.com/Otazoman/multipleclouds-api-app.git   # clone 済みなら git pull
cd multipleclouds-api-app
scripts/secrets-set.sh aws        # 他のクラウドでは google / azure
```

サインインを確認し、そのクラウドの 2 つのシークレットを設定し（値は自分だけが読めるファイルを通して渡すので、シェルの履歴やプロセスの一覧に出ません）、読み戻して確認して、最後に `Done` と表示します。レプリケーションの質問で Enter を押すと、そのシークレットは変えません。終わったらサインアウトします。

パスワードを変えた後は、DB が新しい値を使うようにロールの設定（次の節）をもう一度実行し、そのクラウドの API を再起動してください。

### DB のスクリプトで値を使う

DB のスクリプトはアプリのリポジトリのものです。そのリポジトリの getting-started（「データベースのセットアップ」）を
参照してください。クラウド単体なら、`scripts/node-setup.sh <cloud>` が、VM でクラウドの CLI にサインインしていれば
API のパスワードをそのクラウドのシークレットストアから読み取ります。クラスタでは、どれか1台の VM で
`scripts/cluster-setup.sh <cloud>` を実行し、そのクラウドのシークレットストアから 2 つのパスワードを読みます。データベース同士は
プライベート DNS の名前で接続します（Cloud SQL はピアリングされた DNS ドメイン経由。configuration/google.ja.md）。

### クラウドの CLI の更新

`gcloud` と `az` は `sudo apt update && sudo apt upgrade` で更新します。AWS CLI は、インストーラをもう一度実行して更新します（Google Cloud の VM は `scripts/vm-init.sh` が起動スクリプトなので、起動のたびに更新されます）。

```bash
cd "$(mktemp -d)"
curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m).zip" -o awscliv2.zip
unzip -q awscliv2.zip && sudo ./aws/install --update
```

### オリジン検証トークン（`ORIGIN_VERIFY_TOKEN`）

`ORIGIN_VERIFY_TOKEN`（任意。`.env.<環境名>` に書く）は、`X-Origin-Verify` ヘッダーの値です。フロントエンドの入口（CloudFront、Google のグローバル LB、Azure の Application Gateway）は、`/api/*` を同じクラウドの API に転送するとき、このヘッダーを付けます。API は、ヘッダーのないリクエストに 403 を返します。ただし `GET /`、`/healthz`、`/readyz` は除きます。変数が未設定のときは、cdktn は何も作らず、ロードバランサーも API もヘッダーを確認しません。

API の前に、ロードバランサーが先に確認します。

- **AWS**（`src/config/shared/aws/albs.ts` の `verifyOrigin`）：ヘッダーのないリクエストには、`/healthz` と `/readyz` を含むすべてのパスで ALB が 403 を返します。確認を通らずに API に届く経路はありません。
- **Google Cloud**（`src/config/shared/google/cloudloadbalancing.ts` の `verifyOrigin`）：リージョンのロードバランサーの URL マップが、ヘッダーのないリクエストに 403 を返します。ただし `src/config/shared/apicontainer.ts` の `exemptPaths` のパス（`/`、`/healthz`、`/readyz`、`/api`、`/api/`、`/api/healthz`、`/api/readyz`）は除きます。API がヘッダーなしで応答するパスと同じです。そのため `/readyz` の稼働時間チェックにヘッダーは要りません。ロードバランサーはメソッドを見ませんが、API が確認します。
- **Azure**（`src/config/shared/azure/applicationgateways.ts` の `verifyOrigin`、SKU は `WAF_v2`）：API の Application Gateway の WAF が、ヘッダーのないリクエスト、または別の値のリクエストに 403 を返します。除くパスは Google と同じ `exemptPaths` なので、`/readyz` の可用性テストにヘッダーは要りません。ヘッダーのない HTTP のリクエストは、HTTPS へのリダイレクトではなく 403 になります（最初の deploy で確認する）。WAF は Prevention モードです。[Azure の API の WAF](#azure-の-api-の-waf) を参照してください。SKU が `Standard_v2` のときは、Gateway は何も確認せず、API だけが確認します。

値は 32 文字以上 128 文字以下の英字と数字だけにします（ALB はヘッダーの値を大文字小文字を区別せず比べ、`*` と `?` をワイルドカードとして扱うため）。これ以外の値は、環境に関係なく synth がエラーで止まります。エラーには値を表示しません。

値は一度だけ作り、`.env.<環境名>` に保存します（Git には入れない）:

```bash
openssl rand -hex 32
```

変数を設定し、そのクラウドの `features.dbs` が有効なとき、cdktn は値を保存するシークレットを作ります。DB のパスワードと違い、cdktn が本当の値を入れ、最新に保ちます。作業用の VM から値を入れる必要はありません。

| クラウド | 値の保存先 |
|---|---|
| AWS | Secrets Manager のシークレット `<PROJECT_NAME>-aws-secret-origin-verify-token` と、ALB のリスナールールの条件（ルールを閲覧できる人は値を読める） |
| Google Cloud | Secret Manager のシークレット `<PROJECT_NAME>-google-secret-origin-verify-token` と、リージョンのロードバランサーの URL マップの条件（LB を閲覧できる人は値を読める） |
| Azure | API の Container App のシークレット `origin-verify-token` と、API の Gateway の WAF ポリシーのカスタムルールの条件（WAF ポリシーを閲覧できる人は値を読める）。Key Vault はプライベートエンドポイントからしか接続できないため、Key Vault には保存しない |

API のコンテナは、値を環境変数 `ORIGIN_VERIFY_TOKEN` で受け取ります。Google Cloud と Azure の定期実行のジョブは受け取りません（AWS のジョブは API のタスク定義で動くので、値を持ちます）。DB の管理者のパスワードと同じく、値は Terraform の state に残ります。

値を変えるとき（ローテーション）:

1. `.env.<環境名>` の `ORIGIN_VERIFY_TOKEN` を変えます。
2. backend スタックを deploy します。その後、フロントエンドのスタックを deploy します。入口がヘッダーを送るためです。AWS、Google Cloud、Azure（WAF_v2）では、ロードバランサーは backend スタックの deploy で新しい値を使います。
3. API が新しい値を読むようにします:
   - AWS: CI/CD のパイプラインを実行します。パイプラインは、cdktn が更新した最新のリビジョンからタスク定義を登録します。
   - Google Cloud: deploy で、新しい値を持つ Cloud Run のリビジョンが作られます。
   - Azure: Container App のシークレットだけを変えても、新しいリビジョンは作られません。有効なリビジョンを再起動するか、パイプラインを実行します:

     ```bash
     az containerapp revision restart --name <app> --resource-group <rg> --revision <有効なリビジョン>
     ```

変更の間、入口を通るリクエストが短い時間 403 になることがあります。AWS、Google Cloud、Azure（WAF_v2）では、backend の deploy（この時点でロードバランサーが新しい値に切り替わる）から、フロントエンドの deploy が反映され、API が新しい値で動く（手順 3）までです。Azure で `Standard_v2` のときは、入口と API の値が食い違っている間だけです。これは許容しています。3 つの手順を続けて行うと、この時間が短くなります。

API を直接呼ぶ運用担当者は、`.env.<環境名>` の値を使ってヘッダーを付けます。AWS では、ヘルスチェックのパスにもヘッダーが要ります。Google Cloud と Azure（WAF_v2）では、上の例外のパスだけ不要です:

```bash
curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" https://api.<クラウドのドメイン>/graphql ...
curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" https://api.<AWS のドメイン>/readyz
```

### セッションの秘密鍵と許可するオリジン（`SESSION_SECRET`・`ALLOWED_ORIGIN`）

`SESSION_SECRET`（`.env.<環境名>` に書く）は、書籍管理アプリのログインのセッションに署名する鍵です。`features.dbs` が有効なクラウドでは、これがないと API は起動しません。32 バイト以上で、すべてのクラウドで同じ値にします。最初に一度だけ作ります:

```bash
openssl rand -hex 32
```

`ALLOWED_ORIGIN`（`.env.<環境名>` に書く）は、フロントエンドのサイトのオリジンです。スキームとホストだけを書きます（例: `https://feweb.example.com`。パスと末尾のスラッシュは付けません）。API は、POST リクエストの `Origin` ヘッダーがこのオリジンのものだけを受け付けます。未設定のときは、既定値の `https://<サイトの公開名>` を使います。公開名もないときは、API はオリジンを確認せず、警告をログに出します。公開名は一か所で定義しています: `src/config/shared/frontendname.ts`。名前を変えるときは、このファイルだけを変えます。サイトの公開名と許可するオリジンは、そのあとに従います。`.env.<環境名>` の `ALLOWED_ORIGIN` は、このオリジンを上書きします。

synth は値を確認します。`SESSION_SECRET` が 32 バイト未満の場合は、どの環境でもエラーです。値がないときは、dev では警告、stg と prod ではエラーです。公開名が `ALLOWED_ORIGIN` と一致しない構築済みのサイトがあると、フロントエンドの synth は止まります。

| 変数 | API への渡し方 | クラウド |
|---|---|---|
| `SESSION_SECRET` | クラウドのシークレット（AWS Secrets Manager `<PROJECT_NAME>-aws-secret-session-secret`、Google Secret Manager `<PROJECT_NAME>-google-secret-session-secret`、Azure の Container App のシークレット `session-secret`） | API のサービス。定期実行のジョブは受け取りません（AWS のジョブは API のタスク定義で動くので、値を持ちます） |
| `ALLOWED_ORIGIN` | 環境変数（平文） | API のサービス（ジョブは受け取りません。ただし AWS は除く） |

`ORIGIN_VERIFY_TOKEN` と同じく、値は Terraform の state に残ります。

`SESSION_SECRET` を変えると、全員がサインアウトされます。古い値で作られたセッションは使えなくなります。ログインがすべて 403 になるときは、`ALLOWED_ORIGIN` を、ブラウザに表示されるフロントエンドのサイトのアドレスと照らし合わせてください。

順序: `.env.<環境名>` に `SESSION_SECRET`（と `ALLOWED_ORIGIN`）を設定し、それを使う書籍管理アプリの API イメージを deploy する前に、backend スタックを deploy します。

## 既知の問題

### Google Cloud — Cloud Run: サブネットを削除できない（1〜2 時間待ってから、もう一度 destroy）

```
Error 400: The subnetwork resource '.../subnetworks/<vpc>-app-subnet' is already being used by
'.../addresses/serverless-ipv4-...', resourceInUseByAnotherResource
```

Cloud Run のダイレクト VPC 下り（Direct VPC egress）は、Terraform が管理しない内部 IP アドレス（`serverless-ipv4-*`）を予約します。Google Cloud がこれを解放するのは、**Cloud Run のサービスを削除してから 1〜2 時間後**です。それまでは、サブネット（と VPC）を削除できません。

最初の destroy から 1〜2 時間後に、`cdktn destroy` をもう一度実行してください。残ったサブネットと VPC が削除されます。
参考: [Direct VPC egress with a VPC network](https://cloud.google.com/run/docs/configuring/vpc-direct-vpc)

### Google Cloud — リージョンのロードバランサー: プロキシ専用サブネットが使用中

```
Error 400: The subnetwork resource '.../subnetworks/<vpc>-proxy-subnet' is already being used by
'.../forwardingRules/<lb>-http-fw', resourceInUseByAnotherResource
```

転送ルールは、プロキシ専用サブネットより先に削除する必要があります。アプリケーションはこの順序を明示し、サブネットを削除する前に 240 秒待ちます。それでもエラーが出る場合は、`cdktn destroy` をもう一度実行してください。

### Google Cloud — Cloud SQL: プライベート サービス アクセスの接続を削除できない

Cloud SQL を削除した後に、プライベート サービス アクセス（サービス ネットワーキング）の接続の削除が `Producer services (e.g. CloudSQL, Cloud Memstore, etc.) are still using this connection` で失敗することがあります（[terraform-provider-google#16275](https://github.com/hashicorp/terraform-provider-google/issues/16275)）。

接続は `deletion_policy = "REMOVE_PEERING"`（`src/config/backend/google/psa.ts` の `deletionPolicy`、google プロバイダー 8）で作ります。API が削除を断ると、destroy が代わりに VPC ピアリングを削除し、ネットワークを削除できるようにします。それでも止まった場合は、手で削除して（Cloud Shell。VPC の名前は `src/config/backend/google/vpc/vpc.ts`）、`cdktn destroy` をもう一度実行します：

```bash
VPC=multicloud-gcp-vpc
gcloud services vpc-peerings delete --network=$VPC --service=servicenetworking.googleapis.com
# 断られた場合や、ピアリングが残った場合:
gcloud compute networks peerings list --network=$VPC
gcloud compute networks peerings delete servicenetworking-googleapis-com --network=$VPC
```

その後、もう無い接続の削除で destroy が失敗した場合は、state から外します（`cdktf.out/stacks/backend` で `google_service_networking_connection` を `terraform state rm`）。手で削除するのは接続とピアリングだけにし、残りは destroy に任せます。

### Azure — Application Insights: アクション グループ「Application Insights Smart Detection」が残る

死活監視（構築の段階 3）で Application Insights を作ると、Azure が Failure Anomalies のアラートのルールと、アクション グループ `Application Insights Smart Detection`（場所はグローバル）を作ります。cdktn の管理外なので、destroy の後もアクション グループがリソースグループに残ります（ルールとアクション グループは Microsoft のドキュメントに記載。azurerm のプロバイダーではアクション グループの作成を止められない: terraform-provider-azurerm#16124、#18026）。害はなく、destroy も止まらず（リソースグループは cdktn の管理外）、次の構築で使い回されます。削除する場合:

```bash
az monitor action-group delete -g rg_multicloud -n "Application Insights Smart Detection"
az resource list -g rg_multicloud -o table   # 種類で絞らずに残りを確認する
```

### Azure — Container Apps: 最初の destroy が失敗する

Container Apps の destroy は、1 回目に失敗することがあります。`cdktn destroy` をもう一度実行してください。

### Azure — PostgreSQL: サーバーのパラメータを戻せない

サーバーのパラメータ（`wal_level` など）の destroy はサーバーの値を既定に戻す操作で、`InternalServerError`（"An
unexpected error occured while processing the request"）で失敗することがあります。`wal_level` を戻すには再起動が
必要で、データベースに論理レプリケーションのスロットがあると（クラスタ）成功しないためと考えられます。`npm run before-destroy`
が先にパラメータを state から外します（サーバーと一緒に削除されます）。それでもエラーになった場合は、`npm run before-destroy`
と `cdktn destroy` をもう一度実行します。

### AWS — ECR: リポジトリが空でない

```
Error: ECR Repository (<name>) not empty, consider using force_delete: ... RepositoryNotEmptyException
```

CI/CD は ECR のリポジトリにイメージを push します。イメージが入っているリポジトリは削除できません。`ecr.forceDelete`（`src/config/backend/aws/cicd.ts`、既定は `true`）を指定すると、リポジトリをイメージごと削除します。この設定は `cdktn deploy` の後に有効になります。この設定より前に deploy したリポジトリ（または `false` のもの）は、手で削除してから、もう一度 destroy してください。

```bash
aws ecr delete-repository --repository-name <name> --force --region ap-northeast-1
cdktn destroy frontend backend base
```

### AWS — Aurora / RDS: CloudWatch のロググループが残る

Aurora / RDS は、削除の途中で CloudWatch のロググループを作り直します。そのため、`destroy` の後に次のロググループが残ることがあります。手動で削除してください。

```
RDSOSMetrics
/aws/rds/cluster/<クラスター名>/audit
/aws/rds/cluster/<クラスター名>/error
/aws/rds/cluster/<クラスター名>/slowquery
/aws/rds/instance/<インスタンス名>/audit
/aws/rds/instance/<インスタンス名>/postgresql
```
