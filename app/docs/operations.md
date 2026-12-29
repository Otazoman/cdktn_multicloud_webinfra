# Operations

[日本語](operations.ja.md)

Find the task in the table, then follow its steps.

## Find the task

| I want to | Go to |
|---|---|
| Open the shell for the work | [Before you start](#before-you-start-open-the-shell) |
| Prepare the Azure subscription (once) | [Prepare the subscription](getting-started/azure.md#prepare-the-subscription) |
| Build an environment | [Build an environment](#build-an-environment) |
| Build a cluster without the private DNS | [A cluster without the private DNS](#a-cluster-without-the-private-dns) |
| Turn on the frontend CI/CD | [Frontend CI/CD](#frontend-cicd-optional) |
| Apply a change | [Apply a change](#apply-a-change) |
| Remove an environment | [Remove an environment](#remove-an-environment) |
| Build again after a removal | [Build again after a removal](#build-again-after-a-removal) |
| Set or change the database passwords | [Set or change the database passwords](#set-or-change-the-database-passwords) |
| Update the cloud CLIs | [Update the cloud CLIs](#update-the-cloud-clis) |
| Set or change `ORIGIN_VERIFY_TOKEN` | [Set or change ORIGIN_VERIFY_TOKEN](#set-or-change-origin_verify_token) |
| Set or change `SESSION_SECRET` or `ALLOWED_ORIGIN` | [Set or change SESSION_SECRET and ALLOWED_ORIGIN](#set-or-change-session_secret-and-allowed_origin) |
| Switch the WAF or the rate limits | [Switch the WAF and rate limits](#switch-the-waf-and-rate-limits) |
| Find out why the WAF blocks a normal request | [When the WAF blocks a normal request](#when-the-waf-blocks-a-normal-request) |
| Handle an alert | [When an alert arrives](#when-an-alert-arrives) |
| Switch over when the primary is down | [When the primary node stops (forced switchover)](#when-the-primary-node-stops-forced-switchover) |
| Check or renew a certificate | [Certificates](#certificates) |
| Find a known error by its message | [Known errors](#known-errors) |
| Check the known limits | [Known limits](#known-limits) |
| Look up log, autoscaling or log archive settings | [configuration/common.md](configuration/common.md#logs) |

## Before you start: open the shell

**When**: Before every `cdktn` command, and after you change a value in `.env.<env>`. The examples use `dev`.

### Basic commands

1. (Host, repository root) Start the container if it is not running:
   ```bash
   DEPLOY_ENV=dev docker compose -p cdktn-dev up -d
   ```
   Success: `docker compose -p cdktn-dev ps` shows `cdktn-webinfra` as running.
2. (Host, repository root) Read the two values from `.env.dev` into the host shell. They are not printed:
   ```bash
   export ORIGIN_VERIFY_TOKEN="$(grep '^ORIGIN_VERIFY_TOKEN=' .env.dev | cut -d= -f2- | tr -d "\"'")"
   export SESSION_SECRET="$(grep '^SESSION_SECRET=' .env.dev | cut -d= -f2- | tr -d "\"'")"
   ```
3. (Host) Open a shell in the container and pass the two values:
   ```bash
   docker exec -it -e ORIGIN_VERIFY_TOKEN -e SESSION_SECRET cdktn-dev-cdktn-webinfra-1 bash
   ```
4. (cdktn container) Check the environment and the value lengths. The values are not printed:
   ```bash
   cd /app
   echo "$DEPLOY_ENV ${#ORIGIN_VERIFY_TOKEN} ${#SESSION_SECRET}"
   ```
   Success: `dev 64 64`.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| Step 4 shows a length of `0` | The shell was opened without the values | Repeat steps 2 and 3 on the host |
| `cdktn diff` plans to remove the header check and the session key | The shell has no values | Do not deploy. Repeat steps 2 and 3 |
| Synth stops; `DEPLOY_ENV` is unset or unknown | The container was started with a wrong environment | Start it with a valid `DEPLOY_ENV` (step 1). Names: [configuration/common.md](configuration/common.md#environments) |

### Notes

- The container reads `.env.<env>` only at start. After a change, repeat steps 2 to 4. The container need not be recreated.
- Run every `cdktn` command from this shell, and only one environment at a time. The containers share `app/` and `cdktf.out/`.
- Credentials and the `.env` files: [getting-started.md](getting-started.md#create-the-environment-file-and-start-the-container).

| Stack | Contents | State file (`state/<env>/`) |
|---|---|---|
| `base` | Public DNS zones and their NS records in the parent zone | `base.tfstate` |
| `backend` | Networks, databases, platforms, load balancers, DNS records, private DNS | `backend.tfstate` |
| `frontend` | Frontend sites, public names, certificates and their monitoring | `frontend.tfstate` |

`backend` and `frontend` find the zones by name, so `base` is deployed first and destroyed last. `build-stage.json` and `parent-dns.json` are in the same directory. State files contain secrets in plain text. Keep them on the work machine.

## Build an environment

**When**: The first build of an environment, or a build after a destroy. After a destroy, first see [Build again after a removal](#build-again-after-a-removal).

### Basic commands

1. **Prepare once**: follow [getting-started.md](getting-started.md) (cloud permissions, APIs, `.env.dev`), [getting-started/dns.md](getting-started/dns.md) (delegation of the public zone) and, for Azure, [getting-started/azure.md](getting-started/azure.md).
2. (cdktn container) Check the build stage. It must be `1`. If not, run `npm run build-stage -- 1`:
   ```bash
   npm run build-stage
   ```
3. (cdktn container) Deploy `base` first. The other stacks cannot be planned before it exists:
   ```bash
   cdktn diff base
   cdktn deploy base
   ```
4. (cdktn container) Plan and deploy all three stacks:
   ```bash
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
   Success: the deploy ends without errors and prints the outputs, including `cluster-setup-hosts`.
5. **Set the database passwords** on every cloud. See [Set or change the database passwords](#set-or-change-the-database-passwords). Success: `Done` on each cloud.
6. (cdktn container) Set stage 2, then plan and deploy. Without the private DNS, see [A cluster without the private DNS](#a-cluster-without-the-private-dns):
   ```bash
   npm run build-stage -- 2
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
7. (VM signed in to the clouds) Set up the databases and the first user. Application repository, getting-started, "Set up a cluster" and "First user":
   - Cluster: `scripts/cluster-setup.sh <cloud>` on one VM.
   - One cloud alone: `scripts/node-setup.sh <cloud>` on that cloud's VM.

   If no user exists, the script asks for the first user (Node.js 24 needed).
8. (VM signed in to the three CLIs) Deploy the API and the frontend (application repository, getting-started, "Deploy the API"):
   ```bash
   scripts/run-pipelines.sh
   ```
   Success: the pipelines run on `dev`, and one result table is printed. If that fails, see [Start the pipelines by hand](#start-the-pipelines-by-hand).
9. (cdktn container) Only after step 8 succeeded, set stage 3, then plan and deploy:
   ```bash
   npm run build-stage -- 3
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
   Success: output `api-health-urls` lists a health check URL per load balancer (`cdktn output` shows it again). On AWS the URL returns 403 without the header. Check with `curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" <URL>`.

Later API releases need no `cdktn deploy`. The stage stays 3.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `cdktn diff backend` or `diff frontend` cannot find the zone | `base` is not deployed | Run step 3 |
| An Azure Container App does not start | Stage 2 was set before the Key Vault secret existed | Set `db-api-password` (step 5), then step 6 |
| `/readyz` health checks fail after stage 3 | The API is not deployed. The placeholder image answers only `/` | Set stage 2 again, finish step 8, then step 9 |
| `OAuthProviderException` from CodeBuild in the first deploy (AWS) | Temporary | Run `cdktn deploy base backend frontend` again |
| Google site HTTPS fails right after the first deploy | The certificate is not active yet | Wait. See the certificate notes in [configuration/frontend.md](configuration/frontend.md) |

### Notes

- Three deploys are needed, because two settings can be turned on only after work outside cdktn. The stage is kept in `state/<env>/build-stage.json`. Without the file it is 1. `npm run before-destroy` sets it back to 1.

| Stage | Set at | Turns on | Why not earlier |
|---|---|---|---|
| 1 | Step 2 | Nothing. `azureSecretReady`, `readinessProbe` and the jobs are off | — |
| 2 | Step 6 | `azureSecretReady`: the Azure Container App reads the Key Vault secret | The secret can be set only after the first deploy created the vault |
| 3 | Step 9 | `readinessProbe` (`/readyz`), the journal pruning and replication check jobs, `api-errors`, the uptime checks | The placeholder images answer only `/`. Only `readinessProbe` strictly needs stage 3 |

- The ALB DNS names and the Cloud SQL IP change with every build. Read the current values from `cdktn output` (`api-health-urls`); do not keep them.
- The frontend does not use the stages. Deploy it the same way at every stage.
- An environment built with an older layout is not migrated. Destroy it with the previous version first.

## A cluster without the private DNS

**When**: The cluster is built with `hostZones` off, to save cost. It replaces the database address part of step 6 in [Build an environment](#build-an-environment).

### Basic commands

1. (Terminal signed in to Azure, such as Cloud Shell) After the first deploy, read the private IP of the Azure database:
   ```bash
   az network private-dns record-set a list -g rg_multicloud \
     --zone-name privatelink.postgres.database.azure.com \
     --query '[].aRecords[0].ipv4Address' -o tsv
   ```
2. (cdktn container) Record the IP at stage 2, then plan and deploy:
   ```bash
   npm run build-stage -- 2 --azure-db-ip <IP>
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
3. (cdktn container) Read the database addresses (output `cluster-setup-hosts`):
   ```bash
   cdktn output
   ```
4. (VM) In step 7 of [Build an environment](#build-an-environment), put that line before the command:
   ```bash
   NODE_AWS_HOST=... NODE_GOOGLE_HOST=... NODE_AZURE_HOST=... scripts/cluster-setup.sh aws
   ```

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| The APIs log connection errors, and replication from Azure stops | The Azure database IP changed (for example after an HA failover). Nothing detects it | Record the new IP (`npm run build-stage -- <stage> --azure-db-ip <IP>`), run `cdktn deploy base backend frontend`, then run `scripts/cluster-setup.sh` again with the new line from step 3 |

### Notes

- Without the private DNS: AWS uses the Aurora cluster endpoint, Google Cloud the Cloud SQL private IP, and Azure the IP recorded here (cdktn cannot look it up). The IP is read at every synthesis; `npm run before-destroy` clears it.
- In dev, the Azure database usually has `10.2.32.4`, and `10.2.32.5` after an HA failover.

## Frontend CI/CD (optional)

**When**: Each cloud should build its site and upload it on every push to the environment's branch of `Otazoman/multipleclouds-frontend-app`. Off by default (`frontendCicd` in `src/config/commonsettings.ts`).

### Basic commands

1. Check that the connections the backend uses also cover the frontend repository (AWS CodeConnections `multicloud-github`, Google Cloud Build `multicloud-github`, the Azure DevOps GitHub service connection). No new connection is needed.
2. Set `frontendCicd: true` in `src/config/commonsettings.ts` for each cloud that builds its site.
3. (cdktn container) Plan and deploy the frontend:
   ```bash
   CDKTN_STACKS=base,frontend cdktn diff frontend
   CDKTN_STACKS=base,frontend cdktn deploy base frontend
   ```
4. Run each pipeline once by hand. Until then the site is empty. See [Start the pipelines by hand](#start-the-pipelines-by-hand).

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| The Azure site returns 502 through the Application Gateway | No content is uploaded before the first build | Run the frontend pipeline (step 4) |

### Notes

- Details: [configuration/frontend.md](configuration/frontend.md), "CI/CD of the site".

## Apply a change

**When**: You changed a file under `src/config/`, in an environment that already exists.

### Basic commands

1. (cdktn container, shell from [Before you start](#before-you-start-open-the-shell)) Plan each stack you changed, one stack per command:
   ```bash
   cdktn diff backend
   cdktn diff frontend
   ```
2. (cdktn container) Deploy the changed stacks. Always include `base`; leave out a stack that did not change:
   ```bash
   cdktn deploy base backend frontend
   ```
3. Frontend only (it needs only `base`). Set `CDKTN_STACKS` on the command line:
   ```bash
   CDKTN_STACKS=base,frontend cdktn diff frontend
   CDKTN_STACKS=base,frontend cdktn deploy base frontend
   ```

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `dependant stacks are not included` | A single stack was run without the stacks it depends on | Add `--ignore-missing-stack-dependencies`, for example `cdktn deploy backend --ignore-missing-stack-dependencies` |
| The Azure frontend plan lists 3 in-place changes: `azuredevops_build_definition` (`path_filter`), `azurerm_container_app_environment` (`workload_profile`), `azurerm_container_app_job` (`workload_profile_name`) | Known and harmless. Always shown | Ignore these three. Check any other change |

### Notes

- `cdktn diff` takes one stack per command. A deploy always includes `base`.
- `CDKTN_STACKS` is set on the command line only, not in `.env.<env>`.
- Log settings, autoscaling and log archive: [configuration/common.md](configuration/common.md#logs). WAF: [Switch the WAF and rate limits](#switch-the-waf-and-rate-limits).

## Remove an environment

**When**: The environment is no longer needed.

### Basic commands

1. (cdktn container, shell from [Before you start](#before-you-start-open-the-shell)) Remove the parent-owned resources from the state. This sets the stage to 1. Nothing changes in the clouds:
   ```bash
   npm run before-destroy
   ```
   Success: `npm run build-stage` shows `1`.
2. If the case applies: empty the Cloud Storage buckets of Google static sites outside dev (their `forceDestroy` is off), and keep a copy of any Azure site content you need. The storage account is deleted with its content.
3. (cdktn container) Destroy. Frontend and backend first, then `base`:
   ```bash
   cdktn destroy frontend backend base
   ```
   Success: the command ends without errors. If it stops, see the table below.
4. Check that nothing is left (Azure):
   ```bash
   az resource list -g rg_multicloud -o table
   ```
   The resource group itself is not managed by cdktn.

### When one cloud has to wait

Some resources take 1 to 2 hours to release (the Google Cloud subnet). Terraform stops at the first error. Destroy the other clouds first:

1. (cdktn container) Destroy the Azure resources. The plan lists them; answer `yes`. For AWS, use `aws_` in place of `azurerm_|azuredevops_`:
   ```bash
   cd /app/cdktf.out/stacks/backend
   terraform destroy $(terraform state list | grep -E '^(azurerm_|azuredevops_)' | sed 's/^/-target=/')
   ```
2. After the wait: `cd /app`, then `cdktn destroy frontend backend base`.

Resources that depend on them (such as the VPN connections to Azure) are destroyed too. Terraform warns that the destroy is partial.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| Google: `serverless-ipv4-...` (`resourceInUseByAnotherResource`) on a subnet | The Cloud Run address is released 1 to 2 hours after the service is deleted | Wait, then destroy again |
| Google: `proxy-subnet ... forwardingRules` | The forwarding rule goes first; the app waits 240 seconds | Destroy again |
| Google: `Producer services ... still using this connection` | Private Service Access connection | See the connection sequence below |
| Google: the bucket is not empty | `forceDestroy` is off outside dev | Empty the bucket, then destroy again |
| Azure: `InternalServerError` on a PostgreSQL server parameter | `before-destroy` was not run | `npm run before-destroy`, then destroy again |
| Azure: Container Apps destroy fails the first time | Released asynchronously | Destroy again |
| Azure: `Application Insights Smart Detection` action group remains | Created by Azure, not by cdktn. Harmless; the next build reuses it | Delete it (sequence below), or leave it |
| AWS: `RepositoryNotEmptyException` (ECR) | The repository contains images. `ecr.forceDelete` applies only after a deploy | Delete the repository (sequence below), then destroy again |
| AWS: `RDSOSMetrics`, `/aws/rds/cluster/...` or `/aws/rds/instance/...` log groups remain | Aurora and RDS recreate them while being deleted | Delete them in the CloudWatch console |

Connection sequence (Google Private Service Access; the VPC name is in `src/config/backend/google/vpc/vpc.ts`):

```bash
VPC=multicloud-gcp-vpc
gcloud services vpc-peerings delete --network=$VPC --service=servicenetworking.googleapis.com
# If it is refused, or the peering remains:
gcloud compute networks peerings list --network=$VPC
gcloud compute networks peerings delete servicenetworking-googleapis-com --network=$VPC
cdktn destroy frontend backend base
```

If the destroy then stops on a connection that no longer exists, remove it from the state: `terraform state rm` of `google_service_networking_connection` in `cdktf.out/stacks/backend`. Delete only the connection and the peering by hand.

Repository that cannot be deleted (AWS):

```bash
aws ecr delete-repository --repository-name <name> --force --region ap-northeast-1
cdktn destroy frontend backend base
```

Action group (Azure):

```bash
az monitor action-group delete -g rg_multicloud -n "Application Insights Smart Detection"
az resource list -g rg_multicloud -o table   # look for leftovers without filtering by type
```

### Notes

- Some managed services release resources late, so a destroy can fail even when the order is right. Run it again.
- With log archive `deleteOnDestroy: false`, the destroy fails until the archive is removed from the state ([configuration/common.md](configuration/common.md#log-archive)).

## Build again after a removal

**When**: You build the same environment again after a destroy.

### Basic commands

1. (cdktn container) Check that the stage is 1 (`npm run build-stage`). If not, run `npm run build-stage -- 1`.
2. Change the names that cannot be reused yet:
   - Google Cloud SQL: the `name` in `src/config/backend/google/cloudsql/cloudsql.ts`. Use a new date and time suffix, for example `cloudsql-postgres-instance-2026-1018-1500`.
   - Google log bucket (only if `googleUseLogBuckets` is `true`; dev is `false`): `bucketId` in `src/config/backend/google/cloudlogging.ts`.
   - Azure Key Vault: only if the deploy says the vault exists, purge it: `az keyvault purge --name <Key Vault name>`.
3. Follow [Build an environment](#build-an-environment) from step 2. The values in the deleted resources are gone, so set the secrets (step 5), set up the databases (step 7) and deploy the API (step 8) again.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| Google: the Cloud SQL instance name cannot be used | A deleted name is reserved for about a week | Use a new name (step 2) |
| Google: the log bucket ID is in `DELETE_REQUESTED` | A deleted bucket ID is reserved for 7 days | Use another `bucketId`, or restore the bucket within 7 days ([configuration/common.md](configuration/common.md#logs)) |
| Azure: the deploy fails because the Key Vault exists | The soft-deleted vault was not purged | Purge it (step 2) |

## Set or change the database passwords

**When**: You set the two database passwords for the first time, or change them. The same two values are used on every cloud. On Azure, the secrets are set only from the Azure VM, because the Key Vault is reachable only inside the VNet.

- `db-api-password` (the API's role) and `db-repl-password` (replication).
- Set the values for the first time with the application repository's getting-started, "Set the passwords" ([link](https://github.com/Otazoman/multipleclouds-api-app/blob/dev/docs/getting-started.md#set-the-passwords)).
- Change them with the application repository's operations, "Change the database passwords", which includes restarting the API ([link](https://github.com/Otazoman/multipleclouds-api-app/blob/dev/docs/operations.md#change-the-database-passwords)).

### Basic commands

1. (Cloud Shell or that cloud's VM; Azure: its VM only) Sign in with your own account:

   | Cloud | Sign in | Check | Sign out |
   |---|---|---|---|
   | AWS | `aws login --remote --region ap-northeast-1` | `aws sts get-caller-identity` | `aws logout` |
   | AWS (IAM Identity Center) | `aws configure sso` (first time), then `aws sso login --use-device-code` | `aws sts get-caller-identity` | `aws sso logout` |
   | Google Cloud | `gcloud auth login --no-launch-browser`, then `gcloud config set project <project ID>` | `gcloud config list account` | `gcloud auth revoke --all` |
   | Azure | `az login --use-device-code`, then `az account set --subscription <subscription ID>` | `az account show` | `az logout` |

2. Set or change the two secrets with the links above. Sign out afterwards.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `az keyvault secret set` fails with `ForbiddenByRbac` (Azure) | Your ID is not in `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` | Get it with `az ad signed-in-user show --query id -o tsv`, add it to `.env.<env>`, reopen the shell ([Before you start](#before-you-start-open-the-shell)), run `cdktn deploy base backend frontend`, wait a few minutes, and retry |

### Notes

- Permissions: AWS `secretsmanager:PutSecretValue` and `GetSecretValue`; Google `roles/secretmanager.secretVersionAdder` and `roles/secretmanager.secretAccessor`; Azure `Key Vault Secrets Officer`.
- Secret names: AWS `multicloud-<aws|google>-secret-db-api-password` and `...-db-repl-password`; Azure Key Vault `multicloud-kv-001`: `db-api-password` and `db-repl-password`. Settings: [configuration/aws.md](configuration/aws.md), [configuration/google.md](configuration/google.md), [configuration/azure.md](configuration/azure.md).
- cdktn creates only the stores and a dummy value `CHANGE_ME`; Terraform does not change them afterwards. The values stay in the Terraform state, so keep the state on the work machine.
- Admin users: Aurora `root`, Cloud SQL `root`, Azure `azuredbadmin`.

## Update the cloud CLIs

**When**: You want a newer `gcloud`, `az` or AWS CLI on a VM. Google Cloud VMs update on every boot (`scripts/vm-init.sh` is their startup script).

### Basic commands

1. (VM) Update `gcloud` and `az`:
   ```bash
   sudo apt update && sudo apt upgrade
   ```
2. (VM) Update the AWS CLI by running the installer again:
   ```bash
   cd "$(mktemp -d)"
   curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m).zip" -o awscliv2.zip
   unzip -q awscliv2.zip && sudo ./aws/install --update
   ```

## Origin verify token and session settings

Two procedures follow: [ORIGIN_VERIFY_TOKEN](#set-or-change-origin_verify_token) and [SESSION_SECRET and ALLOWED_ORIGIN](#set-or-change-session_secret-and-allowed_origin).

## Set or change ORIGIN_VERIFY_TOKEN

**When**: You set `ORIGIN_VERIFY_TOKEN` for the first time, or rotate it.

### Basic commands

1. (Host, repository root) Generate a value and write it to `.env.dev` as `ORIGIN_VERIFY_TOKEN=<value>`. Keep `.env.dev` out of Git:
   ```bash
   openssl rand -hex 32
   ```
2. Reopen the shell: repeat [Before you start](#before-you-start-open-the-shell) steps 2 to 4. Success: the token length is `64`.
3. (cdktn container) Deploy the load balancers, then the frontend, whose entries send the header:
   ```bash
   cdktn diff backend
   cdktn deploy base backend
   cdktn diff frontend
   cdktn deploy base frontend
   ```
4. Restart the API of each cloud, so that it reads the new value:
   ```bash
   aws ecs update-service --cluster main-cluster --service api-service --force-new-deployment --region ap-northeast-1 --query service.status --output text
   az containerapp update -n backend-api-service -g rg_multicloud --revision-suffix <new suffix> --query properties.provisioningState -o tsv
   ```
   Google Cloud: nothing to do. The deploy in step 3 created a new revision that reads the new value.
5. Check from the host. On AWS the health check path needs the header too. It must not return 403:
   ```bash
   curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" https://api.<AWS domain>/readyz
   ```

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| Synth error about `ORIGIN_VERIFY_TOKEN` (value not printed) | The value is not 32 to 128 letters and digits | Generate a new one with `openssl rand -hex 32` |
| Requests through the entries return 403 for a while | Expected between the backend deploy and the API reading the new value | Do steps 3 and 4 without a pause |
| Direct calls to the API return 403 | The header is missing or different | Send the value from `.env.dev` (step 5) |

### Notes

- The entries add the header to `/api/*`. The API answers 403 without it, except `GET /`, `/healthz` and `/readyz`. Without the variable, nothing checks the header.
- The load balancer checks first. AWS: every path, including `/readyz`. Google Cloud and Azure (`WAF_v2`): `/`, `/healthz`, `/readyz`, `/api`, `/api/`, `/api/healthz` and `/api/readyz` are exempt. Azure `Standard_v2` checks nothing.
- Stored in: AWS Secrets Manager `<PROJECT_NAME>-aws-secret-origin-verify-token`; Google Secret Manager `<PROJECT_NAME>-google-secret-origin-verify-token`; Azure Container App secret `origin-verify-token`. The API gets it as `ORIGIN_VERIFY_TOKEN`. Google and Azure scheduled jobs do not. The value is kept in the Terraform state.
- Direct callers: `curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" https://api.<cloud domain>/graphql ...`.

## Set or change SESSION_SECRET and ALLOWED_ORIGIN

**When**: You set `SESSION_SECRET` or `ALLOWED_ORIGIN` for the first time, or change them.

### Basic commands

1. (Host, repository root) In `.env.dev`, set `SESSION_SECRET=<value>`, generated with `openssl rand -hex 32` (at least 32 bytes). If the frontend's origin is not the default, also set `ALLOWED_ORIGIN=https://<site address>` (scheme and host only).
2. Reopen the shell: repeat [Before you start](#before-you-start-open-the-shell) steps 2 to 4. Success: the session secret length is `64`.
3. (cdktn container) Deploy the backend before the books app's API image that uses the values:
   ```bash
   cdktn diff backend
   cdktn deploy base backend
   ```
4. Deploy the books app's API image (application repository, `scripts/run-pipelines.sh`).

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| Synth error: `SESSION_SECRET` shorter than 32 bytes (all environments) | The value is too short | Generate a new value (step 1) |
| Warning in dev, error in stg and prod: `SESSION_SECRET` is missing | Not set | Step 1 |
| Frontend synth stops: a site's public name does not match `ALLOWED_ORIGIN` | Origin and public name differ | Set `ALLOWED_ORIGIN` to the site's origin, or change the name in `src/config/shared/frontendname.ts` |
| Every login returns 403 | `ALLOWED_ORIGIN` differs from the address the browser shows | Set it to that scheme and host |
| All users are signed out | Changing `SESSION_SECRET` ends the old sessions | Expected |

### Notes

- Where they are given: `SESSION_SECRET` is a secret of the API service (AWS `<PROJECT_NAME>-aws-secret-session-secret`, Google `<PROJECT_NAME>-google-secret-session-secret`, Azure Container App secret `session-secret`). `ALLOWED_ORIGIN` is a plain variable. Scheduled jobs get neither, except that AWS jobs run the API task definition.
- Without `ALLOWED_ORIGIN`, the API uses `https://<public name of the site>`, defined only in `src/config/shared/frontendname.ts`. With no public name, the origin is not checked and a warning is logged.

## Switch the WAF and rate limits

**When**: You turn the WAF or the rate limits on or off, change a limit, or block requests after a check.

### Basic commands

1. Edit `src/config/shared/waf.ts`. Keep `managedRules: "log"` at first.

   | Setting | Meaning |
   |---|---|
   | `api.aws.enabled` | `true` creates the regional web ACL and attaches it to the API ALB |
   | `api.google.enabled` | `true` attaches a Cloud Armor policy to the API's regional load balancer |
   | `api.azure.enabled` | SKU of the API gateways: `true` WAF_v2, `false` Standard_v2. The Azure rate limit needs `true` |
   | `api.<cloud>.rateLimit` | `true` creates that cloud's rate limit rules (only while its WAF is on) |
   | `api.google.disabledRules` | Managed rules turned off on Google, by ID as in the log. Default: `owasp-crs-v042200-id942290-sqli`, `owasp-crs-v042200-id942550-sqli` (they match normal GraphQL) |
   | `api.managedRules` | `"log"` only records matches (AWS, Google). `"block"` refuses them |
   | `api.rateLimits` | `windowSeconds` (60 or 300), `all` (per window, all API paths), `login` (at most `all`). AWS: at least 10 |
   | `frontend.aws.enabled`, `frontend.google.enabled` | AWS: a CloudFront web ACL per distribution. Google: a Cloud Armor policy on each site's `/api` backend |
   | `frontend.azure.enabled` | `true` makes the entry gateways WAF_v2 with the same policy and a rate limit. `false` keeps Basic |
   | `frontend.rateLimits.windowSeconds`, `frontend.rateLimits.all` | Window and requests per window per client on the entry. With the AWS WAF on: at least 10 |

   Defaults: all switches are off, except the dev Azure API gateways. With the defaults a deploy creates no new resource.

2. (cdktn container) Switch **on**: frontend first, then backend:
   ```bash
   cdktn diff frontend
   cdktn deploy base frontend
   cdktn diff backend
   cdktn deploy base backend
   ```
3. Switch **off**: backend first, then frontend:
   ```bash
   cdktn diff backend
   cdktn deploy base backend
   cdktn diff frontend
   cdktn deploy base frontend
   ```
4. To refuse the matched requests, set `managedRules: "block"` and run `cdktn deploy base backend`. Do this only after [When the WAF blocks a normal request](#when-the-waf-blocks-a-normal-request).

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| Google: all users share one limit. AWS or Azure limits do not work | The backend was deployed before the frontend | Deploy the frontend first (step 2) |
| `AccessDenied ... wafv2:ListTagsForResource` (AWS) | The deploy user lacks WAF permissions | Grant `wafv2:*` and `elasticloadbalancing:SetWebACL`, untaint the web ACL (sequence below), then deploy again |

Untaint sequence (after the permission is granted). `terraform untaint` clears the "tainted" mark of the resource; without it, the web ACL is recreated on every deploy:

```bash
cd /app/cdktf.out/stacks/<stack>      # backend or frontend, in the cdktn container
terraform state list | grep -i waf
terraform untaint <address>           # the address from the list
cd /app
cdktn deploy base backend frontend
```

### Notes

- Rate limits count the client address the frontend sends. The frontend sets `X-Client-Ip` (AWS, Google) or `X-Forwarded-For` (Azure), overwriting what the client sent. Clients behind one IP address share a limit. On AWS, a client with IPv6 and IPv4 counts twice. Over the limit, AWS and Google answer **429**; Azure answers **403** by default.
- Tested (dev, 2026-12-29): login 30 per 5 minutes; API 1000 and entry 3000 per window.
- Google static files are not rate limited (a backend bucket takes no rate rule). Keep `frontend.rateLimits.all` above `api.rateLimits.all`.
- Azure frontend, Basic to WAF_v2: an in-place update in the provider source (v4.53.0). In dev (2026-12-29) the gateway kept its IP, no downtime was seen, and it took about 37 minutes.
- Costs: the AWS WAF prices are in [configuration/aws.md](configuration/aws.md#waf-and-rate-limits-of-the-api-srcconfigsharedwafts-apiaws). Azure WAF_v2 costs more per gateway per hour than Basic.
- The limits count IP addresses, not users. Anyone with the token can call the API directly and send any `X-Client-Ip`. Change the token as in [ORIGIN_VERIFY_TOKEN](#set-or-change-origin_verify_token).

## When the WAF blocks a normal request

**When**: A correct request gets 403 or 429 from the WAF or a rate limit.

### Basic commands

1. Find the match for the cloud:
   - **AWS**: AWS console, WAF, the Web ACL in Tokyo, sampled requests. Each sample shows the rule. Rate limit rules: `api-login-rate-limit`, `api-all-rate-limit`.
   - **Google Cloud** (Cloud Shell): count the matched rules in the load balancer's log. `http_external_regional_lb_rule` is the log of the API's regional load balancer; `http_load_balancer` is the log of the frontend entry (global load balancer):
     ```bash
     gcloud logging read "resource.type=\"http_external_regional_lb_rule\" AND timestamp>=\"<start time in UTC, e.g. 2026-12-29T07:34:00Z>\" AND jsonPayload.previewSecurityPolicy.preconfiguredExprIds:*" \
       --limit=5000 --format='value(httpRequest.requestMethod,jsonPayload.previewSecurityPolicy.preconfiguredExprIds.list())' | sort | uniq -c | sort -rn
     ```
     For the frontend entry, use `resource.type=\"http_load_balancer\"` in the same command.
   - **Azure** (Log Analytics): `AGWFirewallLogs | where TimeGenerated > ago(1h) | take 50`
2. Fix by the match:
   - Rate limit: wait for the window (5 minutes), or raise `api.rateLimits` or `frontend.rateLimits` if it is too low, then deploy as in [Switch the WAF and rate limits](#switch-the-waf-and-rate-limits).
   - Google managed rule: add its ID to `api.google.disabledRules`, then `cdktn deploy base backend`.
   - Azure managed rule: add the rule group and ID to `disabledRules` of `API_GATEWAY_WAF` in `src/config/shared/azure/applicationgateways.ts`, then `cdktn deploy base backend`:
     ```ts
     disabledRules: { SQLI: ["942100"] },
     ```
     Remove the entry and deploy again to turn the rule back on.
   - AWS managed rule: there is no per-rule exception yet. Ask the maintainer.
3. Azure only, to check an app change without refusing: set `firewallMode: "Detection"` in the gateway's `wafConfig`, deploy the backend, use the app, then set `"Prevention"` and deploy again.
4. From log to block: deploy with `managedRules: "log"` and check the matches; disable the rules that match correct requests and check again (the log shows only the first match, so another rule may be behind it); then set `managedRules: "block"` and run `cdktn deploy base backend`.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `The required property [project] is not currently set` (`gcloud logging read` on the host) | No project on the host | Run it in Cloud Shell, or add `--project <project ID>` |
| The Google log is empty | The log exists only while the WAF policy is attached, or nothing matched | Check the switches. Try the other `resource.type` (see step 1) |
| Only one rule appears for a request | Only the first match is logged | Disable it and check again |
| Azure: rule `949110` (`Inbound Anomaly Score Exceeded`) | The total score is too high | Find the other rules that matched the request |
| Azure: HTML 403 for `<script>`, SQL text, `../../etc/passwd`, `$(whoami)` or `{ id user } union select` | The Azure WAF blocks attack-like text | Accepted. Not a fault |
| 429 (AWS, Google) or 403 (Azure) for one user | That client exceeded its window limit | Wait for the window. Raise the limit only if correct users are affected |

### Notes

- Azure: the gateway's WAF uses Microsoft Default Rule Set 2.2 in Prevention mode. Rule groups and IDs are in the [Microsoft reference](https://learn.microsoft.com/en-us/azure/web-application-firewall/ag/application-gateway-crs-rulegroups-rules). Check `disabledRules` when you change `ruleSetType` or `ruleSetVersion`.
- Azure rate limit rules: `ApiLoginRateLimit` (priority 3) and `ApiAllRateLimit` (priority 4). Google's Cloud Armor logs are written while the policy is on.

## When an alert arrives

**When**: An alert mail arrives, or an alarm is in ALARM.

### Basic commands

1. (AWS) Check the alarm state (change the name filter for other alarms):
   ```bash
   aws cloudwatch describe-alarms --region ap-northeast-1 \
     --query "MetricAlarms[?contains(AlarmName,'replication-check')].[AlarmName,StateValue,StateUpdatedTimestamp]" --output table
   ```
2. Read the API logs of the last minutes:
   - AWS (Cloud Shell or VM). Change the filter for other messages:
     ```bash
     aws logs filter-log-events --region ap-northeast-1 --log-group-name /aws/ecs/api-service \
       --filter-pattern '"Replication check"' --start-time $(( ($(date +%s) - 1200) * 1000 )) \
       --query 'events[].message' --output text | tail -5
     ```
   - Google Cloud (Cloud Shell): `gcloud logging read 'resource.labels.service_name="web-service-with-lb"' --limit=20 --project <project ID>`
   - Azure (Log Analytics): `ContainerAppConsoleLogs_CL | where TimeGenerated > ago(30m) | take 50`
3. (VM, application repository) Check the cluster. Name only the reachable nodes:
   ```bash
   NODES="aws azure" scripts/cluster-setup.sh azure --status
   ```
4. (Cloud Shell, Google) After the cause is fixed, run the journal pruning job by hand:
   ```bash
   gcloud run jobs execute multicloud-google-journal-prune --region asia-northeast1 --wait
   ```

### If an error occurs

| Alert | Meaning | First place to look | Fix |
|---|---|---|---|
| `api-errors` | The API logged an error within 5 minutes (for example `Readiness check failed: ...`, `Idle connection to ... failed`, or the database is unreachable) | Step 2 | Fix the cause in the message. The application repository's operations guide lists each error |
| `journal-prune-failed` | The daily journal pruning job failed (`Journal pruning failed: ...`) | Step 2 | Fix the cause. Google: run the job by hand (step 4) |
| `replication-check-failed` | The replication check (every 5 minutes) found a problem | Steps 1 to 3 | Fix the cause in the message. If the primary is down, see [the forced switchover](#when-the-primary-node-stops-forced-switchover) |
| `aurora-transaction-logs-disk-usage` (AWS), `cloud-sql-disk-utilization` (Google), `postgres-replication-lag` and `postgres-storage-percent` (Azure) | Retained WAL above 1 GiB, or disk above 80 % | Console metrics; the application repository's `scripts/replication-status.sh` | Find the node holding the replication slot and fix its subscription. Free disk space if full |
| `<load balancer>-5xx` | 10 or more 5xx responses in 5 minutes, from the load balancer (no healthy API) or the API | Step 2 | No healthy API: check the API alarms. From the API: the logged message |
| `<load balancer>-latency` | Response time above 1 second for 5 minutes | Step 2 | Find the slow part. Autoscaling: [configuration/common.md](configuration/common.md#autoscaling) |
| `<gateway>-unhealthy-hosts` (Azure) | An API replica is unhealthy for 5 minutes | Step 2 | Usually the readiness check fails. Fix it from the log |
| `<load balancer>-uptime` | `/readyz` fails from the internet | Step 2. AWS: `curl https://<address>/readyz` with the header | The API is down. Fix it from the log |
| `<site>-api-health` (AWS frontend) | `/api/readyz` fails through the site | `curl https://<site address>/api/readyz` | Check the token and the API ([ORIGIN_VERIFY_TOKEN](#set-or-change-origin_verify_token)) |
| Build result (`cloud-build-failed`, CodeBuild `FAILED`, or the Azure DevOps mail) | A CI/CD build failed | That service's build log | Fix the build, then run `scripts/run-pipelines.sh` again |
| Certificate alerts (frontend) | 30 days or less left, or a renewal failed | [Certificates](#certificates), step 3 | Read the renewal log ([Certificates](#certificates), step 3). If a renewal failed, fix the cause and run the job (step 2). If the expiry is near, run the job |

### Notes

- Alert settings: `src/config/backend/aws/monitoring.ts`, `src/config/backend/google/monitoring.ts`, `src/config/backend/azure/monitoring.ts`, and `src/config/frontend/notification.ts`. To turn one alarm off, set `enabled: false` on its entry. To turn off a cloud's alerts, disable its `alerting` feature in `src/config/commonsettings.ts`.
- The replication check reads the state of its own node. Thresholds: `src/config/backend/replicationmonitoring.ts` (1 GiB retained WAL, 10 minutes without a message, 80 % disk).
- AWS: a log-based alarm treats a 5-minute period with no log line as normal, so it returns to OK by itself after recovery, and the next failure sends a new mail. It also shows OK when no log arrives at all, so look at the log when in doubt (step 2).
- Measured (dev, 2026-12-29): replication is visible on the other clouds in about 50 to 120 ms. A stopped API left public DNS about 1 minute 40 seconds later and came back about 1 minute 20 seconds after recovery.

## SNS subscriptions (AWS)

**When**: After a deploy with alerting on, and when alert mails do not arrive.

### Basic commands

1. Open the confirmation mail that SNS sent to each address, and click the link.
2. In the SNS console (Tokyo): Topics, the topic, Subscriptions. Each must show `Confirmed`. The uptime, frontend certificate and `api-health` alarms use topics in US East (N. Virginia); check those in that console too.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| No alert mail arrives | The subscription is `PendingConfirmation` | Confirm it (step 1) |
| An alarm is in ALARM, but no new mail arrives | Mail is sent only when the state changes | Check the alarm state (step 1 of [When an alert arrives](#when-an-alert-arrives)) |

Terraform cannot confirm a subscription.

## Change the alert address

**When**: The address that receives the alerts changes.

### Basic commands

1. (Host, repository root) Change `ALERT_EMAILS` in `.env.dev` (comma-separated), and `FRONTEND_ALERT_EMAILS` if it is set.
2. Reopen the shell with the new values. The container reads `.env.dev` only at start: repeat [Before you start](#before-you-start-open-the-shell) steps 2 to 4, with `export` lines for these variables and `-e` for each.
3. (cdktn container) Plan and deploy:
   ```bash
   cdktn diff backend
   cdktn diff frontend
   cdktn deploy base backend frontend
   ```
4. Confirm the new address ([SNS subscriptions](#sns-subscriptions-aws)).

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| The old address still gets the mails | The container started with the old value | Reopen the shell, then deploy again |

## When the primary node stops (forced switchover)

**When**: The primary's database is down or cut off, and another node must take the writes. Not needed when only the API is down (the APIs of the other clouds keep writing to the primary's database).

### Basic commands

1. (VM, application repository, signed in to the clouds) Check the cluster. Name only the reachable nodes:
   ```bash
   NODES="aws azure" scripts/cluster-setup.sh azure --status
   ```
2. Confirm the primary is down. On dev (2026-12-29), its API `/readyz` returned 503 within a minute of stopping its database, and it left public DNS about 1 minute 45 seconds later.
3. Switch to a reachable node. Name the node that becomes the primary:
   ```bash
   scripts/cluster-setup.sh <VM cloud> --force <target>
   ```
   Success: writes work again through the reachable clouds.
4. Do not bring the old primary back as it is. Follow the application repository's [Bring the old primary back after a forced switchover](https://github.com/Otazoman/multipleclouds-api-app/blob/dev/docs/operations.md#bring-the-old-primary-back-after-a-forced-switchover).

### If an error occurs

Details of each error are in the same section of the application repository's operations guide ([link](https://github.com/Otazoman/multipleclouds-api-app/blob/dev/docs/operations.md#bring-the-old-primary-back-after-a-forced-switchover)).

| Message | Cause | Fix |
|---|---|---|
| `The current primary <node> is unreachable. Use --force` | The primary is down or cut off | Use `--force` (step 3) |
| `Choose the node that received the most, or use --allow-behind` | The target received fewer writes than another node | Choose the node that received the most. Read the linked section before using `--allow-behind` |

### Notes

- To test a traffic switch without stopping CloudFront, the Route 53 health check can be inverted: `aws route53 update-health-check --health-check-id <ID> --inverted` (revert with `--no-inverted`; do not deploy meanwhile).

## Certificates

**When**: A certificate alert arrives, a deploy waits for a certificate, or you want to check the expiry.

### Basic commands

1. (Host, Azure CLI) List the executions of the renewal job of the Application Gateway:
   ```bash
   az containerapp job execution list -n <job name> -g <resource group> -o table
   ```
2. Run the job now:
   ```bash
   az containerapp job start -n <job name> -g <resource group>
   ```
3. Read the job's log in Log Analytics. Renewal lines start with `[cert-renew]`:
   ```kql
   ContainerAppConsoleLogs_CL | where ContainerJobName_s == "<job name>"
   ```
4. Check the expiry: AWS, the `DaysToExpiry` alarm of the CloudFront certificate (us-east-1); Google Cloud, the SSL certificate lifetime alert policy.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| The deploy waits at `[cert-job-wait]` and then fails | The DNS delegation is not effective yet, or role assignments are still propagating | Read the `[cert-renew]` lines (step 3), then run `cdktn deploy base backend frontend` again |
| A new certificate is refused. Let's Encrypt issues 5 certificates per set of names in 7 days | Environments are built often | Use `acmeServer: "staging"` for rebuilds. Browsers do not trust it |
| Certificate alert (frontend) that says renewal failed or the expiry is near | The renewal job failed, or the expiry threshold was reached | Read the log (step 3), fix the cause, then run the job (step 2). Check the expiry (step 4) |

### Notes

- Azure: the renewal job runs daily and renews 30 days before expiry. The deploy starts its first run. Frontend gateways have their own job in `frontend-cert-env`, with the same schedule.
- Alerts fire at 30 days or less (`aws.expiryThresholdDays`, `google.expiryThresholdDays`); Azure checks every 15 minutes. Recipients: `FRONTEND_ALERT_EMAILS`, or `ALERT_EMAILS` ([configuration/frontend.md](configuration/frontend.md)).
- Do not use `az containerapp job start --image --env-vars` for these jobs: it replaces the whole container definition of that run.

## Known errors

Errors with their own table are in the sections of their task: [Build an environment](#build-an-environment), [Remove an environment](#remove-an-environment), [Build again after a removal](#build-again-after-a-removal), [Set or change the database passwords](#set-or-change-the-database-passwords), [Switch the WAF and rate limits](#switch-the-waf-and-rate-limits), [When the WAF blocks a normal request](#when-the-waf-blocks-a-normal-request), [When an alert arrives](#when-an-alert-arrives), [SNS subscriptions](#sns-subscriptions-aws), [Certificates](#certificates) and [Start the pipelines by hand](#start-the-pipelines-by-hand).

The errors below belong to no other section.

### Google Cloud

| Message | Cause | Fix |
|---|---|---|
| The Cloud Build triggers do not appear in the console | The console shows only the chosen region | Choose `asia-northeast1` |
| `deploy` fails because an alert policy's metric is not found | The metric was created just before | Run the deploy again |

### Azure

| Message | Cause | Fix |
|---|---|---|
| `ResourceNotFound: The specified table: 'AzureDiagnostics' was not found` | Azure creates the table with the first log | Wait for the gateway's logs (minutes, sometimes longer), then `cdktn deploy base backend frontend` again ([configuration/common.md](configuration/common.md#logs)) |

## Start the pipelines by hand

Use this when `scripts/run-pipelines.sh` cannot run. Each pipeline must succeed, and the frontend must upload to its site.

| Cloud | API | Frontend |
|---|---|---|
| AWS (Cloud Shell) | `aws codebuild start-build --project-name api-service-cicd --source-version dev --region ap-northeast-1` | `aws codebuild start-build --project-name multicloud-aws-frontend-cicd-feweb --source-version dev --region ap-northeast-1` |
| Google Cloud (Cloud Shell) | `gcloud builds triggers run github-push-trigger --region=asia-northeast1 --branch=dev` | `gcloud builds triggers run multicloud-google-fe-cicd-feweb --region=asia-northeast1 --branch=dev` |
| Azure (Azure DevOps, Run pipeline, branch `dev`) | `multicloud-api-deploy` | `multicloud-azure-frontend-cicd-feweb` |

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `run-pipelines.sh` cannot start the Azure pipelines (Azure DevOps refuses `az login`) | This sign-in cannot start pipelines | Run the Azure pipelines by hand in Azure DevOps (Run pipeline, branch `dev`) |

## Known limits

- stg and prod are not built yet. Before prod: change the database admin password from the sample, decide on the WAF, and check the connection numbers. `max_connections` 100 on Google Cloud and Azure leaves about 10 to 15 connections at the largest scale.
- The TLS connection from the API to the database is `require`. The certificate is not verified.
- The automatic return of the AWS log alarms to OK has not been checked on a real environment yet. Check it at the next build.
- Azure: the Let's Encrypt renewal before expiry has not run yet. It needs 60 days.
- No MySQL.
- A forced switchover does not repair nodes that missed writes. See [the forced switchover](#when-the-primary-node-stops-forced-switchover) and the application repository's operations guide.
- The `clouds` settings are not per environment: stg and prod also get the frontend site `feweb` on the same clouds.
- No alert when the number of containers reaches its maximum.
- The frontend's `staging` and `prod` branches do not exist yet.
- Write throughput on the dev sizes (dev, 2026-12-29): about 220 writes per second over the three clouds, with no errors. More parallel requests only wait longer: the median is about 0.1 s at 10 parallel requests per cloud, and 0.6 to 1 s at 60.
