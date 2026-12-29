# Google Cloud の準備

[English](google.md) · [はじめに](../getting-started.ja.md)

## 準備する

**使うとき**: Google Cloud を使う環境を deploy する前に、プロジェクトごとに 1 回。

### 基本のコマンド

1. 使う機能の API を有効にします。API の一覧は [権限の一覧](#権限の一覧) を見てください。
   ```bash
   PROJECT=your-project-id
   USER_EMAIL=you@example.com

   gcloud config set project "$PROJECT"
   gcloud services enable run.googleapis.com iam.googleapis.com \
     artifactregistry.googleapis.com cloudbuild.googleapis.com \
     cloudscheduler.googleapis.com

   gcloud projects add-iam-policy-binding "$PROJECT" \
     --member="user:${USER_EMAIL}" --role="roles/run.admin"
   ```
2. cdktn が使うサービスアカウントに、IAM ポリシーを変更するロールを付けます。プロジェクトの所有者が行います。編集者のロールにはこの権限がありません。
   ```bash
   CDKTN_SA=<cdktn が使うサービスアカウントのメールアドレス>   # キーの client_email
   for role in roles/resourcemanager.projectIamAdmin roles/artifactregistry.admin roles/iam.serviceAccountAdmin \
               roles/secretmanager.admin; do
     gcloud projects add-iam-policy-binding "$PROJECT" \
       --member="serviceAccount:$CDKTN_SA" --role="$role" --condition=None
   done
   ```
3. 付いたロールを表示して確かめます。4 つのロールが表示されれば成功です。
   ```bash
   gcloud projects get-iam-policy "$PROJECT" --flatten="bindings[].members" \
     --filter="bindings.members:serviceAccount:$CDKTN_SA" --format="value(bindings.role)"
   ```
4. Cloud SQL を使う場合は、cdktn のサービスアカウントに **Network Administrator**（ネットワーク管理者）のロールも付けます。WAF を使う場合は、[権限の一覧](#権限の一覧) の Cloud Armor の権限を付けます。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `Cloud Scheduler API has not been used in project ... or it is disabled` | 変更履歴の削除ジョブの API が無効 | `cloudscheduler.googleapis.com` を有効にする |
| `setIamPolicy ... denied` / `Policy update access denied` / `Permission 'secretmanager.secrets.setIamPolicy' denied` | cdktn のサービスアカウントに IAM ポリシーを変える権限がない | 手順 2 のロールを、プロジェクトの所有者が付ける |
| `Required 'compute.regionSecurityPolicies.create' permission` | API の WAF の権限がない | [権限の一覧](#権限の一覧) の Cloud Armor の権限を付ける |

### 補足

- 権限の変更が反映されるまで、数分かかることがあります。
- `roles/resourcemanager.projectIamAdmin` は、プロジェクトのどの IAM の設定も変更できる強い権限です。cdktn のサービスアカウントにだけ付けてください。
- `CDKTN_SA` は、`GOOGLE_CLOUD_KEYFILE_JSON` が指すキーの `client_email` です。App Engine の既定のサービスアカウント（`<プロジェクト>@appspot.gserviceaccount.com`）と取り違えないでください。
- 誤って別のアカウントに付けた場合は、`gcloud projects remove-iam-policy-binding` で、同じ `--member`、`--role`、`--condition=None` を指定して外します。

## GitHub との接続

**使うとき**: `cicd` を使う Google Cloud の環境を deploy する前に、1 回。Cloud Build の接続はブラウザで承認します。

### 基本のコマンド

1. 名前をシェルに設定します（後で [設定ファイルを書く](../getting-started.ja.md#設定ファイルを書く) で、同じ値を書きます）。
   ```bash
   # アプリのリポジトリ
   GITHUB_OWNER=Otazoman
   GITHUB_REPO=multipleclouds-api-app
   FRONTEND_REPO=multipleclouds-frontend-app   # frontendCicd を使うときだけ（owner は $GITHUB_OWNER）
   # Google Cloud
   GCP_PROJECT=your-project-id
   GCP_REGION=asia-northeast1
   GCP_CONNECTION_NAME=multicloud-github
   ```
2. API を有効にします（ホスト）。有効にした直後は、次の手順が数分失敗することがあります。
   ```bash
   gcloud services enable cloudbuild.googleapis.com secretmanager.googleapis.com \
     --project="$GCP_PROJECT"
   ```
3. Cloud Build のサービスエージェントが、GitHub のトークンを Secret Manager に保存できるようにします（プロジェクトごとに 1 回）。
   ```bash
   GCP_PROJECT_NUMBER="$(gcloud projects describe "$GCP_PROJECT" --format='value(projectNumber)')"
   gcloud projects add-iam-policy-binding "$GCP_PROJECT" \
     --member="serviceAccount:service-${GCP_PROJECT_NUMBER}@gcp-sa-cloudbuild.iam.gserviceaccount.com" \
     --role="roles/secretmanager.admin" --condition=None
   ```
4. 接続を作ります。コマンドがリンクを表示します。
   ```bash
   gcloud config set project "$GCP_PROJECT"
   gcloud builds connections create github "$GCP_CONNECTION_NAME" \
     --region="$GCP_REGION"
   ```
   成功: 出力の最後に `PENDING_USER_OAUTH` とリンクが表示される。接続は削除せず、次に進みます。
5. GitHub にサインインしたブラウザで、表示されたリンクを開き、**Cloud Build** の GitHub App を承認します。
6. App をインストールします。アカウント `$GITHUB_OWNER` を選び、**Only select repositories** → `$GITHUB_REPO`（`frontendCicd` を使うなら `$FRONTEND_REPO` も）→ **Install** を選びます。
7. 状態を確認します（ホスト）。`COMPLETE` と表示されれば完了です。
   ```bash
   gcloud builds connections describe "$GCP_CONNECTION_NAME" \
     --region="$GCP_REGION" --format="value(installationState.stage)"
   ```

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `Permission 'secretmanager.secrets.create' denied` | 手順 3 のロールが条件付きで付いている | 手順 3 を `--condition=None` で行う。誤った条件付きの付与は、同じ `--member` と `--role` で `gcloud projects remove-iam-policy-binding` を使って外す |
| 手順 4 が「すでに存在する」と表示する | 前回の失敗した接続が残っている | 失敗したときだけ、`gcloud builds connections delete "$GCP_CONNECTION_NAME" --region="$GCP_REGION"` で削除してから、手順 4 をもう一度行う |
| `installationState.stage` が `PENDING_USER_OAUTH` | 手順 5 が終わっていない | 手順 4 のリンクを開く |
| `installationState.stage` が `PENDING_INSTALL_APP` | 承認は済んだが、App がリポジトリにインストールされていない | GitHub の **Settings** → **Applications** → **Installed GitHub Apps** → **Google Cloud Build** → **Configure** で、**Repository access** に `$GITHUB_REPO`（`frontendCicd` を使うなら `$FRONTEND_REPO` も）を加えて **Save**。残りのリンクは `gcloud builds connections describe "$GCP_CONNECTION_NAME" --region="$GCP_REGION" --format="value(installationState.actionUri)"` で表示する |

### 補足

- 最初からやり直すときは、接続を削除し、**Installed GitHub Apps** で **Google Cloud Build** をアンインストールし、**Authorized GitHub Apps** で取り消します。その後、手順 4 から行います。
- 手順 5 の画面では、ロボット用のアカウントが勧められますが、個人アカウントのリポジトリならそのアカウントで問題ありません。
- `frontendCicd` を有効にしたクラウドは、同じ接続（`multicloud-github`、リージョンは `src/config/shared/google/common.ts` の `LOCATION`）を使います。そのため、フロントエンドのリポジトリも同じ App の対象に入れます。新しい接続は作りません。
- 接続の名前は、[設定ファイルを書く](../getting-started.ja.md#設定ファイルを書く) の `githubTrigger.connectionName` に書きます。接続は `cloudbuildPrivatePool.location` と同じリージョン（`$GCP_REGION`）に作ります。

## 権限の一覧

### 機能と API

| 機能 | API |
|---|---|
| Cloud SQL | Cloud Resource Manager API、Cloud SQL Admin API、Service Networking API |
| Cloud Run | Cloud Run Admin API、IAM API、Artifact Registry API、Cloud Build API、Serverless VPC Access API、Cloud Filestore API |
| Filestore | Cloud Filestore API |
| Secret Manager（Cloud SQL と一緒に使う） | Secret Manager API |
| 変更履歴の削除ジョブ（`apiContainerConfig.journalPrune.enabled`） | Cloud Scheduler API、Cloud Run Admin API |
| `managedSsl.mode: "CERTIFICATE_MANAGER"` の HTTPS のロードバランサー | Certificate Manager API（`certificatemanager.googleapis.com`） |
| 静的サイト（`src/config/frontend/google/`） | Compute Engine API（`compute.googleapis.com`）、Cloud DNS API（`dns.googleapis.com`）、Cloud Storage API（`storage.googleapis.com`）。`CERTIFICATE_MANAGER` を使うサイトは Certificate Manager API も |
| CI/CD | Cloud Build API、Secret Manager API（GitHub との接続）、Artifact Registry API、Cloud Run Admin API、IAM API、Service Networking API（プライベートプールがプライベート サービス アクセスを使うため） |

### サービスアカウントのロール

| ロール | 使われる場所 |
|---|---|
| `roles/resourcemanager.projectIamAdmin` | プロジェクトの IAM の設定（cdktn のサービスアカウントだけに付ける） |
| `roles/artifactregistry.admin` | Artifact Registry |
| `roles/iam.serviceAccountAdmin` | サービスアカウントの管理 |
| `roles/secretmanager.admin` | Secret Manager（API の DB のパスワードと、GitHub との接続） |

### WAF の権限（Cloud Armor）

- **API の WAF**（`api.google.enabled`）: リージョナルなセキュリティポリシーのため、`compute.regionSecurityPolicies.*`（作成、更新、取得、削除、使用）が必要です。例えば `roles/compute.securityAdmin` に含まれます。最初の deploy の前に、Google の IAM のリファレンスで、そのロールの権限一覧を確かめてください。Compute Engine API が有効である必要があります。
- **フロントエンドの WAF**（`frontend.google.enabled`）: グローバルなセキュリティポリシーのため、`compute.securityPolicies.*`（作成、更新、取得、削除、使用）が必要です。例えば `roles/compute.securityAdmin` に含まれます。フロントエンドの WAF が ON のときだけ必要です。
