# Common settings

[日本語](common.ja.md)

Files: `src/config/commonsettings.ts`, `src/config/environment.ts`, `src/config/naming.ts`, `src/config/backend/vpn/addressplan.ts`, and the repository-root `.env`, `.env.<env>`.

Do not import `commonsettings.ts` values directly in code; use `src/config/features.ts` (`isCloudEnabled`, `isFeatureEnabled`) and `src/config/connections.ts` (`vpnConnections`, `isConnected`).

## Environments

One container (and one `.env.<env>`) per environment; the environment is chosen with `DEPLOY_ENV` when the container is started (`DEPLOY_ENV=dev docker compose -p cdktn-dev up -d`).

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `DEPLOY_ENV` (environment variable) | Environment to deploy | `dev`, `stg`, `prod` (the list `ENVIRONMENTS` in `src/config/environment.ts`) | **Required** | Unset or unknown value stops synth. Set by `compose.yaml` |
| `CDKTN_STACKS` (environment variable, set on the command line) | Stacks that `app.ts` synthesizes: comma-separated names of `base`, `backend`, `frontend` | Not required. Default: all three stacks | Set per command, e.g. `CDKTN_STACKS=base,frontend cdktn deploy base frontend`. Not in `.env.<env>`. An unknown name stops synth. See [operations.md](../operations.md), "Stacks" |
| `ENVIRONMENTS` | List of environment names | array of strings | `["dev", "stg", "prod"]` | To add an environment: add it here, create `.env.<name>`, then fill every `byEnv` that has no `default` (a type error shows where) |
| `byEnv({...})` | Value per environment | Either all environments (`{ dev, stg, prod }`) or `{ default, <env>?: ... }` | — | Evaluated when the config file is loaded |
| `envScopedName(base, { hyphen })` | Name that must be unique per environment | `hyphen: false` for names that do not allow `-` | `hyphen: true` | `dev` keeps `base`; other environments get `-<env>` (or `<env>`). Used for Key Vault, ACR, Azure DB servers, Azure Files accounts |
| State files | Terraform state | `state/<env>/base.tfstate`, `state/<env>/backend.tfstate`, `state/<env>/frontend.tfstate` | — | Local, ignored by Git. Contains secrets in plain text |

## Accounts (`accounts`)

Set the accounts of each environment so that credentials of one environment cannot change another. The providers refuse to run against another account.

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `accounts.awsAccountId` | AWS account ID | 12-digit string | — (not checked) | Passed to the AWS provider as `allowedAccountIds` |
| `accounts.azureSubscriptionId` | Azure subscription ID | GUID string | — (`ARM_SUBSCRIPTION_ID` is used) | Passed to the azurerm provider as `subscriptionId` |
| Google Cloud project | Project of the environment | `PROJECT_NAME` in `src/config/shared/google/common.ts` (see [google.md](google.md)) | **Required** for each environment where Google Cloud is enabled | Empty value stops synth |

Example: `byEnv({ default: {}, stg: { awsAccountId: "123456789012", azureSubscriptionId: "..." } })`.

