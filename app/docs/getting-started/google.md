# Google Cloud

[日本語](google.ja.md) · [Getting started](../getting-started.md)

## Prepare the project

**When**: Before you deploy an environment that uses Google Cloud. Once per project.

### Basic commands

1. Enable the APIs for the features you use. See [Permissions](#permissions) for the APIs.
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
2. The project owner grants the service account used by cdktn the roles that change IAM policies. The Editor role does not have this permission.
   ```bash
   CDKTN_SA=<email of the service account used by cdktn>   # client_email of its key
   for role in roles/resourcemanager.projectIamAdmin roles/artifactregistry.admin roles/iam.serviceAccountAdmin \
               roles/secretmanager.admin; do
     gcloud projects add-iam-policy-binding "$PROJECT" \
       --member="serviceAccount:$CDKTN_SA" --role="$role" --condition=None
   done
   ```
3. Show the roles of the service account. The four roles are listed on success.
   ```bash
   gcloud projects get-iam-policy "$PROJECT" --flatten="bindings[].members" \
     --filter="bindings.members:serviceAccount:$CDKTN_SA" --format="value(bindings.role)"
   ```
4. For Cloud SQL, also grant the cdktn service account the **Network Administrator** role (the Editor role is not sufficient). For the WAF, grant the Cloud Armor permissions in [Permissions](#permissions).

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `Cloud Scheduler API has not been used in project ... or it is disabled` | The Cloud Scheduler API for the journal pruning job is disabled | Enable `cloudscheduler.googleapis.com` |
| `setIamPolicy ... denied` / `Policy update access denied` / `Permission 'secretmanager.secrets.setIamPolicy' denied` | The cdktn service account cannot change IAM policies | The project owner grants the roles of step 2 |
| `Required 'compute.regionSecurityPolicies.create' permission` | No permission for the API WAF | Grant the Cloud Armor permissions in [Permissions](#permissions) |

### Notes

- A change can take a few minutes to take effect.
- `roles/resourcemanager.projectIamAdmin` can change any IAM binding of the project. Grant it only to the cdktn service account.
- `CDKTN_SA` is the `client_email` of the key that `GOOGLE_CLOUD_KEYFILE_JSON` points to. Do not confuse it with the App Engine default service account (`<project>@appspot.gserviceaccount.com`).
- If the roles were granted to another account by mistake, remove them with `gcloud projects remove-iam-policy-binding` and the same `--member`, `--role` and `--condition=None`.

## Connect to GitHub

**When**: Before you deploy a Google Cloud environment that uses `cicd`. Once. The Cloud Build connection is approved in a browser.

### Basic commands

1. Set the names in your shell. Write the same values in [Write the settings](../getting-started.md#write-the-settings) later.
   ```bash
   # Application repository
   GITHUB_OWNER=Otazoman
   GITHUB_REPO=multipleclouds-api-app
   FRONTEND_REPO=multipleclouds-frontend-app   # only for frontendCicd (owner is $GITHUB_OWNER)
   # Google Cloud
   GCP_PROJECT=your-project-id
   GCP_REGION=asia-northeast1
   GCP_CONNECTION_NAME=multicloud-github
   ```
2. Enable the APIs (host). A newly enabled API can take a few minutes before the next steps succeed.
   ```bash
   gcloud services enable cloudbuild.googleapis.com secretmanager.googleapis.com \
     --project="$GCP_PROJECT"
   ```
3. Allow the Cloud Build service agent to store the GitHub token in Secret Manager (once per project).
   ```bash
   GCP_PROJECT_NUMBER="$(gcloud projects describe "$GCP_PROJECT" --format='value(projectNumber)')"
   gcloud projects add-iam-policy-binding "$GCP_PROJECT" \
     --member="serviceAccount:service-${GCP_PROJECT_NUMBER}@gcp-sa-cloudbuild.iam.gserviceaccount.com" \
     --role="roles/secretmanager.admin" --condition=None
   ```
4. Create the connection. The command prints a link.
   ```bash
   gcloud config set project "$GCP_PROJECT"
   gcloud builds connections create github "$GCP_CONNECTION_NAME" \
     --region="$GCP_REGION"
   ```
   Success: the output ends with `PENDING_USER_OAUTH` and a link. Do not delete the connection; go on to the next step.
5. In the browser, signed in to GitHub, open the link and authorize the **Cloud Build** GitHub App.
6. Install the app. Choose the account `$GITHUB_OWNER`, then **Only select repositories** → `$GITHUB_REPO` (and `$FRONTEND_REPO` if you use `frontendCicd`) → **Install**.
7. Check the state (host). It shows `COMPLETE` when the connection is ready.
   ```bash
   gcloud builds connections describe "$GCP_CONNECTION_NAME" \
     --region="$GCP_REGION" --format="value(installationState.stage)"
   ```

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `Permission 'secretmanager.secrets.create' denied` | The role of step 3 was granted with a condition | Redo step 3 with `--condition=None`. Remove a wrong conditional binding with `gcloud projects remove-iam-policy-binding` and the same `--member` and `--role` |
| Step 4 reports that the connection already exists | A failed connection from an earlier attempt remains | Only if that attempt failed: delete it with `gcloud builds connections delete "$GCP_CONNECTION_NAME" --region="$GCP_REGION"`, then run step 4 again |
| `installationState.stage` is `PENDING_USER_OAUTH` | Step 5 is not done | Open the link of step 4 |
| `installationState.stage` is `PENDING_INSTALL_APP` | The authorization is done, but the app is not installed for the repository | In GitHub, open **Settings** → **Applications** → **Installed GitHub Apps** → **Google Cloud Build** → **Configure**, add `$GITHUB_REPO` (and `$FRONTEND_REPO` if you use `frontendCicd`) under **Repository access**, and **Save**. Get the remaining link with `gcloud builds connections describe "$GCP_CONNECTION_NAME" --region="$GCP_REGION" --format="value(installationState.actionUri)"` |

### Notes

- To start over, delete the connection, uninstall **Google Cloud Build** under **Installed GitHub Apps**, revoke it under **Authorized GitHub Apps**, and then start from step 4.
- In step 5, GitHub suggests a robot account. For a repository of a personal account, that account is fine.
- A cloud with `frontendCicd` on uses the same connection (`multicloud-github`, region `LOCATION` in `src/config/shared/google/common.ts`), so the frontend repository must be in the access of the same app. No new connection is created.
- Write the connection name in `githubTrigger.connectionName` in [Write the settings](../getting-started.md#write-the-settings). The connection must be in the region of `cloudbuildPrivatePool.location` (`$GCP_REGION`).

## Permissions

### Features and APIs

| Feature | APIs |
|---|---|
| Cloud SQL | Cloud Resource Manager API, Cloud SQL Admin API, Service Networking API |
| Cloud Run | Cloud Run Admin API, IAM API, Artifact Registry API, Cloud Build API, Serverless VPC Access API, Cloud Filestore API |
| Filestore | Cloud Filestore API |
| Secret Manager (with Cloud SQL) | Secret Manager API |
| Journal pruning job (`apiContainerConfig.journalPrune.enabled`) | Cloud Scheduler API, Cloud Run Admin API |
| HTTPS load balancer with `managedSsl.mode: "CERTIFICATE_MANAGER"` | Certificate Manager API (`certificatemanager.googleapis.com`) |
| Static sites (`src/config/frontend/google/`) | Compute Engine API (`compute.googleapis.com`), Cloud DNS API (`dns.googleapis.com`), Cloud Storage API (`storage.googleapis.com`), and Certificate Manager API when a site uses `CERTIFICATE_MANAGER` |
| CI/CD | Cloud Build API, Secret Manager API (GitHub connection), Artifact Registry API, Cloud Run Admin API, IAM API, Service Networking API (the private pool uses Private Service Access) |

### Service account roles

| Role | Used by |
|---|---|
| `roles/resourcemanager.projectIamAdmin` | Project IAM settings (grant only to the cdktn service account) |
| `roles/artifactregistry.admin` | Artifact Registry |
| `roles/iam.serviceAccountAdmin` | Service accounts |
| `roles/secretmanager.admin` | Secret Manager (the API's database password, and the GitHub connection) |

### Cloud Armor permissions (WAF)

- **API WAF** (`api.google.enabled`): the policy is regional, so the service account needs `compute.regionSecurityPolicies.*` (create, update, get, delete, use). For example, `roles/compute.securityAdmin` contains them. Before the first deploy, check the permission list of the role in Google's IAM reference. The Compute Engine API must be enabled.
- **Frontend WAF** (`frontend.google.enabled`): the policy is global, so the service account needs `compute.securityPolicies.*` (create, update, get, delete, use). For example, `roles/compute.securityAdmin` contains them. Needed only when the frontend WAF is on.
