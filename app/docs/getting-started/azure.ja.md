# Azure の準備

[English](azure.md) · [はじめに](../getting-started.ja.md)

## 準備する

**使うとき**: Azure を使う環境を deploy する前に、サブスクリプションごとに 1 回。

### 基本のコマンド

1. Azure CLI でサインインします（ホスト、または Cloud Shell）。
   ```bash
   az login
   ```
2. リソースグループ `rg_multicloud` を作ります（`RESOURCE_GROUP`。バックエンドとフロントエンドで使います）。cdktn は作らないため、初回の deploy の前に作ります。
   ```bash
   az group create --name rg_multicloud --location "Japan East"
   ```
3. リソースプロバイダー `Microsoft.App`（Container Apps）を登録します。
   ```bash
   az provider register --namespace Microsoft.App
   az provider show --namespace Microsoft.App --query registrationState
   ```
   成功: `Registered` と表示される。
4. Basic SKU の Application Gateway を使うフロントエンドがある場合だけ、プレビューの機能を登録します。サブスクリプションごとに 1 回です。`Registered` になるまで待ってから、プロバイダーを登録します。
   ```bash
   az feature register --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku
   az feature show --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku --query properties.state
   az provider register --namespace Microsoft.Network
   ```
   成功: `az feature show` の結果が `"Registered"` になる。
