# はじめに（構築の準備）

[English](getting-started.md)

最初の環境を構築する（[環境を構築する](operations.ja.md#環境を構築する)）前に済ませる準備の一覧です。

## 全体の流れ

「どんなときに必要か」を見て、必要な手順だけを行ってください。

| 順番 | やること | どんなときに必要か | 手順 |
|---|---|---|---|
| 1 | 道具と前提 | 【一度だけ】作業端末の準備 | [道具と前提](#道具と前提) |
| 2 | 環境ファイルを作り、コンテナを起動する | 【環境ごとに 1 回】`dev`、`stg`、`prod` のそれぞれ | [環境ファイルを作りコンテナを起動する](#環境ファイルを作りコンテナを起動する) |
| 3 | 証明書と鍵を用意する | 【使う機能だけ】Google Cloud か Azure の証明書を取り込むとき、テスト用の証明書、Azure の VM | [証明書と鍵](getting-started/certificates.ja.md) |
| 4 | AWS を準備する | 【アカウントごとに 1 回】AWS を使う環境。権限は機能ごと | [AWS の準備](getting-started/aws.ja.md) |
| 5 | Google Cloud を準備する | 【プロジェクトごとに 1 回】Google Cloud を使う環境 | [Google Cloud の準備](getting-started/google.ja.md) |
| 6 | Azure を準備する | 【サブスクリプションごとに 1 回】Azure を使う環境 | [Azure の準備](getting-started/azure.ja.md) |
| 7 | 公開 DNS のサブドメインを委任する | 【使う機能だけ】公開ゾーン（`features.dns`）を使うとき。自動か手動かは親ゾーンで決まる | [公開 DNS の委任](getting-started/dns.ja.md) |
| 8 | CI/CD を GitHub につなぐ | 【使う機能だけ】`cicd` を使うクラウドごとに 1 回。ブラウザでの承認が要る | [AWS](getting-started/aws.ja.md#github-との接続)、[Google Cloud](getting-started/google.ja.md#github-との接続)、[Azure](getting-started/azure.ja.md#github-との接続) |
| 9 | 設定ファイルを書く | 【環境ごと】構築の前に、有効にするクラウドと値を決めるとき | [設定ファイルを書く](#設定ファイルを書く) |
| 10 | 構築の前の確認 | 【毎回】構築を始める直前 | [構築の前の確認](#構築の前の確認) |

準備が終わったら、[環境を構築する](operations.ja.md#環境を構築する) に進みます。

## 道具と前提

**使うとき**: 作業端末を初めて使うとき。

### 基本のコマンド

1. 作業端末（ホスト）に Docker と Docker Compose を入れます。確認:
   ```bash
   docker compose version
   ```
   成功: Compose のバージョンが表示される。
2. ホストに、使うクラウドの CLI を入れます（AWS CLI、Azure CLI、gcloud）。Google Cloud の作業は Cloud Shell でも行えます。
3. 使うクラウドのアカウントを用意します。AWS アカウント、Google Cloud プロジェクト、Azure サブスクリプションです。

### 補足

- 動作を確認した版: Docker 28.5、Compose 2.40（Ubuntu 24.04）。
- すべての構築は `cdktn-webinfra` コンテナの中で行います。コンテナには Node.js、cdktn CLI、Terraform、OpenTofu が入っています（`Dockerfile` を参照）。
- 公開名（`publicName`）を使うフロントエンドには、AWS の認証情報が必要です。AWS を無効にしていても必要です（[configuration/frontend.ja.md](configuration/frontend.ja.md#クラウドごとの前提)）。

## 環境ファイルを作りコンテナを起動する

**使うとき**: 環境（`dev`、`stg`、`prod`）ごとに、そのコンテナを初めて起動するとき。

### 基本のコマンド

1. リポジトリの直下で、ツールのバージョンの設定ファイルを作ります（ホスト）。
   ```bash
   cp .env.sample .env
   ```
2. 環境の設定ファイルを作ります（ホスト）。例は `dev` です。Git の管理外です。
   ```bash
   cp .env.ENV.sample .env.dev
   ```
3. `.env.dev` に値を書きます（ホストのエディタ）。変数は下の表を参照してください。
4. `ORIGIN_VERIFY_TOKEN` と `SESSION_SECRET` は、次のコマンドで作ります（ホスト）。2 回実行して、2 つの値を別々にします。出力を `.env.dev` の該当する行に貼ります。コマンドの引数に値を書かないでください。
   ```bash
   openssl rand -hex 32
   ```
   成功: 出力は 64 文字の英数字。
5. アカウントを確認します（ホスト）。下の「アカウントの確認」を行います。
6. コンテナを起動します（ホスト、リポジトリの直下）。
   ```bash
   DEPLOY_ENV=dev docker compose -p cdktn-dev up -d --build
   ```
   成功: `docker compose -p cdktn-dev ps` で、コンテナが `running` になる。
7. コンテナに入り、依存関係を入れて生成します（ホスト、続けてコンテナの中）。
   ```bash
   docker compose -p cdktn-dev exec cdktn-webinfra bash
   npm install
   cdktn get
   ```
   成功: 作業ディレクトリが `/app`。`.gen/` ができる。`cdktf.json` を変えたら `cdktn get` をもう一度実行する。
8. 値を後から `.env.dev` に足したときは、コンテナを作り直さず、次の方法で渡します（ホスト、リポジトリの直下）。
   ```bash
   export ORIGIN_VERIFY_TOKEN="$(grep '^ORIGIN_VERIFY_TOKEN=' .env.dev | cut -d= -f2- | tr -d "\"'")"
   export SESSION_SECRET="$(grep '^SESSION_SECRET=' .env.dev | cut -d= -f2- | tr -d "\"'")"
   docker exec -it -e ORIGIN_VERIFY_TOKEN -e SESSION_SECRET cdktn-dev-cdktn-webinfra-1 bash
   ```
   成功: 開いたシェルで次を実行し、`dev 64 64` と表示される（数字は値の文字数）。
   ```bash
   echo "$DEPLOY_ENV ${#ORIGIN_VERIFY_TOKEN} ${#SESSION_SECRET}"
   ```

### アカウントの確認

手順 5 で、ホストの CLI がその環境のアカウントを指していることを確かめます（先に `az login`）。

```bash
aws sts get-caller-identity --query Account --output text   # AWS: 12 桁の番号 = accounts.awsAccountId
az account show --query id --output tsv                     # Azure: = accounts.azureSubscriptionId
gcloud config get-value project                             # Google Cloud: = .env.dev の GOOGLE_CLOUD_PROJECT
```

`accounts` は [設定ファイルを書く](#設定ファイルを書く) で書きます。

### 変数（認証情報）

| 変数 | 内容 |
|---|---|
| `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` | AWS の IAM ユーザーの認証情報 |
| `ARM_SUBSCRIPTION_ID`、`ARM_CLIENT_ID`、`ARM_CLIENT_SECRET`、`ARM_TENANT_ID`、`ARM_ENVIRONMENT` | Azure のサービスプリンシパル |
| `GOOGLE_CLOUD_KEYFILE_JSON` | Google Cloud のサービスアカウントキーの、**コンテナ内での**パス。`compose.yaml` が、キーのあるホストのディレクトリをマウントします |
| `GOOGLE_CLOUD_PROJECT` | Google Cloud のプロジェクト ID |

### 秘密の値

| 変数 | 使われる場所 |
|---|---|
| `AWSDB_ROOT_USER`、`AWSDB_ROOT_PASSWORD` | RDS / Aurora の管理者 |
| `GOOGLEDB_ROOT_USER`、`GOOGLEDB_ROOT_PASSWORD` | Cloud SQL の管理者 |
| `AZUREDB_ROOT_USER`、`AZUREDB_ROOT_PASSWORD` | Azure Database の管理者 |
| `AZURE_APPGW_SSL_CERT_PASSWORD` | Application Gateway の PFX 証明書のパスワード（[証明書と鍵](getting-started/certificates.ja.md)） |
| `GOOGLE_AZURE_VPN_PRESHARED_KEY` | Google Cloud と Azure の VPN トンネルの事前共有鍵 |
| `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` | サービスプリンシパル「DevOpsInfrastructure」のオブジェクト ID（[Azure の準備](getting-started/azure.ja.md#github-との接続)）。Git に入れない |
| `ALERT_EMAILS` | すべてのクラウドのアラートを受け取るアドレス（カンマ区切り）。Git に入れない。AWS は最初に各アドレスへ確認のメールを送る |
| `FRONTEND_ALERT_EMAILS` | 任意。フロントエンドのアラートのアドレス（カンマ区切り）。空のときは `ALERT_EMAILS` を使う。Git に入れない |
| `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` | Azure の VM から Key Vault に DB の秘密の値を入れるユーザーのオブジェクト ID（カンマ区切り）。`az ad signed-in-user show --query id -o tsv` で確認できる。ないと `ForbiddenByRbac` で失敗する。Git に入れない |
| `ORIGIN_VERIFY_TOKEN` | 任意。フロントエンドが API に送る `X-Origin-Verify` ヘッダーの値（手順 4）。英字と数字だけの 32〜128 文字。空のときは API がヘッダーを確認しない。Git に入れない（[operations.ja.md](operations.ja.md#オリジン検証トークンとセッションの設定)） |
| `SESSION_SECRET` | 書籍管理アプリの API のログインのセッションに署名する鍵（32 バイト以上。手順 4）。DB のあるクラウドで必要。すべてのクラウドで同じ値。Git に入れない（[operations.ja.md](operations.ja.md#オリジン検証トークンとセッションの設定)） |
| `ALLOWED_ORIGIN` | 任意。API が POST を受け付けるフロントエンドのオリジン（例: `https://feweb.example.com`）。空のときは `https://<サイトの公開名>`。Git に入れない |

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `Set DEPLOY_ENV (dev, stg or prod)` | `DEPLOY_ENV` を付けずに `docker compose` を実行した | 手順 6 のように `DEPLOY_ENV=dev` を付ける |
| `DEPLOY_ENV is not set. Use one of: dev, stg, prod` | コンテナの中で `DEPLOY_ENV` が空 | 手順 6 で、環境を指定してコンテナを起動する |
| `Unknown DEPLOY_ENV "…". Use one of: dev, stg, prod.` | 環境名の綴りが違う | `dev`、`stg`、`prod` のいずれかにする |
| `echo` の結果が `dev 0 0` などになる | 値が空、または手順 8 で値を渡していない | `.env.dev` に値を書き、手順 8 で渡す |
| 値が途中で切れる | `$` を含む値を引用符で囲んでいない | シングルクォートで囲む |

### 補足

- コンテナは起動するときだけ `.env.<環境名>` を読みます。そのため、値を書いてからコンテナを起動します。
- 環境名の一覧は `src/config/environment.ts` の `ENVIRONMENTS` にあります。環境を増やすときは、そこに名前を追加し、`.env.<環境名>` を作ります。
- 別の環境は、別のプロジェクト名で起動します（例: `DEPLOY_ENV=prod docker compose -p cdktn-prod up -d --build`）。
- すべてのコンテナが `app/` と `cdktf.out/` を共有します。2 つの環境で、同時に synth や deploy をしないでください。
- `$` を含む値はシングルクォートで囲みます（囲まないと `$...` が変数として展開されます。ダブルクォートでも展開されます）。` #` を含む値は引用符で囲みます（囲まないと、行の残りがコメントになります）。

## 設定ファイルを書く

**使うとき**: 構築の前に、有効にするクラウドと機能、環境ごとの値、名前を決めるとき。

### 基本のコマンド

1. 環境ごとに違う値は、その値を書く場所で `byEnv()` を使います（`src/config/environment.ts`）。
   ```ts
   instanceType: byEnv({ dev: "t3.micro", stg: "t3.small", prod: "t3.medium" }),
   build: byEnv({ default: false, stg: true }),   // 既定値 + 違う環境だけ
   ```
2. 全体の切り替えは `src/config/commonsettings.ts` に書きます。

   | 設定 | 内容 |
   |---|---|
   | `accounts` | 環境ごとのアカウント ID（[アカウントの確認](#アカウントの確認)） |
   | `vpnMode` | `"singleTunnel"`: トンネル 1 本の VPN と静的ルート。`"haBgp"`: BGP を使う HA VPN。既定値: `dev`・`stg` は `singleTunnel`、`prod` は `haBgp` |
   | `useVpn` | VPN のリソースを作るかどうか |
   | `awsToGoogle`、`awsToAzure`、`googleToAzure` | 2 つのクラウドを**直接** VPN でつなぐ。2 つを有効にすると、共通のクラウドがハブになり、残りの 2 つの間を BGP で中継する（`haBgp` のみ） |
   | `hostZones` | プライベート DNS ゾーンと、クラウド間の DNS 転送を作る |
   | `clouds.<cloud>.enabled` | そのクラウドのネットワークと、その上のすべてを作る（`<cloud>`: `aws`、`google`、`azure`） |
   | `clouds.<cloud>.features` | 機能: `vms`、`dbs`、`storage`、`containers`、`cicd`、`dns`、`alerting`、`logArchive`、`frontend`、`frontendCicd` |

3. クラウドごとの設定は `src/config/backend/<cloud>/`（ネットワーク、VM のサイズ、DB エンジン、コンテナイメージなど）と `src/config/frontend/`（[configuration/](configuration/README.ja.md)）にあります。
4. CI/CD の値を次の表のとおり書きます。

   | 値 | ファイル | 項目 |
   |---|---|---|
   | `$GITHUB_OWNER`、`$GITHUB_REPO` | `src/config/backend/cicd.ts` | `appRepository`（全クラウドで共通） |
   | ビルドを起動するブランチ | `src/config/backend/cicd.ts` | `cicdTrigger.branches`（`byEnv`。dev は `dev`、stg は `staging`、prod は `prod`） |
   | `$AWS_CONNECTION_NAME` | `src/config/backend/aws/cicd.ts` | `codebuild.codeConnectionName`（`byEnv`。既定は `multicloud-github`） |
   | `$GCP_CONNECTION_NAME` | `src/config/backend/google/cicd.ts` | `githubTrigger.connectionName`（`$GCP_REGION` に作る） |
   | `$ADO_ORG`、`$ADO_PROJECT`、サービス接続の名前 | `src/config/shared/azure/cicd.ts` | `organization`、`project`、`githubServiceConnectionName`（`byEnv`） |
   | DevOpsInfrastructure のオブジェクト ID | `.env.<環境名>` | `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` |

5. WAF と回数制限の切り替えは `src/config/shared/waf.ts` にあります。既定値は、すべて OFF です（dev の Azure の API のゲートウェイだけ ON）。切り替えの手順と注意は [WAF と回数制限を切り替える](operations.ja.md#waf-と回数制限を切り替える) を参照してください。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| synth の警告: `codeConnectionName` が空 | webhook なしで作られ、プライベートのリポジトリを読めない | `codebuild.codeConnectionName` に接続の名前を書く |
| synth の警告: `parent-dns.json` がない | NS レコードを自動で登録できない | [公開 DNS の委任](getting-started/dns.ja.md) の自動の手順 5、または手動の委任を行う |
| synth の警告: `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` がない | Azure の CI/CD の手順が未実施 | [Azure の準備](getting-started/azure.ja.md#github-との接続) の手順 11 を行う |

### 補足

- 全環境で一意である必要がある名前（Key Vault、ACR、Azure Database のサーバー、ストレージアカウント）は、`envScopedName()` を使います。`dev` はそのままの名前で、ほかの環境では環境名を付けます。
- `haBgp` で使う VPN のペアごとの BGP のアドレス（APIPA）は `src/config/backend/vpn/addressplan.ts` に書きます。`npx jest __tests__/backend/addressplan.test.ts` で確認できます。
- 機能は VPN の接続に依存しません。クラウドと機能が有効なら、`useVpn = false` でも作られます。

### リソースの名前

すべてのリソースの名前（Application Gateway のリスナーや IP 構成などのサブリソースを含む）は、そのリソースを作る機能の設定ファイルに書きます。例: VPN の名前は `src/config/backend/<cloud>/vpn.ts`、サブネットの名前は `src/config/backend/<cloud>/vpc*/subnets.ts`。

- 項目の `name` が、ほかの設定から参照される論理名の場合、クラウド上の実際の名前は別に書きます（`resourceName`、またはその項目のために作るリソースの `names`）。
- 名前を省略すると、既定の名前 `<PROJECT_NAME>-<cloud>-<リソースの種類>[-<key>]` が作られます。`PROJECT_NAME` は `src/config/naming.ts` にあります。
- クラウド側で決まっている名前（例: Azure の `GatewaySubnet`、`AzureBastionSubnet`）は変えられません。
- 名前を変えると、通常はクラウド側でリソースが作り直されます。deploy の前に `cdktn diff` で確認してください。
- Terraform のアドレス（construct ID）は項目の名前から作られます。名前を変えても新しいリソースとして扱わせたくない場合は、`key` に以前の名前を書きます（例: `key: "old-name"`）。Azure Files の共有は `shareKey`、Container Apps の環境は `environmentKey` を使います。

## 構築の前の確認

**使うとき**: [環境を構築する](operations.ja.md#環境を構築する) を始める直前。

### 基本のコマンド

1. コンテナの中で、環境が正しいことを確かめます。
   ```bash
   echo "$DEPLOY_ENV"      # dev、stg、prod のどれか
   ```
2. 型チェックをします（コンテナの中、`/app`）。エラーが表示されなければ成功です。
   ```bash
   npx tsc --noEmit -p .
   ```
3. 有効にした機能ごとに、次を確認します。

   - [ ] **すべて**: `.env.<環境名>` を用意した（後から足した値は、[環境ファイルを作りコンテナを起動する](#環境ファイルを作りコンテナを起動する) の手順 8 で渡します）。`npm install` と `cdktn get` を行った。
   - [ ] **AWS**: 権限を付けた（[AWS の準備](getting-started/aws.ja.md#権限を付ける)）。`cicd` を使うなら GitHub の接続が `AVAILABLE`（同 [GitHub との接続](getting-started/aws.ja.md#github-との接続)）。
   - [ ] **Google Cloud**: API を有効にし、cdktn のサービスアカウントに 4 つのロールがある（[Google Cloud の準備](getting-started/google.ja.md#準備する)）。`cicd` を使うなら接続が `COMPLETE`（同 [GitHub との接続](getting-started/google.ja.md#github-との接続)）。
   - [ ] **Azure**: リソースグループ `rg_multicloud` と、プロバイダーの登録（[Azure の準備](getting-started/azure.ja.md#準備する)）。`cicd` を使うならその手順 1〜11（同 [GitHub との接続](getting-started/azure.ja.md#github-との接続)）。
   - [ ] **証明書**: AWS、Google Cloud、Azure の HTTPS の証明書の条件（[証明書と鍵](getting-started/certificates.ja.md)）。
   - [ ] **公開ゾーン**: 親ゾーンへの NS の登録（自動か手動。[公開 DNS の委任](getting-started/dns.ja.md)）。フロントエンドの公開名は、親ゾーンのポリシーの一覧に入っている。
   - [ ] **フロントエンド**: Azure の Basic SKU を使うなら `AllowApplicationGatewayBasicSku` が `Registered`。証明書のアラートのアドレスが、us-east-1 の SNS のトピック `<PROJECT_NAME>-frontend-cert-alerts` の購読として承認されている（AWS が送る確認のメール）。

### 補足

- 上の確認が済んだら、構築に進みます。構築のコマンド（plan、deploy）と、その後の手順は [環境を構築する](operations.ja.md#環境を構築する) にあります。
- 削除（destroy）の手順と既知の問題は [operations.ja.md](operations.ja.md) を参照してください。
