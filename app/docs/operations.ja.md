# 運用

[English](operations.md)

下の表で作業を探し、その節の手順に従ってください。

## 作業を探す

| やりたいこと | 節 |
|---|---|
| 作業用のシェルを開く | [はじめに：作業用のシェルを開く](#はじめに作業用のシェルを開く) |
| Azure のサブスクリプションを準備する（一度だけ） | [準備する](getting-started/azure.ja.md#準備する) |
| 環境を構築する | [環境を構築する](#環境を構築する) |
| プライベート DNS の無いクラスタを構築する | [プライベート DNS の無いクラスタ](#プライベート-dns-の無いクラスタ) |
| フロントエンドの CI/CD を有効にする | [フロントエンドの CI/CD（任意）](#フロントエンドの-cicd任意) |
| 変更を反映する | [変更を反映する](#変更を反映する) |
| 環境を削除する | [環境を削除する](#環境を削除する) |
| 削除したあとで、もう一度構築する | [削除したあとで、もう一度構築する](#削除したあとでもう一度構築する) |
| DB のパスワードを入れる・変える | [DB のパスワードを入れる・変える](#db-のパスワードを入れる変える) |
| クラウドの CLI を更新する | [クラウドの CLI を更新する](#クラウドの-cli-を更新する) |
| `ORIGIN_VERIFY_TOKEN` を入れる・変える | [ORIGIN_VERIFY_TOKEN を入れる・変える](#origin_verify_token-を入れる変える) |
| `SESSION_SECRET` や `ALLOWED_ORIGIN` を入れる・変える | [SESSION_SECRET と ALLOWED_ORIGIN を入れる・変える](#session_secret-と-allowed_origin-を入れる変える) |
| WAF と回数制限を切り替える | [WAF と回数制限を切り替える](#waf-と回数制限を切り替える) |
| 正しい操作が WAF で止められた | [正しい操作が WAF で止められたとき](#正しい操作が-waf-で止められたとき) |
| アラートが届いた | [アラートが届いたとき](#アラートが届いたとき) |
| プライマリが止まったので切り替える | [プライマリが止まったとき（強制切り替え）](#プライマリが止まったとき強制切り替え) |
| 証明書を確認する・更新する | [証明書を確認する・更新する](#証明書を確認する更新する) |
| メッセージからエラーを探す | [エラー一覧](#エラー一覧) |
| 既知の制限を確認する | [残っている課題と制限](#残っている課題と制限) |
| ログ、オートスケーリング、ログのアーカイブの設定値を見る | [configuration/common.ja.md](configuration/common.ja.md#ログ) |

## はじめに：作業用のシェルを開く

**使うとき**: `cdktn` のコマンドを実行する前と、`.env.<環境名>` の値を変えた後です。例は `dev` を使います。

### 基本のコマンド

1. （ホスト、リポジトリのルート）コンテナが動いていなければ起動します:
   ```bash
   DEPLOY_ENV=dev docker compose -p cdktn-dev up -d
   ```
   成功の確認: `docker compose -p cdktn-dev ps` で `cdktn-webinfra` が動いていると表示されます。
2. （ホスト、リポジトリのルート）`.env.dev` の 2 つの値をホストのシェルに読み込みます。値は表示されません:
   ```bash
   export ORIGIN_VERIFY_TOKEN="$(grep '^ORIGIN_VERIFY_TOKEN=' .env.dev | cut -d= -f2- | tr -d "\"'")"
   export SESSION_SECRET="$(grep '^SESSION_SECRET=' .env.dev | cut -d= -f2- | tr -d "\"'")"
   ```
3. （ホスト）2 つの値を渡して、コンテナのシェルを開きます:
   ```bash
   docker exec -it -e ORIGIN_VERIFY_TOKEN -e SESSION_SECRET cdktn-dev-cdktn-webinfra-1 bash
   ```
4. （cdktn コンテナ）環境と値の長さを確認します。値は表示されません:
   ```bash
   cd /app
   echo "$DEPLOY_ENV ${#ORIGIN_VERIFY_TOKEN} ${#SESSION_SECRET}"
   ```
   成功の確認: `dev 64 64` と表示されます。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| 手順 4 で長さが `0` と表示される | 値を渡さずにシェルを開いた | ホストで手順 2 と 3 をやり直す |
| `cdktn diff` で、ヘッダーの確認とセッションの鍵が削除される計画になる | シェルに値がない | デプロイしない。手順 2 と 3 をやり直す |
| 合成が止まる。`DEPLOY_ENV` が未設定か、不明な値 | 誤った環境名でコンテナを起動した | 正しい `DEPLOY_ENV` で起動する（手順 1）。環境名: [configuration/common.ja.md](configuration/common.ja.md#環境) |

### 補足

- コンテナが `.env.<環境名>` を読むのは起動したときだけです。変えた後は手順 2 から 4 をやり直します。コンテナを作り直す必要はありません。
- `cdktn` のコマンドは、すべてこのシェルで実行してください。同時に操作する環境は 1 つだけです。コンテナは `app/` と `cdktf.out/` を共有しています。
- 認証情報と `.env` ファイル: [getting-started.ja.md](getting-started.ja.md#環境ファイルを作りコンテナを起動する)

| スタック | 内容 | state ファイル（`state/<環境名>/`） |
|---|---|---|
| `base` | 公開ゾーンと、親ゾーンへの NS レコード | `base.tfstate` |
| `backend` | ネットワーク、データベース、基盤、ロードバランサー、DNS レコード、プライベート DNS | `backend.tfstate` |
| `frontend` | フロントエンドのサイト、公開の名前、証明書とその監視 | `frontend.tfstate` |

`backend` と `frontend` はゾーンを名前で探すため、`base` を先に deploy し、最後に destroy します。`build-stage.json` と `parent-dns.json` も同じフォルダーにあります。state ファイルには秘密の値が平文で入っています。作業用のマシンに置いてください。

## 環境を構築する

**使うとき**: 環境を初めて構築するとき、または destroy の後に構築するときです。destroy の後は、先に [削除したあとで、もう一度構築する](#削除したあとでもう一度構築する) を読んでください。

### 基本のコマンド

1. **一度だけ準備する**: クラウドの権限、API、`.env.dev` は [getting-started.ja.md](getting-started.ja.md) に従います。公開ゾーンの委任は [getting-started/dns.ja.md](getting-started/dns.ja.md) に従います。Azure は [getting-started/azure.ja.md](getting-started/azure.ja.md) に従います。
2. （cdktn コンテナ）構築の段階を確認します。`1` である必要があります。違えば `npm run build-stage -- 1` を実行します:
   ```bash
   npm run build-stage
   ```
3. （cdktn コンテナ）`base` を先に deploy します。ほかのスタックは、`base` がないと plan できません:
   ```bash
   cdktn diff base
   cdktn deploy base
   ```
4. （cdktn コンテナ）3 つのスタックを plan して deploy します:
   ```bash
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
   成功の確認: deploy がエラーなしで終わり、出力（`cluster-setup-hosts` を含む）が表示されます。
5. **DB のパスワードを入れる**。すべてのクラウドで行います。[DB のパスワードを入れる・変える](#db-のパスワードを入れる変える) を参照してください。成功の確認: 各クラウドで `Done` と表示されます。
6. （cdktn コンテナ）構築の段階を 2 にしてから、plan して deploy します。プライベート DNS がない場合は [プライベート DNS の無いクラスタ](#プライベート-dns-の無いクラスタ) を参照してください:
   ```bash
   npm run build-stage -- 2
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
7. （クラウドにサインインした VM）データベースのセットアップと最初の利用者の作成。アプリのリポジトリの getting-started の「Set up a cluster」と「First user」を参照してください:
   - クラスタ: 1 台の VM で `scripts/cluster-setup.sh <クラウド>` を実行します。
   - クラウド単体: そのクラウドの VM で `scripts/node-setup.sh <クラウド>` を実行します。

   利用者がいなければ、スクリプトが最初の利用者を尋ねます（Node.js 24 が必要です）。
8. （3 つの CLI にサインインした VM）API とフロントエンドを deploy します。アプリのリポジトリの getting-started の「Deploy the API」を参照してください:
   ```bash
   scripts/run-pipelines.sh
   ```
   成功の確認: `dev` でパイプラインが動き、結果の表が 1 つ表示されます。失敗したら [パイプラインを手で起動する](#パイプラインを手で起動する) を参照してください。
9. （cdktn コンテナ）手順 8 が成功した後だけ、構築の段階を 3 にしてから、plan して deploy します:
   ```bash
   npm run build-stage -- 3
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
   成功の確認: 出力 `api-health-urls` に、各ロードバランサーのヘルスチェック用の URL が表示されます（`cdktn output` でも表示できます）。AWS では、ヘッダーなしの URL は 403 を返します。`curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" <URL>` で確認します。

構築の後の API のリリースでは `cdktn deploy` は不要です。構築の段階は 3 のままです。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `cdktn diff backend` や `diff frontend` で、ゾーンが見つからない | `base` がまだ deploy されていない | 手順 3 を行う |
| Azure の Container App が起動しない | Key Vault のシークレットがある前に、構築の段階 2 にした | `db-api-password` を入れ（手順 5）、手順 6 を行う |
| 段階 3 の後、`/readyz` のヘルスチェックが失敗する | API がまだ deploy されていない。仮のイメージは `/` にしか応答しない | 段階を 2 に戻し、手順 8 を終えてから、手順 9 を行う |
| 初回の deploy で CodeBuild が `OAuthProviderException` を出す（AWS） | 一時的なエラー | `cdktn deploy base backend frontend` をもう一度実行する |
| 初回の deploy の後、Google のサイトの HTTPS が失敗する | 証明書がまだ有効になっていない | 待つ。証明書の補足は [configuration/frontend.ja.md](configuration/frontend.ja.md) |

### 補足

- deploy が 3 回必要なのは、2 つの設定が cdktn の外の作業の後でないと有効にできないからです。構築の段階は `state/<環境名>/build-stage.json` に記録されます。ファイルがなければ段階 1 です。`npm run before-destroy` は段階を 1 に戻します。

| 段階 | 設定する手順 | 有効になるもの | 先に有効にできない理由 |
|---|---|---|---|
| 1 | 手順 2 | なし。`azureSecretReady`、`readinessProbe`、ジョブは無効のまま | — |
| 2 | 手順 6 | `azureSecretReady`。Azure の Container App が Key Vault のシークレットを読む | シークレットは、1 回目の deploy で Key Vault ができた後にしか入れられない |
| 3 | 手順 9 | `readinessProbe`（`/readyz`）、変更履歴の削除ジョブ、レプリケーションの確認ジョブ、`api-errors`、死活監視 | 仮のイメージは `/` にしか応答しない。厳密に段階 3 が必要なのは `readinessProbe` だけ |

- ALB の DNS 名と Cloud SQL の IP は、構築のたびに変わります。現在の値は `cdktn output`（`api-health-urls`）で読み、控えておかないでください。
- フロントエンドは構築の段階を使いません。どの段階でも同じ手順で deploy します。
- 古い構成で作った環境は移行しません。前の版で destroy してから、この構成で構築してください。

## プライベート DNS の無いクラスタ

**使うとき**: 費用を抑えるため、`hostZones` を無効にしてクラスタを構築するときです。[環境を構築する](#環境を構築する) の手順 6 のデータベースのアドレスの部分の代わりに行います。

### 基本のコマンド

1. （Azure にサインインした端末。Cloud Shell など）初回の deploy の後、Azure のデータベースのプライベート IP を読みます:
   ```bash
   az network private-dns record-set a list -g rg_multicloud \
     --zone-name privatelink.postgres.database.azure.com \
     --query '[].aRecords[0].ipv4Address' -o tsv
   ```
2. （cdktn コンテナ）段階 2 で IP を記録してから、plan して deploy します:
   ```bash
   npm run build-stage -- 2 --azure-db-ip <IP>
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
3. （cdktn コンテナ）データベースのアドレスを読みます（出力 `cluster-setup-hosts`）:
   ```bash
   cdktn output
   ```
4. （VM）[環境を構築する](#環境を構築する) の手順 7 で、その 1 行をコマンドの前に付けます:
   ```bash
   NODE_AWS_HOST=... NODE_GOOGLE_HOST=... NODE_AZURE_HOST=... scripts/cluster-setup.sh aws
   ```

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| API が接続エラーをログに出し、Azure からのレプリケーションが止まる | Azure のデータベースの IP が変わった（HA のフェイルオーバーなど）。自動では検知しない | 新しい IP を記録する（`npm run build-stage -- <段階> --azure-db-ip <IP>`）。`cdktn deploy base backend frontend` を実行し、手順 3 の新しい 1 行を付けて `scripts/cluster-setup.sh` をもう一度実行する |

### 補足

- プライベート DNS がない場合: AWS は Aurora のクラスタのエンドポイント、Google Cloud は Cloud SQL のプライベート IP、Azure はここで記録した IP を使います（cdktn は Azure の IP を調べられません）。IP は合成のたびに読まれます。`npm run before-destroy` は記録を消します。
- dev では、Azure のデータベースは通常 `10.2.32.4` です。HA のフェイルオーバーの後は `10.2.32.5` になります。

## フロントエンドの CI/CD（任意）

**使うとき**: 環境のブランチ（`Otazoman/multipleclouds-frontend-app` のもの）に push するたびに、各クラウドがサイトをビルドしてアップロードするようにしたいときです。既定では無効です（`src/config/commonsettings.ts` の `frontendCicd`）。

### 基本のコマンド

1. バックエンドが使う接続が、フロントエンドのリポジトリもカバーしていることを確認します（AWS の CodeConnections `multicloud-github`、Google Cloud Build の `multicloud-github`、Azure DevOps の GitHub サービス接続）。新しい接続は不要です。
2. サイトをビルドするクラウドごとに、`src/config/commonsettings.ts` で `frontendCicd: true` にします。
3. （cdktn コンテナ）フロントエンドを plan して deploy します:
   ```bash
   CDKTN_STACKS=base,frontend cdktn diff frontend
   CDKTN_STACKS=base,frontend cdktn deploy base frontend
   ```
4. 各パイプラインを一度手で実行します。それまでサイトは空です。[パイプラインを手で起動する](#パイプラインを手で起動する) を参照してください。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| Azure のサイトが Application Gateway から 502 を返す | 初回のビルドまで、コンテンツがアップロードされていない | フロントエンドのパイプラインを実行する（手順 4） |

### 補足

- 詳しくは [configuration/frontend.ja.md](configuration/frontend.ja.md) の「サイトの CI/CD」を参照してください。

## 変更を反映する

**使うとき**: 既存の環境で、`src/config/` のファイルを変えたときです。

### 基本のコマンド

1. （cdktn コンテナ、[はじめに](#はじめに作業用のシェルを開く) のシェル）変えたスタックごとに plan します。コマンド 1 回で指定するスタックは 1 つです:
   ```bash
   cdktn diff backend
   cdktn diff frontend
   ```
2. （cdktn コンテナ）変えたスタックを deploy します。`base` は必ず含めます。変えていないスタックは外します:
   ```bash
   cdktn deploy base backend frontend
   ```
3. フロントエンドだけの場合（`base` だけが必要です）。`CDKTN_STACKS` をコマンドの行に指定します:
   ```bash
   CDKTN_STACKS=base,frontend cdktn diff frontend
   CDKTN_STACKS=base,frontend cdktn deploy base frontend
   ```

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `dependant stacks are not included` と表示されて止まる | 1 つのスタックを、依存するスタックなしで実行した | `--ignore-missing-stack-dependencies` を付ける。例: `cdktn deploy backend --ignore-missing-stack-dependencies` |
| Azure のフロントエンドの plan に in-place の変更が 3 つ出る: `azuredevops_build_definition`（`path_filter`）、`azurerm_container_app_environment`（`workload_profile`）、`azurerm_container_app_job`（`workload_profile_name`） | 既知の表示で、必ず出る。害はない | この 3 つは無視する。ほかの変更は確認する |

### 補足

- `cdktn diff` は 1 回のコマンドに 1 つのスタックだけを指定します。deploy には、いつも `base` を含めます。
- `CDKTN_STACKS` はコマンドの行だけに指定し、`.env.<環境名>` には書きません。
- ログの切り替え、オートスケーリング、ログのアーカイブの設定値は [configuration/common.ja.md](configuration/common.ja.md#ログ) にあります。WAF は [WAF と回数制限を切り替える](#waf-と回数制限を切り替える) を参照してください。

## 環境を削除する

**使うとき**: 環境が不要になったときです。

### 基本のコマンド

1. （cdktn コンテナ、[はじめに](#はじめに作業用のシェルを開く) のシェル）親ゾーンと一緒に削除されるものを state から外します。段階も 1 に戻ります。クラウドは変更されません:
   ```bash
   npm run before-destroy
   ```
   成功の確認: `npm run build-stage` が `1` を表示します。
2. 該当する場合だけ行います。dev 以外の Google の静的サイトは、Cloud Storage のバケットを空にします（`forceDestroy` が `false` のため、中身があるバケットは削除されません）。Azure の静的サイトは、残す内容を別に控えます（ストレージアカウントは中身ごと削除されます）。
3. （cdktn コンテナ）destroy します。フロントエンドとバックエンドを先に、次に `base`:
   ```bash
   cdktn destroy frontend backend base
   ```
   成功の確認: エラーなしで終わります。止まったら、下の表を見てください。
4. 残っているものがないことを確認します（Azure）:
   ```bash
   az resource list -g rg_multicloud -o table
   ```
   リソースグループは cdktn の管理外です。

### 待ちが必要なクラウドがあるとき

一部のリソースは解放に 1〜2 時間かかります（Google Cloud のサブネット）。Terraform は最初のエラーで止まります。先に、ほかのクラウドを削除します:

1. （cdktn コンテナ）Azure のリソースを削除します。plan に削除されるものが表示されるので、確認して `yes` と答えます。AWS の場合は `azurerm_|azuredevops_` の代わりに `aws_` を使います:
   ```bash
   cd /app/cdktf.out/stacks/backend
   terraform destroy $(terraform state list | grep -E '^(azurerm_|azuredevops_)' | sed 's/^/-target=/')
   ```
2. 待った後に、`cd /app` してから `cdktn destroy frontend backend base` をもう一度実行します。

Azure との VPN の接続など、それらに依存するリソースも一緒に削除されます。Terraform は一部だけの destroy だという警告を出します。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| Google: `serverless-ipv4-...`（`resourceInUseByAnotherResource`）でサブネットが削除できない | Cloud Run のアドレスは、サービスを削除してから 1〜2 時間後に解放される | 待ってから、destroy をもう一度実行する |
| Google: `proxy-subnet ... forwardingRules` | 転送ルールが先に削除される必要がある。アプリは 240 秒待つ | destroy をもう一度実行する |
| Google: `Producer services ... still using this connection` | Private Service Access の接続 | 下の接続の手順 |
| Google: バケットが空でないため削除できない | dev 以外は `forceDestroy` が `false` | バケットを空にして、destroy をもう一度実行する |
| Azure: PostgreSQL のサーバーのパラメータを destroy すると `InternalServerError` | `before-destroy` を実行していない | `npm run before-destroy` を実行し、destroy をもう一度実行する |
| Azure: Container Apps の destroy が 1 回目に失敗する | リソースは非同期に解放されるため | destroy をもう一度実行する |
| Azure: アクショングループ `Application Insights Smart Detection` が残る | Azure が作るもので、cdktn は管理していない。害はなく、次の構築で再利用される | 下の手順で削除する、または残す |
| AWS: `RepositoryNotEmptyException`（ECR） | リポジトリにイメージがある。`ecr.forceDelete` は deploy の後に有効になる | 下の手順でリポジトリを削除してから、destroy をもう一度実行する |
| AWS: `RDSOSMetrics`、`/aws/rds/cluster/...`、`/aws/rds/instance/...` のロググループが残る | Aurora と RDS が、削除の途中で作り直す | CloudWatch のコンソールで削除する |

Google Private Service Access の接続の手順（VPC の名前は `src/config/backend/google/vpc/vpc.ts` にあります）:

```bash
VPC=multicloud-gcp-vpc
gcloud services vpc-peerings delete --network=$VPC --service=servicenetworking.googleapis.com
# If it is refused, or the peering remains:
gcloud compute networks peerings list --network=$VPC
gcloud compute networks peerings delete servicenetworking-googleapis-com --network=$VPC
cdktn destroy frontend backend base
```

それでも、もう無い接続で destroy が止まる場合は、state から外します（`cdktf.out/stacks/backend` の `google_service_networking_connection` に `terraform state rm`）。手で削除するのは接続とピアリングだけです。

削除できない AWS のリポジトリの手順:

```bash
aws ecr delete-repository --repository-name <name> --force --region ap-northeast-1
cdktn destroy frontend backend base
```

アクショングループの手順（Azure）:

```bash
az monitor action-group delete -g rg_multicloud -n "Application Insights Smart Detection"
az resource list -g rg_multicloud -o table   # look for leftovers without filtering by type
```

### 補足

- 管理されたサービスの中には、リソースを遅れて解放するものがあります。順序が正しくても destroy が失敗することがあります。もう一度実行してください。
- ログのアーカイブで `deleteOnDestroy: false` の場合、アーカイブを state から外すまで destroy は失敗します（[configuration/common.ja.md](configuration/common.ja.md#ログのアーカイブ)）。

## 削除したあとで、もう一度構築する

**使うとき**: destroy の後に、同じ環境をもう一度構築するときです。

### 基本のコマンド

1. （cdktn コンテナ）`npm run build-stage` で、構築の段階が 1 であることを確認します。違えば `npm run build-stage -- 1` を実行します。
2. まだ再利用できない名前を変えます:
   - Google Cloud SQL: `src/config/backend/google/cloudsql/cloudsql.ts` の `name`。日付と時刻の新しい接尾辞にします（例: `cloudsql-postgres-instance-2026-1018-1500`）。
   - Google のログバケット（`googleUseLogBuckets` が `true` のときだけ。dev は `false`）: `src/config/backend/google/cloudlogging.ts` の `bucketId`。
   - Azure の Key Vault: deploy が既にあるというエラーで失敗したときだけ、パージします: `az keyvault purge --name <Key Vault の名前>`
3. [環境を構築する](#環境を構築する) の手順 2 から行います。削除したリソースに入っていた値は消えているため、シークレットを入れ直し（手順 5）、データベースをセットアップし（手順 7）、API を deploy します（手順 8）。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| Google: Cloud SQL のインスタンス名が使えない | 削除したインスタンス名は約 1 週間使えない | 新しい名前にする（手順 2） |
| Google: ログバケットの ID が `DELETE_REQUESTED` | 削除したバケットの ID は 7 日間使えない | 別の `bucketId` にするか、7 日以内にバケットを復元する（[configuration/common.ja.md](configuration/common.ja.md#ログ)） |
| Azure: Key Vault が既にあるため deploy が失敗する | 論理削除された Key Vault が、destroy でパージされなかった | パージする（手順 2） |

## DB のパスワードを入れる・変える

**使うとき**: DB のパスワードを初めて入れるとき、または変えるときです。2 つのシークレット（API のロール用の `db-api-password` と、レプリケーション用の `db-repl-password`）は、すべてのクラウドで同じ値を使います。Azure では、Key Vault が VNet の中からしか接続できないため、Azure の VM からだけ入れます。

- 初めて入れるときは、アプリのリポジトリの getting-started「パスワードを入れる」を参照してください（[リンク](https://github.com/Otazoman/multipleclouds-api-app/blob/dev/docs/getting-started.ja.md#パスワードを入れる)）。
- 変えるときは、再起動を含めて、アプリのリポジトリの運用「DB のパスワードを変える」を参照してください（[リンク](https://github.com/Otazoman/multipleclouds-api-app/blob/dev/docs/operations.ja.md#db-のパスワードを変える)）。

### 基本のコマンド

1. （Cloud Shell か、そのクラウドの VM。Azure は Azure の VM だけ）自分のアカウントで CLI にサインインします:

   | クラウド | サインイン | 確認 | サインアウト |
   |---|---|---|---|
   | AWS | `aws login --remote --region ap-northeast-1` | `aws sts get-caller-identity` | `aws logout` |
   | AWS（IAM Identity Center） | `aws configure sso`（初回）の後、`aws sso login --use-device-code` | `aws sts get-caller-identity` | `aws sso logout` |
   | Google Cloud | `gcloud auth login --no-launch-browser` の後、`gcloud config set project <プロジェクト ID>` | `gcloud config list account` | `gcloud auth revoke --all` |
   | Azure | `az login --use-device-code` の後、`az account set --subscription <サブスクリプション ID>` | `az account show` | `az logout` |

2. 上のリンクの手順で、2 つのシークレットを入れる、または変えます。終わったらサインアウトします。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `az keyvault secret set` が `ForbiddenByRbac` で失敗する（Azure） | 自分のオブジェクト ID が `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` にない | `az ad signed-in-user show --query id -o tsv` で ID を取得して `.env.<環境名>` に追加し、シェルを開き直し（[はじめに](#はじめに作業用のシェルを開く)）、`cdktn deploy base backend frontend` を実行し、数分待ってから再実行する |

### 補足

- 権限: AWS は `secretsmanager:PutSecretValue` と `GetSecretValue`、Google は `roles/secretmanager.secretVersionAdder` と `roles/secretmanager.secretAccessor`、Azure は `Key Vault Secrets Officer`。
- シークレットの名前: AWS は `multicloud-<aws または google>-secret-db-api-password` と `...-db-repl-password`、Azure の Key Vault `multicloud-kv-001` は `db-api-password` と `db-repl-password`。設定: [configuration/aws.ja.md](configuration/aws.ja.md)、[configuration/google.ja.md](configuration/google.ja.md)、[configuration/azure.ja.md](configuration/azure.ja.md)。
- cdktn が作るのは入れ物と、ダミーの値 `CHANGE_ME` だけです。その後、Terraform は値を変えません。値は Terraform の state に残るため、state は作業用のマシンに置いてください。
- 管理者のユーザー: Aurora は `root`、Cloud SQL は `root`、Azure は `azuredbadmin`。

## クラウドの CLI を更新する

**使うとき**: VM の `gcloud`、`az`、AWS CLI を新しくしたいときです。Google Cloud の VM は起動のたびに CLI を更新します（`scripts/vm-init.sh` が起動スクリプトです）。

### 基本のコマンド

1. （VM）`gcloud` と `az` を更新します:
   ```bash
   sudo apt update && sudo apt upgrade
   ```
2. （VM）AWS CLI は、インストーラーをもう一度実行して更新します:
   ```bash
   cd "$(mktemp -d)"
   curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m).zip" -o awscliv2.zip
   unzip -q awscliv2.zip && sudo ./aws/install --update
   ```

## オリジン検証トークンとセッションの設定

2 つの手順があります: [ORIGIN_VERIFY_TOKEN を入れる・変える](#origin_verify_token-を入れる変える) と [SESSION_SECRET と ALLOWED_ORIGIN を入れる・変える](#session_secret-と-allowed_origin-を入れる変える)。

## ORIGIN_VERIFY_TOKEN を入れる・変える

**使うとき**: `ORIGIN_VERIFY_TOKEN` を初めて入れるとき、または変える（ローテーション）ときです。

### 基本のコマンド

1. （ホスト、リポジトリのルート）値を作り、`.env.dev` に `ORIGIN_VERIFY_TOKEN=<値>` と書きます。`.env.dev` は Git に入れないでください:
   ```bash
   openssl rand -hex 32
   ```
2. シェルを開き直します。[はじめに](#はじめに作業用のシェルを開く) の手順 2 から 4 を行います。成功の確認: 手順 4 でトークンの長さが `64` と表示されます。
3. （cdktn コンテナ）先にロードバランサーを、次にフロントエンドを deploy します。入口がヘッダーを送るためです:
   ```bash
   cdktn diff backend
   cdktn deploy base backend
   cdktn diff frontend
   cdktn deploy base frontend
   ```
4. API が新しい値を読むように、各クラウドの API を再起動します:
   ```bash
   aws ecs update-service --cluster main-cluster --service api-service --force-new-deployment --region ap-northeast-1 --query service.status --output text
   az containerapp update -n backend-api-service -g rg_multicloud --revision-suffix <new suffix> --query properties.provisioningState -o tsv
   ```
   Google Cloud は何もしません。手順 3 の deploy で、新しい値を読むリビジョンができています。
5. ホストのシェルで確認します。AWS のヘルスチェックのパスにも、ヘッダーが要ります。403 が返らなければ正常です:
   ```bash
   curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" https://api.<AWS domain>/readyz
   ```

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `ORIGIN_VERIFY_TOKEN` についての合成エラー。値は表示されない | 値が 32〜128 文字の英字と数字になっていない | `openssl rand -hex 32` で新しい値を作る |
| 入口を通るリクエストが、しばらく 403 になる | バックエンドの deploy から API が新しい値を読むまでの間は想定どおり | 手順 3 と 4 を間をあけずに行う |
| API への直接の呼び出しが 403 になる | ヘッダーがない、または値が違う | `.env.dev` の値でヘッダーを付ける（手順 5） |

### 補足

- 入口（CloudFront、Google のグローバルロードバランサー、Azure の Application Gateway）は、`/api/*` のリクエストにヘッダーを付けます。API は、ヘッダーのないリクエストに 403 を返します。ただし `GET /`、`/healthz`、`/readyz` は除きます。変数がなければ、何もヘッダーを確認しません。
- ロードバランサーが先に確認します。AWS は `/readyz` を含むすべてのパスで確認します。Google Cloud と Azure（`WAF_v2`）は `/`、`/healthz`、`/readyz`、`/api`、`/api/`、`/api/healthz`、`/api/readyz` が除外されます。Azure の `Standard_v2` は何も確認しません。
- 保存先: AWS は Secrets Manager `<PROJECT_NAME>-aws-secret-origin-verify-token`、Google は Secret Manager `<PROJECT_NAME>-google-secret-origin-verify-token`、Azure は Container App のシークレット `origin-verify-token`。API は環境変数 `ORIGIN_VERIFY_TOKEN` で受け取ります。Google と Azure の定期実行のジョブは受け取りません。値は Terraform の state に残ります。
- API を直接呼ぶ運用担当者は、`curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" https://api.<クラウドのドメイン>/graphql ...` のようにヘッダーを付けます。

## SESSION_SECRET と ALLOWED_ORIGIN を入れる・変える

**使うとき**: `SESSION_SECRET` や `ALLOWED_ORIGIN` を初めて入れるとき、または変えるときです。

### 基本のコマンド

1. （ホスト、リポジトリのルート）`.env.dev` に `SESSION_SECRET=<値>` と書きます。値は `openssl rand -hex 32` で作ります（32 バイト以上）。フロントエンドのオリジンが既定と違うときは、`ALLOWED_ORIGIN=https://<サイトのアドレス>` も書きます（スキームとホストだけ）。
2. シェルを開き直します。[はじめに](#はじめに作業用のシェルを開く) の手順 2 から 4 を行います。成功の確認: 手順 4 でセッションの鍵の長さが `64` と表示されます。
3. （cdktn コンテナ）この値を使う書籍管理アプリの API のイメージを deploy する前に、バックエンドを deploy します:
   ```bash
   cdktn diff backend
   cdktn deploy base backend
   ```
4. 書籍管理アプリの API のイメージを deploy します（アプリのリポジトリの `scripts/run-pipelines.sh`）。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| 合成エラー: `SESSION_SECRET` が 32 バイト未満（すべての環境） | 値が短すぎる | 新しい値を作る（手順 1） |
| dev では警告、stg と prod ではエラー: `SESSION_SECRET` がない | 設定していない | 手順 1 |
| フロントエンドの合成が止まる。構築済みのサイトの公開の名前が `ALLOWED_ORIGIN` と一致しない | オリジンと公開の名前が違う | `ALLOWED_ORIGIN` をサイトのオリジンに合わせる。または `src/config/shared/frontendname.ts` の公開の名前を変える |
| すべてのログインが 403 になる | `ALLOWED_ORIGIN` が、ブラウザに表示されるサイトのアドレスと違う | そのスキームとホストに設定する |
| 全員がサインアウトされる | `SESSION_SECRET` を変えると、古いセッションは使えなくなる | 想定どおり |

### 補足

- 渡し方: `SESSION_SECRET` は API のサービスのシークレットです（AWS `<PROJECT_NAME>-aws-secret-session-secret`、Google `<PROJECT_NAME>-google-secret-session-secret`、Azure の Container App のシークレット `session-secret`）。`ALLOWED_ORIGIN` は平文の環境変数です。ジョブはどちらも受け取りません（AWS のジョブは API のタスク定義で動くので持ちます）。
- `ALLOWED_ORIGIN` がなければ、API は `https://<サイトの公開の名前>` を使います。公開の名前は `src/config/shared/frontendname.ts` の 1 か所で定義します。公開の名前がなければ、オリジンは確認されず、警告がログに出ます。

## WAF と回数制限を切り替える

**使うとき**: WAF や回数制限を ON / OFF にするとき、上限を変えるとき、または確認の後に止めるときです。

### 基本のコマンド

1. `src/config/shared/waf.ts` を編集します。最初は `managedRules: "log"` のままにします。

   | 設定 | 意味 |
   |---|---|
   | `api.aws.enabled` | `true` で、リージョナルの Web ACL を作り、API の ALB に関連付ける |
   | `api.google.enabled` | `true` で、API のリージョナルなロードバランサーに Cloud Armor のポリシーを付ける |
   | `api.azure.enabled` | API のゲートウェイの SKU。`true` は WAF_v2、`false` は Standard_v2。Azure の回数制限には `true` が必要 |
   | `api.<クラウド>.rateLimit` | `true` で、そのクラウドの回数制限のルールを作る（そのクラウドの WAF が ON のときだけ） |
   | `api.google.disabledRules` | Google で無効にする標準ルール。ログの ID で指定する。既定は `owasp-crs-v042200-id942290-sqli`、`owasp-crs-v042200-id942550-sqli`（普通の GraphQL に一致する） |
   | `api.managedRules` | `"log"` は一致を記録するだけ（AWS、Google）。`"block"` は拒否する |
   | `api.rateLimits` | `windowSeconds`（60 か 300）、`all`（期間ごとの、すべての API パスの上限）、`login`（ログインのパスの上限。`all` 以下）。AWS は 10 以上 |
   | `frontend.aws.enabled`、`frontend.google.enabled` | AWS: 配信ごとの CloudFront の Web ACL。Google: サイトごとの `/api` のバックエンドに Cloud Armor のポリシー |
   | `frontend.azure.enabled` | `true` で、入口のゲートウェイを WAF_v2 にし、同じポリシーと回数制限を付ける。`false` なら Basic のまま |
   | `frontend.rateLimits.windowSeconds`、`frontend.rateLimits.all` | 入口の期間と、クライアントごとの期間内の上限。AWS の WAF が ON のときは 10 以上 |

   既定値は、すべての切り替えが OFF です。ただし dev の Azure API のゲートウェイは例外です。既定値のままなら、deploy で新しいリソースは作られません。

2. （cdktn コンテナ）**ON** にします。フロントエンドを先に、次にバックエンドを deploy します:
   ```bash
   cdktn diff frontend
   cdktn deploy base frontend
   cdktn diff backend
   cdktn deploy base backend
   ```
3. **OFF** にします。逆の順序です。バックエンド、フロントエンドの順です:
   ```bash
   cdktn diff backend
   cdktn deploy base backend
   cdktn diff frontend
   cdktn deploy base frontend
   ```
4. 一致したリクエストを拒否するには、`managedRules: "block"` にして `cdktn deploy base backend` を実行します。その前に [正しい操作が WAF で止められたとき](#正しい操作が-waf-で止められたとき) の手順を行ってください。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| Google: 全員が 1 つの上限を共有する。AWS や Azure の上限が働かない | ON にしたとき、フロントエンドより先にバックエンドを deploy した | フロントエンドを先に deploy する（手順 2） |
| `AccessDenied ... wafv2:ListTagsForResource`（AWS） | deploy のユーザーに WAF の権限がない | `wafv2:*` と `elasticloadbalancing:SetWebACL` を付け、Web ACL の untaint（下の手順）を行ってから、もう一度 deploy する |

権限を付けた後の untaint の手順。`terraform untaint` は、リソースの「tainted」の印を消します。消さないと、Web ACL は deploy のたびに作り直されます:

```bash
cd /app/cdktf.out/stacks/<stack>      # backend or frontend, in the cdktn container
terraform state list | grep -i waf
terraform untaint <address>           # the address from the list
cd /app
cdktn deploy base backend frontend
```

### 補足

- 回数制限は、フロントエンドが送るクライアントのアドレスで数えます。フロントエンドは `X-Client-Ip`（AWS、Google）または `X-Forwarded-For`（Azure）を設定し、クライアントが送ったものを上書きします。同じ IP アドレスの後ろの利用者は、上限を共有します。AWS では、IPv6 と IPv4 を持つクライアントは 2 回数えられます。上限を超えると、AWS と Google は **429**、Azure は既定で **403** を返します。
- 試験の値（dev、2026-12-29）: ログインは 5 分で 30 回、API は期間内 1000 回、入口は期間内 3000 回。
- Google の静的ファイルには回数制限がかかりません（バックエンドバケットには回数制限のルールを付けられないため）。`frontend.rateLimits.all` は `api.rateLimits.all` より大きくしてください。
- Azure のフロントエンドを Basic から WAF_v2 に変えることは、azurerm プロバイダーのソース（v4.53.0）では、その場での更新です。dev（2026-12-29）では、ゲートウェイの IP は変わらず、停止は見られず、約 37 分かかりました。
- 費用: AWS の WAF の料金は [configuration/aws.ja.md](configuration/aws.ja.md#api-の-waf-と回数制限srcconfigsharedwaftsapiaws) にあります。Azure の WAF_v2 は、Basic より時間あたりの費用が増えます。
- 回数制限は IP アドレスごとに数えるため、利用者は数えられません。トークンを持つ人は API を直接呼び出し、任意の `X-Client-Ip` を送れます。トークンの変更は [ORIGIN_VERIFY_TOKEN を入れる・変える](#origin_verify_token-を入れる変える) で行います。

## 正しい操作が WAF で止められたとき

**使うとき**: 正しいリクエストが、WAF または回数制限によって 403 か 429 になるときです。

### 基本のコマンド

1. クラウドごとに、一致の内容を見ます:
   - **AWS**: AWS コンソールで WAF を開き、東京の Web ACL の「サンプリングされたリクエスト」を見ます。各サンプルに、一致したルールが表示されます。回数制限のルールは `api-login-rate-limit`、`api-all-rate-limit` です。
   - **Google Cloud**（Cloud Shell）: ロードバランサーのログの、一致したルールを数えます。`http_external_regional_lb_rule` は API のリージョナルなロードバランサーのログ、`http_load_balancer` はフロントエンドの入口（グローバルなロードバランサー）のログです:
     ```bash
     gcloud logging read "resource.type=\"http_external_regional_lb_rule\" AND timestamp>=\"<start time in UTC, e.g. 2026-12-29T07:34:00Z>\" AND jsonPayload.previewSecurityPolicy.preconfiguredExprIds:*" \
       --limit=5000 --format='value(httpRequest.requestMethod,jsonPayload.previewSecurityPolicy.preconfiguredExprIds.list())' | sort | uniq -c | sort -rn
     ```
     フロントエンドの入口を見るときは、同じコマンドで `resource.type=\"http_load_balancer\"` を使います。
   - **Azure**（Log Analytics）: `AGWFirewallLogs | where TimeGenerated > ago(1h) | take 50`
2. 一致したものに応じて対処します:
   - 回数制限: 期間（5 分）を待つか、上限が低すぎるなら `api.rateLimits` や `frontend.rateLimits` を上げます。そのあと [WAF と回数制限を切り替える](#waf-と回数制限を切り替える) と同じように deploy します。
   - Google の標準ルール: ID を `api.google.disabledRules` に追加し、`cdktn deploy base backend` を実行します。
   - Azure の標準ルール: ルールグループと ID を、`src/config/shared/azure/applicationgateways.ts` の `API_GATEWAY_WAF` の `disabledRules` に書き、`cdktn deploy base backend` を実行します:
     ```ts
     disabledRules: { SQLI: ["942100"] },
     ```
     行を消してもう一度 deploy すると、ルールは有効に戻ります。
   - AWS の標準ルール: 設定にはルールごとの例外がまだありません。管理者に相談してください。
3. Azure だけ。拒否せずにアプリの変更を確かめるには、ゲートウェイの `wafConfig` の `firewallMode` を `"Detection"` にし、バックエンドを deploy します。アプリを使ったら `"Prevention"` に戻し、もう一度 deploy します。
4. ログから block へ: `managedRules: "log"` で deploy して一致を確認します。正しいリクエストに一致するルールを無効にして、もう一度確認します（ログには最初の一致だけが出るため、その後ろに別のルールが隠れていることがあります）。最後に `managedRules: "block"` にして `cdktn deploy base backend` を実行します。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `The required property [project] is not currently set`（ホストでの `gcloud logging read`） | ホストにプロジェクトが設定されていない | Cloud Shell で実行するか、`--project <プロジェクト ID>` を付ける |
| Google のログが空 | ログは WAF ポリシーが付いている間だけ出る。または一致したルールがない | 切り替えを確認する。もう一方の `resource.type` を試す（手順 1 を参照） |
| ログに、リクエストの一致が 1 つのルールだけ出る | 最初に一致したものだけが記録される | そのルールを無効にして、もう一度確認する |
| Azure のログに `949110`（`Inbound Anomaly Score Exceeded`） | 一致したルールの合計の点数が高すぎる | 同じリクエストに一致した、ほかのルールを探す |
| Azure: `<script>`、SQL の文字列、`../../etc/passwd`、`$(whoami)`、`{ id user } union select` を含むと、HTML の 403 が返る | Azure の WAF が攻撃に見える文字列を止める | 仕様として受け入れています。不具合ではありません |
| 1 人のユーザーに 429（AWS、Google）や 403（Azure） | そのクライアントが期間内の上限を超えた | 期間が過ぎるまで待つ。正しい利用者が困るときだけ上限を上げる |

### 補足

- Azure: API のゲートウェイの WAF は、Microsoft Default Rule Set 2.2 を Prevention モードで使います。ルールグループと ID は [Microsoft の一覧](https://learn.microsoft.com/en-us/azure/web-application-firewall/ag/application-gateway-crs-rulegroups-rules) にあります。`ruleSetType` や `ruleSetVersion` を変えるときは `disabledRules` も見直します。
- Azure の回数制限のルールは `ApiLoginRateLimit`（優先度 3）と `ApiAllRateLimit`（優先度 4）です。Google の Cloud Armor のログは、ポリシーが ON の間だけ書かれます。

## アラートが届いたとき

**使うとき**: アラートのメールが届いたとき、またはアラームが ALARM のときです。

### 基本のコマンド

1. （AWS）アラームの状態を確認します（名前のフィルターは、ほかのアラームに変えられます）:
   ```bash
   aws cloudwatch describe-alarms --region ap-northeast-1 \
     --query "MetricAlarms[?contains(AlarmName,'replication-check')].[AlarmName,StateValue,StateUpdatedTimestamp]" --output table
   ```
2. 直前の API のログを読みます:
   - AWS（Cloud Shell か VM）。ほかのメッセージは、フィルターを変えてください:
     ```bash
     aws logs filter-log-events --region ap-northeast-1 --log-group-name /aws/ecs/api-service \
       --filter-pattern '"Replication check"' --start-time $(( ($(date +%s) - 1200) * 1000 )) \
       --query 'events[].message' --output text | tail -5
     ```
   - Google Cloud（Cloud Shell）: `gcloud logging read 'resource.labels.service_name="web-service-with-lb"' --limit=20 --project <プロジェクト ID>`
   - Azure（Log Analytics）: `ContainerAppConsoleLogs_CL | where TimeGenerated > ago(30m) | take 50`
3. （VM、アプリのリポジトリ）クラスタを確認します。届くノードの名前だけを指定します:
   ```bash
   NODES="aws azure" scripts/cluster-setup.sh azure --status
   ```
4. （Cloud Shell、Google）原因を直した後、変更履歴の削除ジョブを手で実行します:
   ```bash
   gcloud run jobs execute multicloud-google-journal-prune --region asia-northeast1 --wait
   ```

### エラーが出た場合

| アラート | 意味 | 最初に見る場所 | 対処 |
|---|---|---|---|
| `api-errors` | 5 分以内に API がエラーをログに出した（例: `Readiness check failed: ...`、`Idle connection to ... failed`、DB に接続できない） | 手順 2 | メッセージが示す原因を直す。エラーごとの対処は、アプリのリポジトリの運用手順にあります |
| `journal-prune-failed` | 毎日の変更履歴の削除ジョブが失敗した（`Journal pruning failed: ...`） | 手順 2 | 原因を直す。Google は手順 4 でジョブを手で実行する |
| `replication-check-failed` | レプリケーションの確認（5 分ごと）が問題を見つけた | 手順 1 から 3 | メッセージの原因を直す。プライマリが止まっていれば [プライマリが止まったとき](#プライマリが止まったとき強制切り替え) |
| `aurora-transaction-logs-disk-usage`（AWS）、`cloud-sql-disk-utilization`（Google）、`postgres-replication-lag` と `postgres-storage-percent`（Azure） | 保持する WAL が 1 GiB を超える、またはディスクが 80 % を超える | コンソールのメトリクス。アプリのリポジトリの `scripts/replication-status.sh` | レプリケーションのスロットを持つノードを探し、その購読を直す。ディスクがいっぱいなら空ける |
| `<ロードバランサー>-5xx` | 5 分以内に 5xx が 10 回以上。ロードバランサーから（正常な API がない）、または API から | 手順 2 | 正常な API がない場合は、API のアラームを見る。API からなら、ログのメッセージを見る |
| `<ロードバランサー>-latency` | 応答の時間が 5 分間 1 秒を超えた | 手順 2 | ログで遅い部分を探す。オートスケーリング: [configuration/common.ja.md](configuration/common.ja.md#オートスケーリング) |
| `<Application Gateway>-unhealthy-hosts`（Azure） | 正常でない API のレプリカが 5 分間あった | 手順 2 | 多くは準備の確認（readiness）が失敗している。ログから直す |
| `<ロードバランサー>-uptime` | インターネットから `/readyz` が失敗する | 手順 2。AWS は `curl https://<アドレス>/readyz`（ヘッダーが要る） | API が止まっている。ログから直す |
| `<サイト>-api-health`（AWS のフロントエンド） | サイトを通した `/api/readyz` が失敗する | `curl https://<サイトのアドレス>/api/readyz` | トークン（[ORIGIN_VERIFY_TOKEN を入れる・変える](#origin_verify_token-を入れる変える)）と API を確認する |
| ビルドの結果（`cloud-build-failed`、CodeBuild の `FAILED`、Azure DevOps のメール） | CI/CD のビルドが失敗した | そのサービスのビルドのログ | ビルドを直し、`scripts/run-pipelines.sh` をもう一度実行する |
| 証明書のアラート（フロントエンド） | 残りが 30 日以下、または更新が失敗した | [証明書を確認する・更新する](#証明書を確認する更新する) の手順 3 | 更新のログを読む（[証明書を確認する・更新する](#証明書を確認する更新する) の手順 3）。更新が失敗していれば、原因を直してからジョブを実行する（手順 2）。期限が近ければジョブを実行する |

### 補足

- アラームの設定: `src/config/backend/aws/monitoring.ts`、`src/config/backend/google/monitoring.ts`、`src/config/backend/azure/monitoring.ts`、フロントエンドは `src/config/frontend/notification.ts`。1 つのアラームを止めるには、その項目に `enabled: false` を書きます。クラウドのアラートをすべて止めるには、`src/config/commonsettings.ts` の `alerting` を無効にします。
- レプリケーションの確認は、自分のノードの状態を読みます。閾値は `src/config/backend/replicationmonitoring.ts` にあります（保持する WAL 1 GiB、10 分間メッセージが届かない、ディスク 80 %）。
- AWS: ログを使うアラームは、ログの行が 5 分の期間に 1 つもなければ正常と扱うため、復旧の後は自動で OK に戻り、次の失敗で新しいメールが届きます。ログが 1 件も届かないときも OK と表示されるため、迷ったらログを確認してください（手順 2）。
- 測定値（dev、2026-12-29）: レプリケーションは、ほかのクラウドから約 50〜120 ms で見えます。API を止めると、約 1 分 40 秒で公開 DNS から外れ、復旧の約 1 分 20 秒後に戻りました。

## SNS の購読を確認する（AWS）

**使うとき**: アラートを有効にして deploy した後と、アラートのメールが届かないときです。

### 基本のコマンド

1. SNS が各アドレスに送った確認のメールを開き、リンクをクリックします。
2. SNS のコンソール（東京）で、トピック、対象のトピック、サブスクリプションの順に開きます。各サブスクリプションが `Confirmed` になっている必要があります。死活監視、フロントエンドの証明書、`api-health` のアラームは、米国東部（バージニア北部）のトピックを使います。そのコンソールでも確認してください。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| アラートのメールが届かない | 購読が `PendingConfirmation` のまま | 確認する（手順 1） |
| アラームが ALARM なのに、新しいメールが届かない | メールは状態が変わったときにだけ送られる | アラームの状態を確認する（[アラートが届いたとき](#アラートが届いたとき) の手順 1） |

Terraform では購読を確認できません。

## アラートのアドレスを変える

**使うとき**: アラートを受け取るアドレスが変わるときです。

### 基本のコマンド

1. （ホスト、リポジトリのルート）`.env.dev` の `ALERT_EMAILS` を変えます（カンマ区切り）。`FRONTEND_ALERT_EMAILS` を設定しているなら、それも変えます。
2. 新しい値を渡して、シェルを開き直します。コンテナは `.env.dev` を起動時にしか読まないためです。[はじめに](#はじめに作業用のシェルを開く) の手順 2 から 4 を行い、これらの変数の `export` 行を追加して `-e` でも渡します。
3. （cdktn コンテナ）plan して deploy します:
   ```bash
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
4. 新しいアドレスを確認します（[SNS の購読を確認する](#sns-の購読を確認するaws)）。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| 古いアドレスにメールが届く | 古い値でコンテナが起動している | シェルを開き直し、deploy をもう一度行う |

## プライマリが止まったとき（強制切り替え）

**使うとき**: プライマリのデータベースが止まっているか切り離されていて、ほかのノードが書き込みを引き継ぐ必要があるときです。API だけが止まっているときは不要です（ほかのクラウドの API が、プライマリのデータベースに書き込みを続けます）。

### 基本のコマンド

1. （クラウドにサインインした VM、アプリのリポジトリ）クラスタの状態を確認します。届くノードの名前だけを指定します:
   ```bash
   NODES="aws azure" scripts/cluster-setup.sh azure --status
   ```
2. プライマリが止まっていることを確認します。dev での測定（2026-12-29）: データベースを止めて 1 分以内に、プライマリの API の `/readyz` が 503 を返します。約 1 分 45 秒後には、公開 DNS から外れます。
3. 届くノードに切り替えます。新しいプライマリになるノードを指定します:
   ```bash
   scripts/cluster-setup.sh <VM cloud> --force <target>
   ```
   成功の確認: 届くクラウドを通して、書き込みができるようになります。
4. 古いプライマリを、そのまま戻さないでください。アプリのリポジトリの [強制切り替えのあと、古いプライマリを戻す](https://github.com/Otazoman/multipleclouds-api-app/blob/dev/docs/operations.ja.md#強制切り替えのあと古いプライマリを戻す) の手順に従います。

### エラーが出た場合

各エラーの詳細は、アプリのリポジトリの運用の同じ節にあります（[リンク](https://github.com/Otazoman/multipleclouds-api-app/blob/dev/docs/operations.ja.md#強制切り替えのあと古いプライマリを戻す)）。

| 表示 | 原因 | 対処 |
|---|---|---|
| `The current primary <node> is unreachable. Use --force` | プライマリが止まっているか、切り離されている | `--force` を使う（手順 3） |
| `Choose the node that received the most, or use --allow-behind` | 切り替え先が、他のノードより少なく書き込みを受けている | 受け取りが最も多いノードを選ぶ。`--allow-behind` を使う前に、リンク先の節を読む |

### 補足

- 振り分けの切り替えを CloudFront を止めずに試すには、Route 53 のヘルスチェックを反転します: `aws route53 update-health-check --health-check-id <ID> --inverted`（戻すのは `--no-inverted`。その間は deploy しない）。

## 証明書を確認する・更新する

**使うとき**: 証明書のアラートが届いたとき、deploy が証明書を待っているとき、または期限を確認したいときです。

### 基本のコマンド

1. （ホスト、Azure CLI）Application Gateway の更新ジョブの実行の一覧を表示します:
   ```bash
   az containerapp job execution list -n <job name> -g <resource group> -o table
   ```
2. ジョブを今すぐ実行します:
   ```bash
   az containerapp job start -n <job name> -g <resource group>
   ```
3. Log Analytics でジョブのログを読みます。更新の行は `[cert-renew]` で始まります:
   ```kql
   ContainerAppConsoleLogs_CL | where ContainerJobName_s == "<job name>"
   ```
4. 期限を確認します。AWS は CloudWatch（us-east-1）で、CloudFront の証明書の `DaysToExpiry` のアラーム。Google Cloud は Cloud Monitoring で、SSL 証明書の有効期間のアラートポリシー。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| deploy が `[cert-job-wait]` で待ち、その後失敗する | 公開ゾーンの DNS の委任がまだ反映されていない、またはロールの割り当てが反映中 | `[cert-renew]` の行を読む（手順 3）。`cdktn deploy base backend frontend` をもう一度実行する |
| 新しい証明書が発行されない。Let's Encrypt は、同じ名前の証明書を 7 日に 5 枚までしか発行しない | 環境を頻繁に作り直している | 作り直すときは `acmeServer: "staging"` にする。ブラウザは信頼しない |
| フロントエンドの証明書のアラートで、更新の失敗または期限が近いと示す | 更新ジョブが失敗した、または期限の閾値に達した | ログを読み（手順 3）、原因を直してから、ジョブを実行する（手順 2）。期限を確認する（手順 4） |

### 補足

- Azure: 更新ジョブは毎日動き、期限の 30 日前に更新します。最初の実行は deploy が開始します。フロントエンドの Application Gateway ごとに、`frontend-cert-env` に独自のジョブがあり、同じスケジュールで動きます。
- アラートは残りが 30 日以下で発報します（`aws.expiryThresholdDays`、`google.expiryThresholdDays`）。Azure は 15 分ごとにチェックします。通知先は `FRONTEND_ALERT_EMAILS`、なければ `ALERT_EMAILS`（[configuration/frontend.ja.md](configuration/frontend.ja.md)）。
- これらのジョブには `az containerapp job start --image --env-vars` を使わないでください。その実行のコンテナの定義がまるごと置き換わります。

## エラー一覧

ほかの節に、その作業のエラーの表があります: [環境を構築する](#環境を構築する)、[環境を削除する](#環境を削除する)、[削除したあとで、もう一度構築する](#削除したあとでもう一度構築する)、[DB のパスワードを入れる・変える](#db-のパスワードを入れる変える)、[WAF と回数制限を切り替える](#waf-と回数制限を切り替える)、[正しい操作が WAF で止められたとき](#正しい操作が-waf-で止められたとき)、[アラートが届いたとき](#アラートが届いたとき)、[SNS の購読を確認する](#sns-の購読を確認するaws)、[証明書を確認する・更新する](#証明書を確認する更新する)、[パイプラインを手で起動する](#パイプラインを手で起動する)。

ここには、どの節にも属さないエラーだけを載せています。

### Google Cloud

| 表示 | 原因 | 対処 |
|---|---|---|
| コンソールに Cloud Build のトリガーが表示されない | コンソールは選んだリージョンのものだけを表示する | `asia-northeast1` を選ぶ |
| deploy が、アラートポリシーのメトリクスが見つからないと失敗する | メトリクスがそのすぐ前に作られた | deploy をもう一度実行する |

### Azure

| 表示 | 原因 | 対処 |
|---|---|---|
| `ResourceNotFound: The specified table: 'AzureDiagnostics' was not found` | Azure は最初のログが届いたときにテーブルを作る | ゲートウェイのログが届くまで待ち（数分。もっとかかることもある）、`cdktn deploy base backend frontend` をもう一度実行する（[configuration/common.ja.md](configuration/common.ja.md#ログ)） |

## パイプラインを手で起動する

`scripts/run-pipelines.sh` が使えないときは、各パイプラインを手で起動します。それぞれが成功し、フロントエンドがサイトへアップロードしたことを確認してください。

| クラウド | API | フロントエンド |
|---|---|---|
| AWS（Cloud Shell） | `aws codebuild start-build --project-name api-service-cicd --source-version dev --region ap-northeast-1` | `aws codebuild start-build --project-name multicloud-aws-frontend-cicd-feweb --source-version dev --region ap-northeast-1` |
| Google Cloud（Cloud Shell） | `gcloud builds triggers run github-push-trigger --region=asia-northeast1 --branch=dev` | `gcloud builds triggers run multicloud-google-fe-cicd-feweb --region=asia-northeast1 --branch=dev` |
| Azure（Azure DevOps の Run pipeline、ブランチ `dev`） | `multicloud-api-deploy` | `multicloud-azure-frontend-cicd-feweb` |

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `run-pipelines.sh` で Azure のパイプラインを開始できない（Azure DevOps が `az login` を拒否した） | このサインインではパイプラインを開始できない | Azure DevOps で Run pipeline を使い、ブランチ `dev` で手作業で開始する |

## 残っている課題と制限

- stg と prod はまだ構築していません。prod の前に次を行ってください:
  - データベースの管理者のパスワードを、サンプルの値から変える。
  - WAF を採用するかを決める。
  - 接続数を確認する。Google Cloud と Azure の `max_connections` が 100 だと、最大の規模で接続があと 10〜15 しか残りません。
- API からデータベースへの TLS は `require` です。証明書は検証していません。
- AWS のログを使うアラームが復旧の後に自動で OK へ戻ることは、まだ実環境で確認していません。次の構築のときに確認してください。
- Azure: 期限の前の Let's Encrypt の更新はまだ実行されていません。60 日必要です。
- MySQL はありません。
- 強制切り替えでは、書き込みを逃したノードは自動では直りません。[プライマリが止まったとき（強制切り替え）](#プライマリが止まったとき強制切り替え) と、アプリのリポジトリの運用の節を参照してください。
- `clouds` の設定は環境ごとに分かれていません。stg と prod でも、同じクラウドにフロントエンドのサイト `feweb` が作られます。
- コンテナの数が上限に達しても、アラートは届きません。
- フロントエンドの `staging` と `prod` のブランチは、まだありません。
- dev のサイズでの書き込みの性能（dev、2026-12-29）: 3 つのクラウドで合計約 220 書き込み/秒。エラーはありませんでした。並列のリクエストを増やすと待ち時間が増えるだけで、クラウドごとに 10 並列では中央値が約 0.1 秒、60 並列では 0.6〜1 秒です。