5. cdktn を実行する ID（`.env.<環境名>` の `ARM_CLIENT_ID`）に、ロールを割り当てる権限（**所有者**か**ユーザー アクセス管理者**）を、サブスクリプションに付けます。cdktn はロールの割り当てを作ります。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `ForbiddenByRbac`（`az keyvault secret set`） | Key Vault に秘密を入れるユーザーの権限がない | そのユーザーのオブジェクト ID を `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` に書く（[環境ファイルを作りコンテナを起動する](../getting-started.ja.md#環境ファイルを作りコンテナを起動する)） |
| ロールの割り当てで権限エラー | cdktn の ID がロールを割り当てられない | 手順 5 の権限を付ける |

### 補足

- cdktn が割り当てるロールは [権限の一覧](#権限の一覧) にあります。
- Basic SKU の Application Gateway を使うフロントエンドは、手順 4 の登録が必要です。

## GitHub との接続

**使うとき**: `cicd` を使う Azure の環境を deploy する前に、1 回。Azure DevOps の組織、プロジェクト、GitHub の接続、サービスプリンシパル、リソースプロバイダー、オブジェクト ID を準備します。作業はすべてブラウザで行います。

Azure DevOps は、同じメールアドレスを **2 つのアカウント**として扱います。個人の Microsoft アカウントと、Microsoft Entra のテナント（「既定のディレクトリ」）のメンバーです。組織は個人のアカウントで作り、その後テナントに接続します。接続した後は、テナントのメンバーとして組織を開きます。

| 画面 | URL | 内容 |
|---|---|---|
| プロフィールと組織の一覧 | `https://aex.dev.azure.com` | プロフィール、**Microsoft account** とテナントを切り替えるドロップダウン、そのアカウントの組織の一覧 |
| 組織 | `https://dev.azure.com/$ADO_ORG` | プロジェクトの一覧と、**Organization settings**（左下） |
| プロジェクト | `https://dev.azure.com/$ADO_ORG/$ADO_PROJECT` | プロジェクトと、**Project settings**（左下。**Organization settings** とは別のページ） |

### 基本のコマンド

1. 名前をシェルに設定します（後で [設定ファイルを書く](../getting-started.ja.md#設定ファイルを書く) で、同じ値を書きます）。
   ```bash
   # アプリのリポジトリ
   GITHUB_OWNER=Otazoman
   GITHUB_REPO=multipleclouds-api-app
   FRONTEND_REPO=multipleclouds-frontend-app   # frontendCicd を使うときだけ（owner は $GITHUB_OWNER）
   # Azure DevOps
   ADO_ORG=otazoman-multicloud
   ADO_PROJECT=multicloud-api
   ```
2. Azure ポータルで、自分のアカウントがテナントの **メンバー** であることを確認します。**Microsoft Entra ID** → **ユーザー** で **ユーザーの種類** が **メンバー** であること（ゲストでは組織を接続できません）。
3. 組織を作ります。<https://aex.dev.azure.com> を開き、Azure ポータルと**同じアカウント**でサインインします（Azure ポータルからは **Azure DevOps organizations** → **My Azure DevOps Organizations**）。**Create new organization** → **Continue** を選び、名前に `$ADO_ORG`、地域（例: East Asia）を選んで **Continue** を選びます。Azure のサブスクリプションは不要です。
4. プロジェクトを作ります。**Create a project to get started** で、Project name に `$ADO_PROJECT` を入れ、**Visibility** は **Private** のまま **Create project** を選びます。
5. 組織をテナントに接続します。組織名（`$ADO_ORG`）→ **Organization settings** → **Microsoft Entra** を開き、**Connect directory** → テナント → **Connect** を選びます。求められたら **Sign out** を選びます。組織の中身は消えません。
6. テナントのメンバーとして組織を開きます。`https://dev.azure.com/$ADO_ORG` を**直接**開き、同じメールアドレスでサインインします（「職場または学校アカウント」を選びます）。画面に `$ADO_PROJECT` が表示され、**Organization settings** → **Microsoft Entra** にテナント名が出ることを確認します。URL をブックマークし、<https://aex.dev.azure.com> の一覧が空でも、組織を作り直さないでください。
7. プロジェクトから GitHub に接続します。`https://dev.azure.com/$ADO_ORG/$ADO_PROJECT` → **Project settings** → **Boards** → **GitHub connections** → **New connection** → **GitHub** を選び、`$GITHUB_OWNER` で GitHub にサインインして承認します。App の対象は **Only select repositories** → `$GITHUB_REPO`（`frontendCicd` を使うなら `$FRONTEND_REPO` も）にし、Azure DevOps 側でも同じリポジトリを選んで保存します。
   <https://github.com/apps/azure-pipelines> から始めないでください（**Setup your Azure Pipelines project** の画面が開きます。[エラーが出た場合](#エラーが出た場合-1) を参照）。
8. パイプラインが使うサービス接続を確認します。**Project settings** → **Pipelines** → **Service connections** で、`github.com_$GITHUB_OWNER`（例: `github.com_Otazoman`）という、種類が **GitHub — using azure pipelines app** の接続があることを確かめます。この名前を cdktn の設定に使います。`frontendCicd` を使うなら、この接続の GitHub App（Azure Pipelines）の **Repository access** にも `$FRONTEND_REPO` を加えます（GitHub の **Settings** → **Applications** → **Installed GitHub Apps** → **Azure Pipelines** → **Configure**）。CLI で確認する場合（`az login` でテナントのメンバーとしてサインインして）:
   ```bash
   az devops service-endpoint list --organization "https://dev.azure.com/$ADO_ORG" \
     --project "$ADO_PROJECT" \
     --query "[].{name:name, type:type, auth:authorization.scheme}" --output table
   ```
9. cdktn を実行するサービスプリンシパルを組織に追加します。ビルドのエージェントプール（Managed DevOps Pool）は作成時に組織に登録されるため、cdktn の ID（`ARM_CLIENT_ID`）が次の権限を持つメンバーである必要があります。
   1. 表示名を調べます（ホスト、先に `az login`。値は表示されません）。
      ```bash
      cd <リポジトリの直下>
      ARM_CLIENT_ID="$(grep '^ARM_CLIENT_ID=' .env.<環境名> | cut -d= -f2- | tr -d "\"'")"
      az ad sp show --id "$ARM_CLIENT_ID" --query displayName --output tsv
      unset ARM_CLIENT_ID
      ```
   2. `https://dev.azure.com/$ADO_ORG` → **Organization settings** → **Users** → **Add users** で、**Users or Service Principals** に表示名、**Access level** に **Basic**、**Add to projects** に `$ADO_PROJECT`、**Azure DevOps Groups** に **Project Administrators** を指定して **Add** を選びます。
   3. **Organization settings** → **Pipelines** → **Agent pools** → **Security** → **Add** で、サービスプリンシパルにロール **Administrator** を付けます。
   4. **Project settings** → **Service connections** → `github.com_$GITHUB_OWNER` → **⋮** → **Security** → **User permissions**（**Project** タブ）→ **Add** で、サービスプリンシパルにロール **Administrator** を付けます（パイプラインにこの接続の利用を許可するため）。**Pipeline permissions** はそのままにします。
10. リソースプロバイダーを登録します。サブスクリプションごとに 1 回、Azure の CI/CD を初めて deploy する前に行います（Azure CLI を、あなたのアカウントでサインインして実行します。Cloud Shell でも可）。
    ```bash
    az provider register --namespace Microsoft.DevOpsInfrastructure
    az provider register --namespace Microsoft.DevCenter
    for ns in Microsoft.DevOpsInfrastructure Microsoft.DevCenter; do
      until [ "$(az provider show --namespace "$ns" --query registrationState -o tsv 2>/dev/null)" = "Registered" ]; do
        echo "$ns: waiting..."; sleep 30
      done
      echo "$ns: Registered"
    done
    ```
    成功: 両方が `Registered` と表示される。登録には数分から 15 分ほどかかります。
11. サービスプリンシパル **DevOpsInfrastructure** のオブジェクト ID を `.env.<環境名>` に書きます。テナントごとに 1 回です（同じテナントの環境は同じ値）。手順 10 の後、次のコマンドで表示します（ホスト）。何も表示されないときは、数分待ってからもう一度実行します。
    ```bash
    az ad sp list --display-name DevOpsInfrastructure --query "[0].id" -o tsv
    ```
    表示された値を `.env.<環境名>` に `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID=<オブジェクト ID>` として追加します。コンテナを起動済みなら、[環境ファイルを作りコンテナを起動する](../getting-started.ja.md#環境ファイルを作りコンテナを起動する) の後から値を足す方法で渡します。
12. アプリのリポジトリに `azure-pipelines.yml`（ビルド、ACR への push、`az containerapp update`）を追加します。パイプライン、その変数と利用許可は cdktn が作ります。パイプラインは `cicdTrigger.branches` への push で起動します。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| 「Setup your Azure Pipelines project」の画面が開く | GitHub の `azure-pipelines` の App から始めた。この画面は新しい組織を作るためのもの | **Continue** を押さずに閉じ、手順 7 の Azure DevOps の画面から接続する |
| 手順 8 で `github.com_$GITHUB_OWNER` が一覧にない | サービス接続がない | **Pipelines** → **Create Pipeline** → **GitHub** で `$GITHUB_REPO` を選び、App を承認する。**Configure your pipeline** の画面は保存せずに閉じる（パイプラインは cdktn が作る） |
| 初回の deploy で Azure の CI/CD の権限が足りないと表示される | サービスプリンシパルの権限が足りない | 手順 9 の 3 と 4 の権限を確かめ、足りない権限を付けてから、もう一度 deploy する |
| Managed DevOps Pool の作成が失敗する | `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` がない、または権限がない | 手順 11 を行い、`.env.<環境名>` に書く |

### 補足

- 手順 9 の 3 と 4 は、必要と見込まれる最小限の権限です。
- サービスプリンシパルは、Managed DevOps Pool がエージェントを VNet に接続するために使います。VNet に対する閲覧者とネットワーク共同作成者の権限は、cdktn がプールを作る前に自動で付けます。
- フロントエンドの Azure の接続（Azure DevOps のサービス接続 `frontend-deploy`、ワークロード ID フェデレーション）は cdktn が作ります。手作業は不要です。
- 組織、プロジェクト、サービス接続の名前は、[設定ファイルを書く](../getting-started.ja.md#設定ファイルを書く) の `organization`、`project`、`githubServiceConnectionName` に書きます。

## 権限の一覧

cdktn の ID（`ARM_CLIENT_ID`）が割り当てるロールと、その使われる場所です。ロールを割り当てる権限（所有者かユーザー アクセス管理者）が必要です。

| 対象 | ロール | 使われる場所 |
|---|---|---|
| Key Vault（Azure Database と一緒に作られる） | Key Vault に対する `Key Vault Secrets Officer` | 秘密の値（DB のパスワードなど） |
| フロントエンドの Key Vault（`LETS_ENCRYPT` のときだけ。`src/config/frontend/azure/keyvault.ts`） | cdktn の ID に `Key Vault Secrets Officer`（construct が追加）。ゲートウェイの ID に `Key Vault Secrets User` | 証明書 |
| 証明書の更新ジョブ（`src/constructs/container/azurecertjob.ts`） | 公開ゾーンへの `DNS Zone Contributor`、Key Vault への `Key Vault Certificates Officer` | Let's Encrypt の更新（`src/stacks/frontend/azure/staticsites.ts`） |
| CI/CD（ビルドのエージェント） | ACR に対する `AcrPush`、デプロイ先の Container Apps に対する共同作成者 | イメージの push と更新 |
| CI/CD（Container Apps） | ACR に対する `AcrPull` | イメージの取得 |
| CI/CD（DevOpsInfrastructure） | VNet に対する閲覧者とネットワーク共同作成者 | エージェントの VNet への接続（手順 9 の後、cdktn が自動で付ける） |