## Cloud and feature switches (`clouds`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `clouds.<aws\|google\|azure>.enabled` | Create the cloud's network and everything that depends on it | `boolean` | `true` for all clouds | `false` skips the cloud entirely, including its VPN ends |
| `...features.vms` | Virtual machines | `boolean` | `true` (all clouds) | |
| `...features.dbs` | Managed relational databases (and their secrets) | `boolean` | `false` (all clouds) | PostgreSQL only |
| `...features.storage` | File storage (EFS / Filestore / Azure Files) | `boolean` | `false` | |
| `...features.containers` | Managed containers and their load balancers | `boolean` | `false` | |
| `...features.cicd` | CI/CD (the backend's: builds the application repository) | `boolean` | `false` | |
| `...features.frontendCicd` | CI/CD of the frontend site (`src/config/frontend/cicd.ts`), separate from `cicd`. Created only for a cloud that is enabled and builds the site (`features.frontend` and a built site in `sites.ts`); a cloud with this on but no built site gets a warning and nothing | `boolean` | `false` (all clouds) | |
| `...features.dns` | Public DNS zones and records | `boolean` | `false` | When `false`, public zones and A records are not created. AWS-managed certificates need a public zone for validation, so they are not created either. With `true`, two built load balancers of a cloud must not use the same host name (`dnsConfig`), and with the parent zone delegation two clouds must not use the same public zone: synth stops with the names |
| `...features.alerting` | Notification targets and alarms / alert policies | `boolean` | AWS `false`, Google `false`, Azure `true` | |
| `...features.logArchive` | Archive container logs to object storage | `boolean` | `false` | The bucket / account names must be set in the cloud's monitoring config |
| `...features.frontend` | Frontend static sites and public names (`src/config/frontend/`) | `boolean` | `true` (all clouds) | A frontend site with `build: true` is created only when the cloud is enabled and this is `true`. Otherwise the synthesis prints a warning and skips the site (not an error). A public name is served only by the enabled clouds with this on; with none left, the name is skipped with a warning |

A feature is created when both the cloud and the feature are enabled. VPN connections do not affect these switches.

### Parent zone delegation (`src/config/base/parentdns.ts`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `state/<env>/parent-dns.json` | Parent zone in Route 53 (another AWS account) into which cdktn writes the NS records of every public zone (`features.dns`) | `{ "roleArn": "arn:aws:iam::<12 digits>:role/<name>", "hostedZoneId": "<parent zone ID>" }` | none (NS records registered by hand; synth warns) | Not in Git, read at every synthesis. The role and its policy: docs/getting-started.md, "Public DNS sub-domain delegation". The provider refuses other accounts than the role's |
| `PARENT_NS_TTL` | TTL of the NS records | seconds | `60` | |

## Cross-cloud VPN

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `useVpn` | Create VPN resources at all | `boolean` | `true` | |
| `awsToGoogle` | Direct VPN between AWS and Google Cloud | `boolean` | `true` | |
| `awsToAzure` | Direct VPN between AWS and Azure | `boolean` | `true` | |
| `googleToAzure` | Direct VPN between Google Cloud and Azure | `boolean` | `true` | A cloud that has two direct connections acts as a hub for the other two (BGP, `haBgp` only) |
| `vpnMode` | VPN method | `"singleTunnel"`: one tunnel per connection, static routes (Classic VPN on Google Cloud). `"haBgp"`: two tunnels per connection, BGP (HA VPN) | `byEnv`: `dev` `singleTunnel`, `stg` `singleTunnel`, `prod` `haBgp` | See [VPN](../networking/vpn.md) |
| `hostZones` | Private DNS zones and cross-cloud DNS forwarding | `boolean` | `false` | A cluster also works without it (e.g. to save its cost): the databases are then reached by their endpoints and the Azure database's recorded private IP (`topology` below) |

### VPN address plan (`src/config/backend/vpn/addressplan.ts`, `haBgp` only)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `vpnAddressPlan.awsAzure.tunnels[i][t]` | BGP inside addresses of the AWS–Azure tunnels (`i`: Azure gateway instance, `t`: AWS tunnel) | `{ insideCidr, awsIp, azureIp }`, `/30` in `169.254.0.0/16` | `169.254.21.0/30`, `.21.4/30`, `.22.0/30`, `.22.4/30` | Both IPs must be hosts of the `/30`. Azure side must be within `169.254.21.0`–`169.254.22.255`. Checked by `__tests__/backend/addressplan.test.ts` |
| `vpnAddressPlan.googleAzure.tunnels[i]` | Same for Google–Azure | `{ insideCidr, googleIp, azureIp }` | `169.254.21.8/30`, `169.254.22.8/30` | `/30` ranges must not overlap across all pairs |
| `vpnAddressPlan.googleAzure.presharedKey` | Pre-shared key of the Google–Azure tunnels | string from `GOOGLE_AZURE_VPN_PRESHARED_KEY` | **Required** for Google–Azure | AWS–Google uses the addresses assigned by AWS (no entry) |

ASNs are set per cloud in each cloud's `vpn.ts`.

## CI/CD (`src/config/backend/cicd.ts`)

Shared by the CI/CD of every cloud (feature `cicd`). The build definitions are in the application repository (`buildspec.yml`, `cloudbuild.yaml`).

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `appRepository.owner`, `appRepository.name` | GitHub repository of the application | strings | `Otazoman`, `multipleclouds-api-app` | `appRepositoryUrl` is built from it |
| `cicdTrigger.branches` | Branches whose pushes (merged pull requests) start the build | exact branch names, `byEnv` | dev `["dev"]`, stg `["staging"]`, prod `["prod"]` | Turned into a regular expression per cloud |

## API container (`src/config/shared/apicontainer.ts`)

Settings of the API container (FEAT-01 §9 #5), applied to the CI/CD deploy target of each cloud (ECS service, Cloud Run service, Container App) when the cloud's `dbs` feature is enabled. With `topology` `cluster` the nodes are the clouds whose `dbs` is enabled; with `independent` every cloud is a node alone (`PEER_NODES` empty). Each API gets `CLOUD_ID`, `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_SSLMODE`, `PEER_NODES` and `DB_<NODE>_HOST` as plain variables, and `DB_PASSWORD` and every `DB_<NODE>_PASSWORD` from its own cloud's `db-api-password` secret. `DB_HOST` is the endpoint of the cloud's own PostgreSQL database (Aurora cluster endpoint, Cloud SQL private IP, Azure FQDN; exactly one PostgreSQL database must be built on the cloud), so a cloud alone needs no VPN or private DNS; `DB_<NODE>_HOST` is the other node's private DNS name (ECS `secrets` with the execution role allowed to read it; Cloud Run secret references with the default compute service account allowed to read it; Container Apps Key Vault reference with a user-assigned identity, "Key Vault Secrets User").

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `database.name` | Database of the API on every node | string | `appdb` | The application scripts use one name for every node |
| `database.user` | Role the API connects as | string | `app_api` | Created by the application's `scripts/api-role-setup.sh` |
| `database.sslMode` | `DB_SSLMODE` | `disable`, `require`, `verify-full` | `require` | |
| `topology` | `cluster`: the clouds with a database form one cluster (needs `useVpn` and VPN connections between them when there are two or more; synthesis fails otherwise). With `hostZones` the APIs and the databases reach each other by the private DNS names; without it (to save its cost) by the Aurora cluster endpoint, the Cloud SQL private IP and the Azure database's private IP recorded with the build stage (`npm run build-stage -- 2 --azure-db-ip <ip>`; required from stage 2; record it again if it changes), and the deploy prints the addresses for the application's `scripts/cluster-setup.sh` (output `cluster-setup-hosts`). `independent`: every cloud runs alone with its own data | `cluster`, `independent`, `byEnv` | `cluster`; dev `independent` | Turning independent clouds into a cluster keeps the data of one cloud only |
| `database.privateDnsNames.<cloud>` | Private DNS name of each node's database, used by the other clouds' APIs (`DB_<NODE>_HOST`) | private DNS names | `aurora-postgres.aws.inner`, `cloudsql-postgres.google.inner`, `postgres-prod.azure.inner` | Cluster only; keep in line with the private DNS records |
| `database.azurePrivateIp` | Private IP of the Azure database for a cluster without the private DNS | recorded with the build stage: `npm run build-stage -- 2 --azure-db-ip <ip>` (`state/<env>/build-stage.json`, read at every synthesis; `AZURE_DB_PRIVATE_IP` in the container environment overrides it) | — | Look it up after the first deploy: `az network private-dns record-set a list -g <resource group> --zone-name privatelink.postgres.database.azure.com --query '[].aRecords[0].ipv4Address' -o tsv` |
| `passwordSecretKey` | Secret of the `app_api` password | key in `src/config/backend/<cloud>/secret.ts` | `db-api-password` | Same value on every cloud |
| `azureSecretReady` | Reference the Key Vault secret from the Container App | build stage | on from stage 2 | Set by the build stage (`src/config/buildstage.ts`, `npm run build-stage -- 2` after the secret is set from the Azure VM; [operations.md](../operations.md), "Build an environment") |
| `readinessProbe` | `/readyz` as readiness (ALB target groups, Cloud Run startup probe, Container Apps readiness probe) and `/healthz` as liveness | build stage | on at stage 3 | The placeholder images answer only `/`: `npm run build-stage -- 3` after CI/CD has deployed the API |

| `journalPrune.enabled` | Scheduled job that deletes old write-journal rows (application `node dist/prune.js`), on every cloud with a database | build stage | on at stage 3 | Stage 3, after CI/CD has deployed the API, so that the jobs start with the API's image (created earlier, they would run the placeholder image until CI/CD updates them; operations, "Build an environment"). Azure also needs `azureSecretReady`. Google Cloud needs the Cloud Scheduler API |
| `journalPrune.retentionDays` | `JOURNAL_RETENTION_DAYS` of the job | days | `30` | Also how long idempotency keys work |
| `journalPrune.schedules.<cloud>` | Daily schedule per cloud, in each cloud's syntax | cron | AWS `cron(0 3 * * ? *)`, Google `20 3 * * *` (in `timeZone`), Azure `40 18 * * *` (UTC) | Different times per cloud; only the primary deletes |
| `journalPrune.timeZone` | Time zone of the AWS and Google Cloud schedules | IANA name | `Asia/Tokyo` | Container Apps jobs use UTC |
| `journalPrune.names.<cloud>` | Job names | string | `<PROJECT_NAME>-<cloud>-journal-prune` | |
| `replicationMonitoringConfig.job.enabled` | Replication check job (application `node dist/replication-check.js`) on every cloud with a database, and its `replication-check-failed` alert | build stage | on at stage 3 | Same reason as `journalPrune.enabled`. `src/config/backend/replicationmonitoring.ts` |
| `replicationMonitoringConfig.schedules.<cloud>` | Schedule of the replication check job, in each cloud's syntax | cron | AWS `cron(0/5 * * * ? *)`, Google `*/5 * * * *` (`timeZone`), Azure `*/5 * * * *` (UTC) | Every 5 minutes |
| `replicationMonitoringConfig.timeZone` | Time zone of the AWS and Google Cloud schedules | IANA name | `Etc/UTC` | Container Apps jobs use UTC |
| `replicationMonitoringConfig.thresholds.maxSlotWalBytes` | Retained WAL per replication slot: the job's `REPLICATION_MAX_SLOT_WAL_BYTES`, and the Aurora and Azure database alarms | bytes | `1073741824` (1 GiB) | Provisional; to be measured at the first build |
| `replicationMonitoringConfig.thresholds.maxReceiveDelayMinutes` | The job's `REPLICATION_MAX_RECEIVE_DELAY_MINUTES`: minutes since a subscription last received a message | minutes | `10` | Provisional |
| `replicationMonitoringConfig.thresholds.maxDiskUsagePercent` | Disk usage above which the Azure (`storage_percent`) and Google Cloud SQL (`disk/utilization`) alarms fire | percent | `80` | Google Cloud SQL takes the fraction (0.8) |
| `replicationMonitoringConfig.names.<cloud>` | Job names | string | `<PROJECT_NAME>-<cloud>-replication-check` | Azure: `<PROJECT_NAME>-azure-repl-check`. Azure allows 32 characters at most |

The jobs run the API's image with the API's settings: AWS EventBridge Scheduler runs the latest revision of the API's task definition with the command overridden (no CI/CD step); Google Cloud Scheduler starts a Cloud Run job, and Azure a scheduled Container Apps job, whose images CI/CD updates with the API's (`_PRUNE_JOB`, `PRUNE_JOB_NAME`). The replication check job is updated by CI/CD the same way (`_REPLICATION_CHECK_JOB`, `REPLICATION_CHECK_JOB_NAME`); the application pipelines must support these variables before cdktn sets them (see [operations.md](../operations.md), "Replication monitoring").

The ECS service ignores task definition changes (CI/CD deploys new revisions). A changed environment is registered as a new revision of the family, which the application's `buildspec.yml` uses as the base of its next deployment (`TASK_FAMILY`).

## Naming

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `PROJECT_NAME` (`src/config/naming.ts`) | Prefix of generated default names | string | `multicloud` | Default name: `<PROJECT_NAME>-<cloud>-<resource type>[-<key>]`, adjusted to the resource's naming rules (characters, length). Not related to the Google Cloud `PROJECT_NAME` in `src/config/shared/google/common.ts` |

## Credentials and secrets (repository root)

| File | Content |
|---|---|
| `.env` | Tool versions only (`NODE_VERSION`, `TERRAFORM_VERSION`, `OPENTOFU_VERSION`). Used for the image build and for `${}` in `compose.yaml` |
| `.env.<env>` | Credentials and secrets of one environment (copy `.env.ENV.sample`). Ignored by Git |

| Variable | Description | Used by | Notes |
|---|---|---|---|
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | AWS credentials | AWS provider | Account must match `accounts.awsAccountId` when set |
| `ARM_SUBSCRIPTION_ID`, `ARM_CLIENT_ID`, `ARM_CLIENT_SECRET`, `ARM_TENANT_ID`, `ARM_ENVIRONMENT` | Azure service principal | azurerm provider | `ARM_ENVIRONMENT`: `public` etc. |
| `GOOGLE_CLOUD_KEYFILE_JSON` | Path of the service account key file inside the container | Google provider | One key per environment |
| `GOOGLE_CLOUD_PROJECT` | Project ID | Google provider | The project actually used is `PROJECT_NAME` in `src/config/shared/google/common.ts` |
| `AWSDB_ROOT_USER`, `AWSDB_ROOT_PASSWORD` | Master user of RDS / Aurora | `src/config/backend/aws/aurorards/aurorards.ts` | |
| `GOOGLEDB_ROOT_USER`, `GOOGLEDB_ROOT_PASSWORD` | Admin user of Cloud SQL | `src/config/backend/google/cloudsql/cloudsql.ts` | |
| `AZUREDB_ROOT_USER`, `AZUREDB_ROOT_PASSWORD` | Admin user of Azure Database for PostgreSQL | `src/config/backend/azure/azuredatabase/database.ts` | |
| `AZURE_APPGW_SSL_CERT_PASSWORD` | Password of the PFX certificate | `src/config/shared/azure/applicationgateways.ts` | Only for the HTTPS pattern that imports a PFX |
| `GOOGLE_AZURE_VPN_PRESHARED_KEY` | Pre-shared key | `src/config/backend/vpn/addressplan.ts` | |
| `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` | Object ID of the DevOpsInfrastructure service principal | `src/config/shared/azure/cicd.ts` | Azure CI/CD only. Not secret, but tenant-specific: kept out of Git |
| `ALERT_EMAILS` | Addresses of the alerts (comma-separated) | `src/config/shared/notifications.ts` (`ops` target of every cloud) | Kept out of Git |
| `FRONTEND_ALERT_EMAILS` | Addresses of the frontend alerts (comma-separated), optional | `src/config/frontend/notification.ts` (default: `ALERT_EMAILS`) | Kept out of Git. See [frontend.md](frontend.md) |
| `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` | Object IDs (comma-separated) allowed to set the Key Vault secrets | `src/config/backend/azure/secret.ts` (`secretsOfficerPrincipalIds`) | Not secret, but tenant-specific: kept out of Git |
| `ORIGIN_VERIFY_TOKEN` | Optional. Value of the `X-Origin-Verify` header that the frontend sends to the API; empty: no check. Letters and digits only, 32 to 128 characters | `src/config/shared/apicontainer.ts` (`token`) | Secret. See [operations.md](../operations.md), "Secrets" |
| `SESSION_SECRET` | Key that signs the login sessions of the API (at least 32 bytes, `openssl rand -hex 32`). Required by the API on a cloud with a database; the same value in every cloud | `src/config/shared/apicontainer.ts` (`session.secret`) | Secret. See [operations.md](../operations.md), "Session secret and allowed origin" |
| `ALLOWED_ORIGIN` | Origin of the frontend site (scheme and host, no path or trailing slash) that the API accepts in the `Origin` header of POST requests. Unset: `https://<the site's public name>`; empty and unset alike, the default is used | `src/config/shared/apicontainer.ts` (`session.allowedOrigin`); the public name in `src/config/shared/frontendname.ts` | Change the public name in that one file; `ALLOWED_ORIGIN` overrides the origin. See [operations.md](../operations.md) |

Quoting: Docker Compose reads `.env.<env>`. Wrap values that contain `$` in **single quotes** (otherwise `$...` is expanded, even inside double quotes), and values that contain ` #` in quotes.
