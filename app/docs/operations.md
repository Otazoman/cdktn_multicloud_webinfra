# Operations

[日本語](operations.ja.md)

Deploy / destroy procedures and known issues. Run all commands inside the
`cdktn-webinfra` container of the environment, from `/app`
(see getting-started.md, "Environments").

## Environments

Each container works on one environment (`DEPLOY_ENV`, set when the container
is started) with that environment's credentials (`.env.<env>`), settings
(`byEnv` in `src/config/`) and state (`state/<env>/base.tfstate`, `backend.tfstate` and `frontend.tfstate`, see Stacks).

```bash
# on the host
DEPLOY_ENV=stg docker compose -p cdktn-stg up -d
docker compose -p cdktn-stg exec cdktn-webinfra bash
# in the container
echo "$DEPLOY_ENV"   # check the environment before diff / deploy / destroy
```

Run only one environment at a time: the containers share `app/` and its
`cdktf.out/`.

## Stacks

The app has three stacks (`app.ts`):

| Stack | Contents | State |
|---|---|---|
| `base` | Public DNS zones of the clouds (`src/config/publiczones.ts`, features.dns) and their NS records in the parent zone | `state/<env>/base.tfstate` |
| `backend` | Everything else: networks, databases, platforms, load balancers, DNS A records, private DNS | `state/<env>/backend.tfstate` |
| `frontend` | Frontend sites (`src/config/frontend/`): AWS static sites (S3 bucket, CloudFront, certificate, DNS records of the site), Google static sites (Cloud Storage bucket, global load balancer, certificate, DNS records of the site) and Azure static sites (storage static website, Application Gateway, certificate; Let's Encrypt with Key Vault and a renewal job); a public name with weighted Route 53 records and health checks (`src/stacks/frontend/publicname.ts`); certificate monitoring (`src/stacks/frontend/monitoring.ts`) | `state/<env>/frontend.tfstate` |

The backend and the frontend look the zones up by name, so `base` is deployed
first and destroyed last. The frontend does not depend on the backend. The
commands of this guide name all three stacks:

```bash
cdktn diff base backend frontend      # review the plan of the three stacks
cdktn deploy base backend frontend
cdktn destroy frontend backend base   # frontend and backend first, then base
```

To deploy, diff or destroy only the frontend (it needs only `base`), set
`CDKTN_STACKS` for the command:

```bash
CDKTN_STACKS=base,frontend cdktn diff base frontend
CDKTN_STACKS=base,frontend cdktn deploy base frontend
CDKTN_STACKS=base,frontend cdktn destroy frontend base
```

`cdktn` synthesizes every stack of the app, even when the command names only some.
`CDKTN_STACKS=base,frontend` leaves the backend out of the app, so a configuration error
of the backend does not stop the run, and `destroy frontend base` does not need `backend`.
Without the variable, `cdktn destroy frontend base` fails with "The following dependant
stacks are not included in the stacks to run: backend". The same works for the backend
alone with `CDKTN_STACKS=base,backend`. Set the variable on the command line only, not in
`.env.<env>`.

Notes on the Google static sites (`src/config/frontend/google/`):

- A bucket with objects is not deleted unless its `forceDestroy` is `true`. The
  example sets it to `true` in dev only (`byEnv`); in other environments empty the bucket
  before `cdktn destroy`, or the destroy fails.
- A Google-managed certificate (`CERTIFICATE_MANAGER`) is issued only after its DNS
  records exist and Google has checked them. The first deploy of the load balancer
  can finish before the certificate is active, and HTTPS then fails until it is.
  The issuance time has not been measured yet.

Notes on the Azure static sites (`src/config/frontend/azure/`):

- The resource group of the frontend must exist before the first deploy. cdktn does not
  create it: `az group create --name rg_multicloud --location "Japan East"` (the name is
  `frontendAzureNetworkConfig.resourceGroupName` in `src/config/frontend/azure/network.ts`).
- The Basic SKU is a preview: register the feature once per subscription and wait until
  it shows `Registered`, then register the provider:
  `az feature register --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku`,
  `az feature show --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku --query properties.state`,
  `az provider register --namespace Microsoft.Network`.
- A storage account is deleted with its content. Keep a copy of the site elsewhere before
  `cdktn destroy` if the content must be kept.
- The Key Vault of the frontend (Let's Encrypt only) is reachable from the internet with RBAC
  only. Its certificates are renewed by the renewal job of the frontend's Container Apps
  environment; a failed job is visible in the job's execution list (`az containerapp job execution list`).

Frontend CI/CD (optional, `src/config/frontend/cicd.ts`; off by default, flag `frontendCicd` in `src/config/commonsettings.ts`). Each cloud builds the site with its own service on a push to the environment's branch of `Otazoman/multipleclouds-frontend-app`, and uploads it to the cloud's site:

1. Make sure the connections the backend uses (AWS CodeConnections `multicloud-github`, Google Cloud Build `multicloud-github`, Azure DevOps GitHub service connection) cover the frontend repository too. No new connection is needed.
2. Put the repository's `buildspec.yml`, `cloudbuild.yaml` and `azure-pipelines.yml` in place (the build definitions are in the frontend repository).
3. Set `frontendCicd: true` for each cloud that should build the site in `src/config/commonsettings.ts`.
4. `CDKTN_STACKS=base,frontend cdktn diff base frontend`, then `CDKTN_STACKS=base,frontend cdktn deploy base frontend`.
5. A new site is empty until each pipeline has run once by hand: start the CodeBuild project, the Cloud Build trigger (Run trigger) and the Azure DevOps pipeline, and check that each uploads to its site.

Details: [configuration/frontend.md](configuration/frontend.md), "CI/CD of the site".

In the text, `cdktn deploy`, `cdktn diff` and `cdktn destroy` without stack
names mean the commands above. To run one stack alone, add
`--ignore-missing-stack-dependencies`, e.g.
`cdktn deploy backend --ignore-missing-stack-dependencies`.

**Existing deployments:** the public zones of an environment deployed before
this split are in its old state. Moving them to `base` (state migration) is
not supported: destroy such an environment with the previous version first,
then deploy this layout (`cdktn deploy base backend frontend`).

Deployments made before per-environment state (state in `terraform.app.tfstate`)
are not migrated either: destroy them with the previous version first, then
deploy this layout. For this layout, put the credentials and secrets into
`.env.<env>` (template: `.env.ENV.sample`), keeping only the tool versions in `.env`.

## Build an environment

A first deployment (or a deployment after a destroy): the infrastructure
steps here, with the application repository's steps in between (its
getting-started, "Overview").

`cdktn deploy` runs three times, because two settings can be turned on only
after work outside cdktn. The **build stage** of the environment selects
them (`src/config/buildstage.ts`). Set it in the cdktn container with
`npm run build-stage -- <stage>`; `npm run build-stage` shows it. It is
kept in `state/<env>/build-stage.json`, next to the Terraform state (not in
Git); without the file the stage is 1.

| Stage | Deploy | API container settings (`src/config/shared/apicontainer.ts`) | Why not earlier |
|---|---|---|---|
| 1 | 1st (step 3) | `azureSecretReady`, `readinessProbe`, `journalPrune.enabled` and `replicationMonitoringConfig.job.enabled` off | — |
| 2 | 2nd (step 5), after the secrets | `azureSecretReady` on | The Azure Container App cannot start without the Key Vault secret, which can be set only after the 1st deploy created the vault (from inside the VNet; cdktn cannot create it, unlike the dummy values of AWS and Google Cloud) |
| 3 | 3rd (step 8), after CI/CD has deployed the API on every cloud | All three on | The placeholder images answer only `/` (health checks on `/readyz` would fail). The journal pruning and replication check jobs are created here as well, so that they start with the API's image |

Only `readinessProbe` strictly needs the 3rd deploy. The pruning jobs could
be created earlier (AWS and Google Cloud from the 1st deploy, Azure from the
2nd, since its job needs the Key Vault secret): they would start with the
placeholder image, and CI/CD switches them to the API's image. But a
scheduled run before the API is deployed would fail, so they come with
`readinessProbe`.

The frontend stack does not depend on the build stages (`src/stacks/frontend/`
and `src/config/frontend/` do not use `src/config/buildstage.ts`), so it is
deployed the same way at every stage.

| # | Step | Where |
|---|---|---|
| 1 | One-time preparation: `.env.<env>` (including `AZURE_KEYVAULT_SECRETS_OFFICER_IDS`, your object ID for the Key Vault), the cloud permissions and APIs, and the delegation from the parent zone: the IAM role of the parent account and `state/<env>/parent-dns.json` (without the file, register the NS records by hand during the deploy) | [getting-started.md](getting-started.md), "Public DNS sub-domain delegation" |
| 2 | `npm run build-stage` shows stage 1 (`npm run before-destroy` sets it back; otherwise `npm run build-stage -- 1`). After a destroy, also change the names that cannot be reused yet ("Deploy again after a destroy" below) | cdktn container, config files |
| 3 | `cdktn diff base backend frontend`, then `cdktn deploy base backend frontend` ("Deploy" below) | cdktn container |
| 4 | Set the passwords on every cloud: `scripts/secrets-set.sh <cloud>` (application repository; "Secrets" below) | AWS and Google Cloud: Cloud Shell or their VM; Azure: its VM |
| 5 | `npm run build-stage -- 2`, then `cdktn deploy base backend frontend`. A cluster without the private DNS (`hostZones` off): `npm run build-stage -- 2 --azure-db-ip <ip>` (below) | cdktn container |
| 6 | Set up the databases and create the first user (application repository, getting-started): a cluster with `scripts/cluster-setup.sh <cloud>` on one VM, clouds alone with `scripts/node-setup.sh <cloud>` on each cloud's VM. The setup asks for the first user when none exists. Without the private DNS, put the line the deploy printed (output `cluster-setup-hosts`) before the command | VM (Node.js 24 needed for the first user) |
| 7 | Deploy the API: right after the infrastructure is built there is no new commit to merge, so run `scripts/run-pipelines.sh` (application repository, getting-started). It starts the API and frontend pipelines of every cloud on `dev`, waits and prints one result table. Pipelines: `api-service-cicd` (`src/config/backend/aws/cicd.ts`), `github-push-trigger` (`src/config/backend/google/cicd.ts`), `multicloud-api-deploy` (`src/config/shared/azure/cicd.ts`) and the frontend ones. The build results are also emailed ("Alerting" below) | Machine signed in to the three CLIs (the VM works) |
| 8 | `npm run build-stage -- 3`, then `cdktn deploy base backend frontend`: the load balancers and platforms use `/readyz` and `/healthz`, and the journal pruning jobs are created. Every deploy prints the API's health check URL behind each load balancer (output `api-health-urls`; `cdktn output` prints it again). On AWS with the origin check (`verifyOrigin`), the URL answers 403 without the `X-Origin-Verify` header: call it with `curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" <url>` | cdktn container |

Later releases of the API need no `cdktn deploy`: merging into the
environment's branch is enough. The stage stays 3.

### A cluster without the private DNS

The private DNS (`hostZones`) is the normal setup. To save its cost (e.g. in
dev), a cluster also works without it: the APIs and the databases reach
AWS by the Aurora cluster endpoint (public DNS answers its private IP) and
Google Cloud by the Cloud SQL private IP, both set by cdktn, and Azure by
its database's private IP, which cdktn cannot look up: record it at step 5.

```bash
# After the 1st deploy (Cloud Shell or any machine signed in to Azure)
az network private-dns record-set a list -g rg_multicloud \
  --zone-name privatelink.postgres.database.azure.com \
  --query '[].aRecords[0].ipv4Address' -o tsv
# Step 5, in the cdktn container (kept at stage 3)
npm run build-stage -- 2 --azure-db-ip <ip>
cdktn deploy base backend frontend
```

The deploy prints the database addresses for the database scripts (output
`cluster-setup-hosts`, e.g. `NODE_AWS_HOST=... NODE_GOOGLE_HOST=...
NODE_AZURE_HOST=...`; `cdktn output` prints it again). At step 6, put that
line before the command: `NODE_AWS_HOST=... NODE_GOOGLE_HOST=...
NODE_AZURE_HOST=... scripts/cluster-setup.sh aws`.

If the Azure database's address changes (e.g. after a high availability
failover; nothing detects it: the replication from Azure stops and the APIs
log connection errors), record the new one (`npm run build-stage -- <current
stage> --azure-db-ip <ip>`), `cdktn deploy` (the APIs), and run
`scripts/cluster-setup.sh` again with the new line (the subscriptions).

## Deploy

```bash
cdktn diff base backend frontend     # always review the plan first
cdktn deploy base backend frontend
```

## Destroy

```bash
npm run before-destroy   # removes from the state what is deleted with its parent
cdktn destroy frontend backend base
```

`before-destroy` (`scripts/before-destroy.sh`) removes the Azure PostgreSQL
server parameters from the Terraform state: destroying them resets them on
the server, which fails while the database has logical replication slots
("Azure — PostgreSQL: server parameter cannot be reset" below). They are
deleted with the server. Nothing is changed in the clouds.

Some managed services release resources asynchronously, so a destroy may stop
with errors even though the dependency order is correct. Check the known issues
below and run `cdktn destroy` again when indicated.

When one cloud has to wait (e.g. the Google Cloud subnet below, 1-2 hours),
Terraform stops at the first error and the other clouds' resources remain.
Destroy the other clouds first, then the waiting one later with
`cdktn destroy`:

```bash
cd /app/cdktf.out/stacks/backend
# Azure (aws_ for AWS); the plan lists what is destroyed: answer yes
terraform destroy $(terraform state list | grep -E '^(azurerm_|azuredevops_)' | sed 's/^/-target=/')
```

Resources that depend on them (e.g. the other clouds' VPN connections to
Azure) are destroyed too; Terraform warns that the destroy is partial.

### Deploy again after a destroy

Some names cannot be reused for a while after their resource is deleted, and
the values stored in deleted resources are gone. Before `cdktn deploy`:

| # | What | Why / how |
|---|---|---|
| 1 | Google Cloud: change the Cloud SQL instance `name` (`src/config/backend/google/cloudsql/cloudsql.ts`) | A deleted instance name cannot be reused for about a week. Use a new date and time suffix (e.g. `cloudsql-postgres-instance-2026-1018-1500`). Nothing else refers to the name: the API gets the instance's address at deploy time, and the private DNS name (`aRecordName`) stays. Commands that name the instance (e.g. `gcloud sql instances describe`) take the new name |
| 2 | Google Cloud: log bucket IDs, only when `googleUseLogBuckets` is `true` | A deleted bucket ID cannot be reused for 7 days ("Logging" above). dev keeps it `false` |
| 3 | Azure: the Key Vault name, only if the deploy fails because it exists | The provider purges the soft-deleted vault on destroy. If that did not happen (e.g. no purge permission), purge it: `az keyvault purge --name <vault name>` |
| 4 | Build stage 1: `npm run before-destroy` sets it back before the destroy (check with `npm run build-stage`) | The new Key Vault has no secret yet (a Container App referencing it cannot start), and the containers run the placeholder images until CI/CD deploys the API |

After the deploy, as on the first deployment: set the secrets again
("Secrets" below; the values were deleted with the stores), set the
database up again (application repository: getting-started, "Set up the
databases"), deploy the API (run the pipelines once, as above), and follow
the build stages (steps 4-8 of "Build an environment").

## Logging

Logs are switched on / off per resource with `logs`, and their retention is
set where they are stored.

| Cloud | Resource | Switch | Stored in | Retention |
|---|---|---|---|---|
| AWS | VPN tunnels | `customerGateways.<peer>.logs` (`src/config/backend/aws/vpn.ts`) | Log group (`logGroupName`) | Per log group (`src/config/backend/aws/cloudwatchlogs.ts`) |
| AWS | ECS | Always on | Log group (`cloudwatchLogGroupName`) | Per log group |
| Google Cloud | VPN gateways and Cloud Routers | `logs` / `logBucket` (`src/config/backend/google/vpn.ts`) | Log bucket (`src/config/backend/google/cloudlogging.ts`) | Per log bucket (`retentionDays`) |
| Google Cloud | Cloud Run | `logs` / `logBucket` per service (`src/config/backend/google/cloudrun.ts`) | Log bucket | Per log bucket |
| Azure | VPN gateway | `logs` (`src/config/backend/azure/vpn.ts`) | Log Analytics Workspace, `AzureDiagnostics` table | Per table (`azureMonitorConfig.deferredTableRetention`, from build stage 3) |
| Azure | Container Apps environments | `azureAcaEnvironmentDefaults` / `azureAcaEnvironmentSettings` (`src/config/backend/azure/containerapps.ts`) | Log Analytics Workspace, `ContainerAppConsoleLogs` / `ContainerAppSystemLogs` | Per table |

- Google Cloud: with `logs: true` the logs are routed to the log bucket and
  excluded from the `_Default` bucket, so they are stored (and charged) once.
  With `logs: false` they are only excluded (not stored).
- Google Cloud: a deleted log bucket stays in `DELETE_REQUESTED` for 7 days and
  its ID cannot be reused. To deploy again within 7 days of a destroy, set a
  different `bucketId` in `src/config/backend/google/cloudlogging.ts`, or restore the
  bucket within the 7 days (`gcloud logging buckets undelete <bucket ID>
  --location=<location>`, then `terraform untaint` the bucket if the failed
  deploy marked it tainted). For environments that are destroyed and deployed
  again often (as `dev` by default), set `googleUseLogBuckets` to `false`: logs then stay in the
  `_Default` bucket (30 days) and no log buckets are created. The bucket
  location cannot be changed after creation, and retention beyond 30 days is
  charged.
- Azure: VPN gateway logs only support the shared `AzureDiagnostics` table, so
  its retention applies to every resource that sends logs in "Azure
  diagnostics" mode. Removing an entry from `tableRetention` resets the table
  to the workspace retention.
- Azure: Azure creates the `AzureDiagnostics` table only when the first log
  arrives, and its retention cannot be set before (the deploy fails with
  `ResourceNotFound: The specified table: 'AzureDiagnostics' was not found`).
  Its retention is therefore in `deferredTableRetention` and is set only when
  the Azure VPN gateway is built with `logs` and the build stage is 3; until
  then the table uses the workspace retention. The gateway logs its
  configuration when the gateway and the connections are created (stage 1),
  and the log shows up after some minutes. If the VPN is enabled for the
  first time at stage 3, the gateway and the retention are created in the
  same deploy and it fails with this error: wait until the gateway's logs
  arrive (minutes, at times longer) and run `cdktn deploy` again.
- AWS: changing `logOutputFormat` (`text` / `json`) of existing VPN tunnels
  interrupts each tunnel for several minutes. ECS Container Insights
  (`awsEcsClusterSettings` in `src/config/backend/aws/ecs.ts`) and the awslogs mode
  (`logMode` / `logMaxBufferSize` per service) use the account settings unless
  set.

## Autoscaling

Scaling is set per workload in its config file.

| Cloud | Config | Settings |
|---|---|---|
| AWS ECS | `autoScaling` per service (`src/config/backend/aws/ecs.ts`) | `minCapacity` / `maxCapacity`, target tracking on `cpuThreshold` / `memoryThreshold` (%) and `requestCountPerTarget` (ALB requests per task; ROLLING deployments with `targetGroupName` on an ALB only), cooldowns |
| Google Cloud Run | per service (`src/config/backend/google/cloudrun.ts`) | `minInstances` / `maxInstances`, `maxInstanceRequestConcurrency` (default 80). Cloud Run scales on CPU utilization and concurrency; the CPU target cannot be set |
| Azure Container Apps | per app (`src/config/backend/azure/containerapps.ts`) | `minReplicas` / `maxReplicas`, `scaleRules` (`http` / `tcp`: concurrent requests, `cpu` / `memory`: utilization %). Without rules: HTTP, 10 concurrent requests per replica. CPU / memory rules cannot scale to zero. The API keeps at least 1 replica (`minReplicas: 1`): with 0, the first request after an idle period waits for a replica to start |

## Log archive

Container logs are archived to object storage per cloud when
`clouds.<cloud>.features.logArchive` is enabled. The bucket / storage account
name is required (globally unique) and lifecycle rules move old logs to cheaper
storage and delete them.

| Cloud | Config | How | Archived logs |
|---|---|---|---|
| AWS | `awsLogArchiveConfig` (`src/config/backend/aws/monitoring.ts`) | `mode: "firehose"`: subscription filter → Firehose → S3 (continuous, `<prefix>/YYYY/MM/DD/HH/`, gzip). `mode: "export"`: EventBridge Scheduler → Lambda (`assets/lambda/cwl-export`) → export task → S3 (daily, `<prefix>/YYYY/MM/DD/`) | `logGroups` (names from `cloudwatchlogs.ts`) |
| Google Cloud | `googleLogArchiveConfig` (`src/config/backend/google/monitoring.ts`) | Log sink → Cloud Storage (hourly batches) | Cloud Run services (`cloudRunServices`, default: all built) or `filter` |
| Azure | `azureLogArchiveConfig` (`src/config/backend/azure/monitoring.ts`) | Diagnostic settings of the Container Apps environments → storage account (`insights-logs-<category>`, hourly) | Environments with `logs: true` (`acaEnvironments`, default: all) |

- `deleteOnDestroy: true` (default) deletes the archive with its contents on
  destroy. With `false`, S3 / Cloud Storage keep `force_destroy = false` and
  the Azure storage account gets `prevent_destroy`: destroy then fails (while
  the bucket is not empty on AWS / Google Cloud). To keep the archive, remove
  it from the state before destroying.
- AWS `export` mode: each run exports the last full UTC day that ended at least
  12 hours ago (log data can take up to 12 hours to become exportable). Export
  tasks run one at a time per account; the Lambda stops after 15 minutes, so
  keep the number of log groups small or use `firehose`.
- AWS `firehose` mode: a log group can have at most 2 subscription filters.
- Azure: the archive storage account accepts HTTPS only (TLS 1.2 or later) and
  is encrypted at rest with Microsoft-managed keys. `infrastructureEncryption:
  true` adds double encryption; it can only be set when the account is created
  (changing it replaces the account and deletes the archived logs).

## Azure — Let's Encrypt certificate of the Application Gateway

With `mode: "LETS_ENCRYPT"` (`src/config/shared/azure/applicationgateways.ts`), the
deploy starts the renewal job once and waits for the certificate
(`[cert-job-wait]` lines); afterwards the job runs daily and renews the
certificate 30 days before it expires. Nothing has to be done.

```bash
# Host Azure CLI: executions of the job, and run it now
az containerapp job execution list -n <job name> -g <resource group> -o table
az containerapp job start -n <job name> -g <resource group>
```

Logs (Log Analytics): `ContainerAppConsoleLogs_CL | where ContainerJobName_s == "<job name>"`
(`[cert-renew]` lines). If the deploy fails while waiting, check the logs
(usually the DNS delegation of the public zone, or role assignments still
propagating) and run `cdktn deploy` again. Each new environment uses one of
the 5 certificates Let's Encrypt issues for the same names per 7 days; set
`acmeServer: "staging"` to rebuild more often (browsers do not trust it).

The frontend's Application Gateways (`mode: "LETS_ENCRYPT"` in
`src/config/frontend/azure/`) work the same way: each has its own renewal job in
the frontend's Container Apps environment (`frontend-cert-env`), with the same
schedule and renewal window (`src/config/shared/azure/certrenewal.ts`). See
[configuration/frontend.md](configuration/frontend.md).

## WAF of the Azure API

The API's Application Gateways (`plain-https-appgw` and `plain-http-appgw` in
`src/config/shared/azure/applicationgateways.ts`) use the WAF (sku `WAF_v2`, in dev
only for now) with the Microsoft Default Rule Set 2.2 (`Microsoft_DefaultRuleSet` 2.2) in
Prevention mode. OWASP 3.2 can still be chosen with `ruleSetType` and `ruleSetVersion` in `wafConfig`. The WAF log goes to the
table `AGWFirewallLogs` of the Log Analytics workspace (`wafLogs`; the table is
created with the first log).

To look for false positives (requests of the app that the WAF refuses), query the
table in Log Analytics:

```kql
AGWFirewallLogs | where TimeGenerated > ago(1h) | take 50
```

Read the rule and the action of each entry from the columns of the result (see
Microsoft's reference of the table).

To check a change of the app in Detection mode, set `firewallMode: "Detection"` in
`wafConfig` of the gateway, deploy the backend stack, and use the app. In Detection
mode the WAF only logs. Then set `firewallMode` back to `"Prevention"` and deploy the
backend stack again. During Detection the gateway does not refuse requests without the
`X-Origin-Verify` header: only the API does.

When a managed rule refuses a correct request of the app, turn off that rule instead
of the WAF: write its rule group and rule ID from the log into `disabledRules`
(`API_GATEWAY_WAF` in `src/config/shared/azure/applicationgateways.ts`) and deploy the
backend stack:

```ts
disabledRules: { SQLI: ["942100"] },
```

Removing the entry and deploying again turns the rule back on. The managed rules add up a
score. When it is too high, the request is refused and the log shows rule `949110`
(`Inbound Anomaly Score Exceeded`). That is only the total: look for the other rules that
matched the same request. The rule group names of
Microsoft_DefaultRuleSet 2.2 (for example `SQLI`, `XSS`, `PROTOCOL-ENFORCEMENT`) differ
from the OWASP names (`REQUEST-942-APPLICATION-ATTACK-SQLI`). Rule groups and IDs belong
to one rule set, so check `disabledRules` when you change `ruleSetType` or
`ruleSetVersion`. The rule groups and IDs are listed in
[Microsoft's reference](https://learn.microsoft.com/en-us/azure/web-application-firewall/ag/application-gateway-crs-rulegroups-rules).

## WAF and rate limits

The API has a web application firewall (WAF) and a rate limit per client IP address on each cloud. Both are switched in the settings file `src/config/shared/waf.ts`, under `api`. Nothing is hardcoded in the resources: the switches and limits are read from that file.

| Setting | Meaning |
|---|---|
| `api.aws.enabled` | `true` creates the regional web ACL (AWS WAF) and associates it with the API ALB that checks the origin header |
| `api.google.enabled` | `true` creates the Cloud Armor policy on the regional load balancer of the API that checks the origin header |
| `api.azure.enabled` | The SKU of the API Application Gateways: `true` WAF_v2, `false` Standard_v2. The Azure rate limit needs `true` |
| `api.<cloud>.rateLimit` | `true` creates the rate limit rules of that cloud (used only when the cloud's WAF is on) |
| `api.google.disabledRules` | Managed rules turned off on Google because they match correct requests. The IDs are those of the log (`preconfiguredExprIds`). By default `942290` and `942550`, which match every normal GraphQL request |
| `api.managedRules` | `"log"` only records the matches of the managed rules (AWS and Google). `"block"` refuses them |
| `api.rateLimits` | `windowSeconds` (60 or 300), `all` (requests per window for all API paths) and `login` (requests per window for the login path; at most `all`). AWS accepts limits of 10 or more |

The default is off for AWS and Google, and `enabled` for Azure in dev only. With the defaults, the deploy creates no new resource.

The WAF and the rate limits need `ORIGIN_VERIFY_TOKEN` in `.env.<env>`. The rules count only the requests that carry the `X-Origin-Verify` header, because the load balancer answers the others with 403 before they are counted. Without the token, the synthesis stops with an error that does not print the token.

The client's IP address comes from the frontend, not from the client. The frontend sets `X-Client-Ip` (AWS and Google) or `X-Forwarded-For` (Azure) to the address it sees, and overwrites whatever the client sent. The header is set only when the rate limits of that cloud are on.

### How to switch on and off

1. Edit `src/config/shared/waf.ts` (for example, set `api.aws.enabled` to `true`). Keep `managedRules: "log"` at first.
2. **To switch on, deploy the frontend stack first** (`cdktn deploy frontend`), **then the backend stack** (`cdktn deploy backend`). The frontend must already send the client address when the limits start. In the other order, until the frontend is deployed, all users share one limit on Google and the limits do not work correctly on AWS and Azure.
3. **To switch off, use the reverse order**: set the value back to `false`, deploy the backend stack, then the frontend stack.

When the whole environment is built from nothing, the usual order (backend, then frontend) is fine: there are no users yet.

### How to read the matches

- **AWS**: the web ACL sends CloudWatch metrics named after each rule (`api-login-rate-limit`, `api-all-rate-limit`, `AWSManagedRulesCommonRuleSet`, `AWSManagedRulesKnownBadInputsRuleSet`, `AWSManagedRulesSQLiRuleSet`). The sampled requests of the web ACL in the AWS console show each request and the rule it matched. The values of the origin token, cookies and authorization are replaced in the samples (data protection).
- **Google**: the Cloud Armor policy (default name `<PROJECT_NAME>-google-armor-policy-api-<load balancer name>`) writes its matches to the load balancer's request log in Cloud Logging. Read the rule priority and the preview flag of the entry (the field names are in Google's Cloud Armor logging reference). The request log of the API is written only while the policy is on. After switching off, Google may keep the log setting of the backend service: turn it off in the console if you do not need it.
- **Azure**: the table `AGWFirewallLogs` of the Log Analytics workspace (see "WAF of the Azure API" above). The rate limit rules are `ApiLoginRateLimit` (priority 3) and `ApiAllRateLimit` (priority 4).

### From log to block

1. Deploy with `managedRules: "log"` and use the app. Check the metrics or logs above for matches of correct requests.
2. If the log shows matches of correct requests, do not switch to `"block"` yet. Google: add the rule ID to `api.google.disabledRules`, deploy the backend stack and check again: the log shows only the first rule that matched, so another one can be behind it. AWS: the settings file has no per-rule exception yet, so ask the maintainer.
3. Set `managedRules: "block"` and deploy the backend stack. Check the app again.

The rate limits refuse at once: the limit of the window is counted per client IP address, and a client above the limit gets an answer of **429 Too Many Requests** (Azure: 403 by default). The other clients are not affected. Clients behind the same IP address (for example a company network) share one limit. A limit that is too low refuses correct users, so check the matches before you lower a value.

### Limits of this protection

- The limits count per IP address. A client that uses many addresses is not stopped by them.
- Only requests with the valid token are counted. The token is secret. Anyone who has it can call the API directly and send any `X-Client-Ip` (or `X-Forwarded-For`) value, so the limit does not restrict that person. Change the token as described in "Origin verify token" in the Secrets section.
- The rate limit counts by the address the frontend saw. A client that goes through the frontend cannot change it, because the frontend overwrites it.


### Frontend entry (`frontend`)

The frontend has its own switches under `frontend` in the same file. They are independent of the API's switches, so you can turn on either one alone.

| Setting | Meaning |
|---|---|
| `frontend.aws.enabled` | `true` attaches a CloudFront web ACL (scope CLOUDFRONT, created in us-east-1) to each built distribution |
| `frontend.google.enabled` | `true` attaches a global Cloud Armor policy to the `/api` backend service of each built site that has an API route |
| `frontend.azure.enabled` | `true` makes the entry gateways WAF_v2, with the same policy as the API (Microsoft DRS 2.2, Prevention) and a rate limit rule. `false` keeps Basic |
| `frontend.rateLimits.windowSeconds` | The window: 60 or 300 seconds |
| `frontend.rateLimits.all` | Requests per window for each client IP address. With AWS on, at least 10 |

What is protected: every request to the entry, that is the static files and the `/api` route. Requests to `/api` pass the entry's limit and then the API's limit. So `frontend.rateLimits.all` must be larger than `api.rateLimits.all`. Otherwise the entry refuses the users first and the API's own limit never applies.

- **429 or 403**: AWS and Google answer **429 Too Many Requests** over the limit. Azure's rule action is Block, which answers **403** by default, so a user over the limit gets 403 on Azure.
- **Static files on Google are not rate limited**: they come from a backend bucket, and a backend bucket takes no Cloud Armor rate rule. Only `/api` is limited there. `enableCdn` (`src/config/frontend/google/staticsites.ts`) lets Cloud CDN answer repeated reads from the edge. That lowers the load on the bucket, but it does not limit the requests. AWS and Azure limit the static files too.
- Clients behind the same IP address share one limit, as in the API.
- The frontend switches do not need the deploy order of the API switches (frontend first, then backend).

**Azure: the SKU change.** Changing a frontend gateway from Basic to WAF_v2 is an update in place in the azurerm provider source (checked in v4.53.0, where the `sku` block has no `ForceNew`). The pinned provider 5.14.0 source could not be read, so confirm with `cdktn diff frontend` before the deploy that the gateway is updated and not replaced. Whether Azure accepts this change on a running gateway is not tested. It is safest to decide before you build the environment.

**Azure: the WAF log.** The WAF log goes to the table `AGWFirewallLogs` only when the frontend has a Log Analytics workspace (it exists when a Let's Encrypt renewal job exists). Otherwise no log is sent. To read the log, add a diagnostic setting for the category `ApplicationGatewayFirewallLog` to the gateway.

**Cost** (while the WAF is on; prices checked on 2026-12-27, see `docs/ai/feat11_waf_design.md` §6):

- AWS: web ACL about 5 USD per month, rule about 1 USD per month, 0.6 USD per million requests. From 2027-02-01 the price changes to an hourly charge per protected resource plus the requests.
- Google: policy about 5 USD per month, rule about 1 USD per month, 0.6 to 0.75 USD per million requests.
- Azure: WAF_v2 instead of Basic costs about 0.5 USD per hour more per gateway at capacity 1 (Basic 0.0243 USD/h, WAF_v2 0.522 USD/h).

## Alerting

Alerting is created per cloud when `clouds.<cloud>.features.alerting` is
enabled in `src/config/commonsettings.ts`. The alerts go to the addresses in
`ALERT_EMAILS` of `.env.<env>` (comma-separated; kept out of this public
repository, `src/config/shared/notifications.ts`); every cloud's notification target
`ops` uses them.

### What is monitored

| Alert | AWS | Google Cloud | Azure | Fires when |
|---|---|---|---|---|
| `api-errors` | Log metric filter on `/aws/ecs/api-service` (`"failed" -"Replication check failed" -"Journal pruning failed"`) and alarm | Log-based metric on the Cloud Run service and alert policy | Log alert on `ContainerAppConsoleLogs` of `backend-api-service` | The API logs an error within 5 minutes (e.g. `Readiness check failed: ...` when its database is unreachable or a migration is missing, `Idle connection to ... failed`) |
| `journal-prune-failed` | Same log group (the job runs the API task definition) | Log-based metric on the Cloud Run job | Log alert on the Container Apps job's logs | The daily journal pruning job failed (`Journal pruning failed: ...`) |
| `replication-check-failed` (from build stage 3) | Log metric filter on `/aws/ecs/api-service` (`"Replication check failed"`) and alarm | Log-based metric on the Cloud Run job and alert policy | Log alert on the Container Apps job's logs | The replication check job found a problem every 5 minutes (`Replication check failed: ...`, see "Replication monitoring" below) |
| Database replication (native metrics) | `aurora-transaction-logs-disk-usage`: `TransactionLogsDiskUsage` of the Aurora cluster | `cloud-sql-disk-utilization`: disk utilization of the Cloud SQL instance | `postgres-replication-lag` (`logical_replication_delay_in_bytes`) and `postgres-storage-percent` (`storage_percent`) of the PostgreSQL server | Aurora: retained WAL above 1 GiB. Google Cloud: disk above 80 %. Azure: replication lag above 1 GiB, storage above 80 % |
| `<load balancer>-5xx` | `HTTPCode_ELB_5XX_Count` and `HTTPCode_Target_5XX_Count` of the ALB | `request_count` of the regional load balancer with response code class 500 | `ResponseStatus` of the Application Gateway, `HttpStatusGroup` 5xx | 10 or more 5xx responses within 5 minutes (from the load balancer, e.g. no healthy API, or from the API) |
| `<load balancer>-latency` | p95 of the ALB's `TargetResponseTime` | p95 of the regional load balancer's `total_latencies` | Average of the Application Gateway's `ApplicationGatewayTotalTime` (the metric has no percentiles) | The response time is above 1 second over 5 minutes |
| `<gateway>-unhealthy-hosts` | — (the uptime check covers it) | — (the uptime check covers it) | `UnhealthyHostCount` of the Application Gateway | The gateway has an unhealthy backend (API replica) over 5 minutes |
| `<load balancer>-uptime` (from build stage 3) | Route 53 health check of `/readyz` (every 30 s, unhealthy after 3 failures), alarm in us-east-1; none for an ALB with the origin check (`verifyOrigin`, see below) | Uptime check of `/readyz` (every 60 s, from Google's checker regions) | Application Insights standard test of `/readyz` (every 5 minutes, from 3 locations) | AWS: the health check is unhealthy. Google: more than 1 region fails for 2 minutes. Azure: 2 or more locations fail. Notices the API is down even without traffic |
| `<site>-api-health` (AWS frontend; from build stage 3 with `ORIGIN_VERIFY_TOKEN`) | Route 53 health check of `/api/readyz` through the site's public name (the AWS record), alarm in us-east-1 | — | — | The AWS API does not answer through the entry. Covers an AWS ALB that requires the header, which its own uptime check cannot send |
| Build results (with the `cicd` feature) | EventBridge rule on the CodeBuild project's state changes (`SUCCEEDED`, `FAILED`, `STOPPED`) to the SNS topic (`buildNotifications`) | Log-match alert policies on the Cloud Build logs: `cloud-build-succeeded` (`DONE`), `cloud-build-failed` (lines starting with `ERROR`); at most one email per 5 minutes each | — (Azure DevOps emails the person who ran the pipeline) | A CI/CD build ends |

`api-errors` is created from build stage 3 only (the placeholder image of stages 1 and 2 logs `failed` for scanner requests).

On AWS, the job runs write to the same log group as the API. The `api-errors` filter excludes their failure lines (`-"Replication check failed"`, `-"Journal pruning failed"`), so a failed job fires only its own alert (`journal-prune-failed` or `replication-check-failed`), not `api-errors`.

### Replication monitoring

The replication check job (`node dist/replication-check.js`, application `src/replication-check.ts`) runs every 5 minutes on every cloud with a database, from build stage 3, with the API's image and settings. It reads the replication state of its own node (`ops.replication_health()`): the slots' retained WAL, the subscriptions' state and the time since the last received message. It fails with `Replication check failed: ...` and exit code 1 on any problem, which the `replication-check-failed` alert matches. The thresholds are in `src/config/backend/replicationmonitoring.ts` (`replicationMonitoringConfig.thresholds`: 1 GiB of retained WAL, 10 minutes without a message, 80 % disk usage for the database alarms) and are passed to the job as `REPLICATION_MAX_SLOT_WAL_BYTES` and `REPLICATION_MAX_RECEIVE_DELAY_MINUTES`. Like the journal pruning job, CI/CD updates its image with the API's (`_REPLICATION_CHECK_JOB` in Google Cloud Build, `REPLICATION_CHECK_JOB_NAME` in Azure Pipelines). The application pipelines must support these first (merge order: application repository, then cdktn; see the implementation report).

The load balancer alerts are written for both the HTTP and the HTTPS load
balancer of each cloud; only the one that is built gets them, so switching
between them needs no change in the alerts.

The uptime checks call `/readyz` from the internet at the address of the
built load balancer (its FQDN with the `dns` feature, else its DNS name or
IP; the certificate is not checked). They are created only from build stage
3: before, the placeholder image does not answer `/readyz`. Autoscaling does
not replace them: it changes the number of replicas with the load, but does
not report replicas that fail to start or an API that is down without
traffic.

On AWS, an ALB with the origin check (`verifyOrigin` in `src/config/shared/aws/albs.ts`) gets no uptime check: its health check cannot send the header, and the ALB answers 403 without it. The `<site>-api-health` alarm of the frontend (above) checks `/api/readyz` through the public name instead. It needs `publicName` on the site; without it, the synthesis warns that the AWS API is not watched through the entry.

When an alert fires, look at the API's logs: AWS CloudWatch Logs
`/aws/ecs/api-service`, Google Cloud Logging (Cloud Run service
`web-service-with-lb`, or the job `<PROJECT_NAME>-google-journal-prune`),
Azure Log Analytics `ContainerAppConsoleLogs`. The application repository's
operations guide describes the errors and what to do.

### Configuration

| Cloud | Config | Notification targets | Alarms |
|---|---|---|---|
| AWS | `src/config/backend/aws/monitoring.ts` (`awsAlertingConfig`) | `notificationTargets` (one SNS topic per target, one email subscription per address) | `metricFilters` (log groups from `cloudwatchlogs.ts`), `alarms`, `uptimeCheck` |
| Google Cloud | `src/config/backend/google/monitoring.ts` (`googleAlertingConfig`) | `notificationTargets` (one email notification channel per address) | `logMetrics`, `alertPolicies`, `uptimeCheck` |
| Azure | `src/config/backend/azure/monitoring.ts` | `azureMonitorConfig.actionGroups` | `azureAlertingConfig.logAlerts` (scheduled query rules, v2 API), `azureAlertingConfig.metricAlerts`, `azureAlertingConfig.uptimeCheck` |

- Switching alerts off: `enabled: false` on an entry of `alarms` /
  `alertPolicies` / `metricAlerts` does not create it (default: created);
  `uptimeCheck.enabled: false` creates no uptime checks for that cloud. The
  `alerting` feature (commonsettings.ts) switches all of a cloud's alerts off.
- Uptime check settings: AWS `requestInterval` (30 or 10 seconds) and
  `failureThreshold`; Google `period`, `timeout`, `selectedRegions`,
  `failedRegionsAbove` and `duration`; Azure `frequency` (300, 600 or 900
  seconds), `timeout`, `locationCount` (the first entries of the
  `geoLocations` candidates, population tags such as `apac-jp-kaw-edge`;
  Microsoft recommends at least five) and `failedLocationCount` (Microsoft
  recommends `locationCount - 2`). Azure creates an Application Insights resource
  (`azureMonitorConfig.applicationInsightsName`) on the Log Analytics
  Workspace for the tests.

- Alarms reference notification targets by `key` in `notify`. AWS alarms also
  notify on recovery with `notifyOnOk: true`.
- Alarm targets are written with config names (AWS: metric dimensions such as
  `ClusterName` / `ServiceName`, or `loadBalancer: <ALB name>` for the ALB's
  `LoadBalancer` dimension; Google Cloud: label filters such as
  `resource.labels.service_name`, and `loadBalancer: <name>` to create the
  policy only with that load balancer; Azure: `target: { type: "containerApp"
  | "applicationGateway", name }`, with `dimensions` filters). Unknown keys or
  names stop the synthesis with an error.
- Azure log alerts run against the Log Analytics Workspace of
  `azureMonitorConfig` unless `scopes` is set.
- Google Cloud: an alert policy is created right after its log-based metric;
  if the deploy fails because the metric is not found yet, run it again.

### AWS — confirm email subscriptions

SNS sends a confirmation email to each address after `cdktn deploy`. The
subscription stays `PendingConfirmation` and receives no alarms until the
recipient clicks the link in that email. Check the state in the SNS console
(Topics → the topic → Subscriptions). Terraform cannot confirm subscriptions.

The uptime check alarms use their own topic in us-east-1
(`<topic>-us-east-1`, from build stage 3), so their subscriptions send
another confirmation email; check them in the SNS console of US East (N.
Virginia).

### Frontend certificate monitoring

The `frontend` stack watches the certificates of the frontend sites
(`src/stacks/frontend/monitoring.ts`; thresholds and recipients in
`src/config/frontend/notification.ts`). The alerts go to `FRONTEND_ALERT_EMAILS`
in `.env.<env>` (comma-separated), or to `ALERT_EMAILS` when that is not set.

| Cloud | What is watched | Fires when |
|---|---|---|
| AWS | `DaysToExpiry` alarm per CloudFront certificate (metric and SNS topic in us-east-1) | The certificate has 30 days or less left (`aws.expiryThresholdDays`) |
| Google Cloud | Uptime check of each dedicated site's host name with `validateSsl`, and an alert policy on the SSL certificate lifetime (email channel per recipient) | The certificate has 30 days or less left (`google.expiryThresholdDays`) |
| Azure | Scheduled query alerts (15 minutes, action group) on the renewal job: its `[cert-renew]` failure lines in the console logs, and the errors of `frontend-cert-env` in the system logs | A renewal fails |

The AWS SNS topic sends a confirmation email to each recipient, as the backend
uptime alarms do: confirm it in the SNS console of US East (N. Virginia) (see
"AWS — confirm email subscriptions" above).

## Secrets

The database passwords used by the API and by logical replication (FEAT-01)
are kept in each cloud's secret store. They are created when
`clouds.<cloud>.features.dbs` is enabled. cdktn creates only the store and a
dummy value; the real values are set from the work VMs with the cloud CLIs,
signed in with your own account. Terraform does not change the values
afterwards.

| Cloud | Store | Created by cdktn | Real value | Config |
|---|---|---|---|---|
| AWS | Secrets Manager | Secrets with the value `CHANGE_ME` | `aws secretsmanager put-secret-value` | `src/config/backend/aws/secret.ts` |
| Google Cloud | Secret Manager | Secrets with a first version `CHANGE_ME` | `gcloud secrets versions add` (new version) | `src/config/backend/google/secret.ts` |
| Azure | Key Vault (private endpoint only) | The vault and the role assignments; **no secrets** | `az keyvault secret set` (from the Azure VM only) | `src/config/backend/azure/secret.ts` |

Secret names (default names; see the config files):

| Secret | AWS | Google Cloud | Azure (Key Vault `multicloud-kv-001`; `-stg` / `-prod` appended in other environments) |
|---|---|---|---|
| API role password (`DB_PASSWORD`) | `multicloud-aws-secret-db-api-password` | `multicloud-google-secret-db-api-password` | `db-api-password` |
| Replication role password | `multicloud-aws-secret-db-repl-password` | `multicloud-google-secret-db-repl-password` | `db-repl-password` |

The API role password is **the same on every node**: set the same value in
the `db-api-password` secret of every cloud. Each cloud's API container
reads it for `DB_PASSWORD` and every `DB_<NODE>_PASSWORD`
(`src/config/shared/apicontainer.ts`; application repository: getting-started). The
replication password is also the same on every node.

Azure: the Container App references the Key Vault secret only when
`apiContainerConfig.azureSecretReady` is on (build stage 2 and later); a
Container App cannot start while a referenced secret does not exist. Deploy
at stage 1, set `db-api-password` from the Azure VM, then
`npm run build-stage -- 2` and deploy again.

The values passed to cdktn (`CHANGE_ME`, and the database admin passwords in
`.env.<env>`) are kept in the Terraform state; keep the state on the work
machine only.

### Prerequisites

- A work VM exists in each cloud whose secrets you set: enable
  `clouds.<cloud>.features.vms` in `src/config/commonsettings.ts` and deploy. The
  Azure Key Vault is reachable only through its private endpoint, so the Azure
  values can only be set from the Azure VM (inside the VNet). You can disable
  `vms` again afterwards.
- The work VMs have the AWS CLI v2, the Google Cloud CLI and the Azure CLI
  (installed by `scripts/vm-init.sh` when the VM is created). Check with
  `aws --version`, `gcloud --version`, `az version`.
- Your account has these permissions:
  - AWS: `secretsmanager:PutSecretValue` and `secretsmanager:GetSecretValue`
    on the secrets.
  - Google Cloud: `roles/secretmanager.secretVersionAdder` and
    `roles/secretmanager.secretAccessor` (Secret Manager API enabled, see
    getting-started.md).
  - Azure: `Key Vault Secrets Officer` on the vault. cdktn assigns it to the
    identity that runs cdktn and to the object IDs in
    `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` (`.env.<env>`, comma-separated; your
    own: `az ad signed-in-user show --query id -o tsv`). Add yours and deploy
    before setting the values: without it, `az keyvault secret set` fails
    with `ForbiddenByRbac`. The assignment can take a few minutes to apply.

### Sign in and out on a VM

Sign in with your own account. The commands print a URL; open it in the
browser on your own machine, sign in, and paste the code back when asked.
Sign out when you finish: the credentials are cached in your home directory
on the VM.

| Cloud | Sign in | Sign out |
|---|---|---|
| AWS (console sign-in) | `aws login --remote --region ap-northeast-1` | `aws logout` |
| AWS (IAM Identity Center) | `aws configure sso` (first time), then `aws sso login --use-device-code` | `aws sso logout` |
| Google Cloud | `gcloud auth login --no-launch-browser`, then `gcloud config set project <project-id>` | `gcloud auth revoke --all` |
| Azure | `az login --use-device-code`, then `az account set --subscription <subscription-id>` | `az logout` |

Check that you are signed in before using the CLI, and watch for these:

| Cloud | Check | Pitfall |
|---|---|---|
| AWS | `aws sts get-caller-identity` | Always add `--remote`. Without it, the sign-in page redirects your own browser to `127.0.0.1` (connection refused) while the command on the VM keeps waiting; stop it with Ctrl+C and run it again with `--remote`. Without signing in, commands fail with `NoCredentials` |
| Google Cloud | `gcloud config list account` (your account, not `…-compute@developer.gserviceaccount.com`) | Until you sign in, gcloud uses the VM's default service account, whose access scopes do not allow these commands: `PERMISSION_DENIED: Request had insufficient authentication scopes` (`ACCESS_TOKEN_SCOPE_INSUFFICIENT`). Sign in; do not widen the VM's scopes |
| Azure | `az account show` | — |

### Set the values (first time and when changing a password)

Both passwords have **the same value on every cloud**:

- `db-api-password` (the API role, `app_api`): every API connects to every
  node (application repository, getting-started).
- `db-repl-password` (the replication role, `app_repl`): only the database
  scripts use it; with one value they can run on any one VM and read every
  password from that cloud's own secret store. Clouds that run alone
  (`apiContainerConfig.topology` `independent`) do not use it.

Choose the two values once and keep them (e.g. in your password manager):

```bash
openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 32; echo   # run twice: API, replication
```

Then, on each cloud, signed in to that cloud's CLI only (AWS and Google
Cloud: Cloud Shell or their VM; Azure: its VM, the vault is reachable only
from the Azure VNet), run the application repository's script with the
cloud's name and paste the two values when asked:

```bash
git clone https://github.com/Otazoman/multipleclouds-api-app.git   # or git pull
cd multipleclouds-api-app
scripts/secrets-set.sh aws        # google / azure on the other clouds
```

It checks the sign-in, sets both secrets of that cloud (the values go
through a file readable only by you, not the shell history or the process
list), reads them back to check them and ends with `Done`. Enter at the
replication prompt leaves that secret unchanged. Sign out afterwards.

After changing a password, run the role setup again (next section) so that
the database uses the new value, then restart the API on that cloud.

### Use the values for the database scripts

The database scripts belong to the application repository: see its
getting-started ("Set up the databases"). For a cloud alone,
`scripts/node-setup.sh <cloud>` reads the API password from the cloud's
secret store when the cloud's CLI is signed in on the VM. For a cluster,
`scripts/cluster-setup.sh <cloud>` runs on one VM and reads both passwords
from that cloud's secret store; the databases reach each other by their
private DNS names (Cloud SQL through the peered DNS domains,
configuration/google.md).

### Update the cloud CLIs

`gcloud` and `az` are updated with `sudo apt update && sudo apt upgrade`. The
AWS CLI is updated by running the installer again (Google Cloud VMs do this on
every boot, as `scripts/vm-init.sh` is their startup script):

```bash
cd "$(mktemp -d)"
curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m).zip" -o awscliv2.zip
unzip -q awscliv2.zip && sudo ./aws/install --update
```

### Origin verify token (`ORIGIN_VERIFY_TOKEN`)

`ORIGIN_VERIFY_TOKEN` (optional, in `.env.<env>`) is the value of the
`X-Origin-Verify` header. The frontend entries (CloudFront, the Google global
load balancer and the Azure Application Gateway) add this header when they
forward `/api/*` to the API of the same cloud. The API answers 403 to requests
without it, except `GET /`, `/healthz` and `/readyz`. When the variable is
unset, cdktn creates nothing and neither the load balancer nor the API checks the
header.

The load balancer checks the header before the API does:

- **AWS** (`verifyOrigin` in `src/config/shared/aws/albs.ts`): the ALB answers 403
  to every request without it, on every path, including `/healthz` and `/readyz`.
  No path to the API skips the check.
- **Google Cloud** (`verifyOrigin` in
  `src/config/shared/google/cloudloadbalancing.ts`): the regional load balancer's
  URL map answers 403 to requests without it, except on the paths of `exemptPaths`
  in `src/config/shared/apicontainer.ts` (`/`, `/healthz`, `/readyz`, `/api`,
  `/api/`, `/api/healthz`, `/api/readyz`), which the API also answers without the
  header. So the uptime check of `/readyz` needs no header. The load balancer does
  not check the method; the API does.
- **Azure** (`verifyOrigin` in `src/config/shared/azure/applicationgateways.ts`, with
  the sku `WAF_v2`): the WAF of the API's Application Gateway answers 403 to requests
  without the header or with another value, except on the same `exemptPaths` as on
  Google, so the availability test of `/readyz` needs no header. Plain HTTP requests
  without the header get 403 instead of the redirect to HTTPS (to be confirmed at the
  first deployment). The WAF is in Prevention mode; see [WAF of the Azure API](#waf-of-the-azure-api).
  With the sku `Standard_v2` the gateway checks nothing and only the API does.

The value must be 32 to 128 letters and digits (the ALB matches header values
case-insensitively and treats `*` and `?` as wildcards). The synthesis stops with
an error otherwise, in every environment; the error does not print the value.

Generate the value once and keep it in `.env.<env>` (not in Git):

```bash
openssl rand -hex 32
```

When the variable is set and the cloud's `features.dbs` is on, cdktn creates the
secret that holds the value. Unlike the database passwords, cdktn sets the real
value and keeps it up to date; you do not set it from the work VM.

| Cloud | Where the value is kept |
|---|---|
| AWS | Secrets Manager secret `<PROJECT_NAME>-aws-secret-origin-verify-token`, and the condition of the ALB's listener rule (readable by anyone who may view the rules) |
| Google Cloud | Secret Manager secret `<PROJECT_NAME>-google-secret-origin-verify-token`, and the condition of the regional load balancer's URL map (readable by anyone who may view the load balancer) |
| Azure | Secret `origin-verify-token` of the API Container App, and the condition of the custom rules of the WAF policy of the API's gateway (readable by anyone who may view the WAF policy). The Key Vault is reachable only through its private endpoint, so the value is not stored there |

The API container gets the value as the environment variable
`ORIGIN_VERIFY_TOKEN`. The scheduled jobs on Google Cloud and Azure do not get
it (on AWS they run the API task definition, which has it). Like the database admin
passwords, the value is kept in the Terraform state.

To rotate the value:

1. Change `ORIGIN_VERIFY_TOKEN` in `.env.<env>`.
2. Deploy the backend stack. Then deploy the frontend stack, whose entries send
   the header. On AWS, Google Cloud and Azure (WAF_v2) the load balancer takes the new value with the backend stack.
3. Make the API read the new value:
   - AWS: run the CI/CD pipeline. It registers the task definition from the
     latest revision, which cdktn has updated.
   - Google Cloud: the deploy creates a new Cloud Run revision with the new value.
   - Azure: changing only a Container App secret does not create a new revision.
     Restart the active revision, or run the pipeline:

     ```bash
     az containerapp revision restart --name <app> --resource-group <rg> --revision <active-revision>
     ```

Requests through the entries can get 403 for a short time during the change: on
AWS, Google Cloud and Azure (WAF_v2) from the backend deploy (the load balancer
switches to the new value then) until the frontend deploy has propagated and the API
runs with the new value (step 3); on Azure with `Standard_v2` only while the entries
and the API still differ. This is accepted. Doing the three steps without a pause keeps the window short.

Operators who call the API directly send the header with the value from
`.env.<env>`. On AWS the health check paths need it too; on Google Cloud and on Azure
(WAF_v2) only the exempt paths above do not:

```bash
curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" https://api.<cloud domain>/graphql ...
curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" https://api.<AWS domain>/readyz
```

### Session secret and allowed origin (`SESSION_SECRET`, `ALLOWED_ORIGIN`)

`SESSION_SECRET` (in `.env.<env>`) is the key that signs the books app's login
sessions. The API does not start without it on a cloud whose `features.dbs` is
on. It must be at least 32 bytes and the same value in every cloud. Generate it once:

```bash
openssl rand -hex 32
```

`ALLOWED_ORIGIN` (in `.env.<env>`) is the origin of the frontend site, scheme and
host only, for example `https://feweb.example.com` (no path, no trailing slash).
The API accepts the `Origin` header of POST requests only from this origin.
When it is unset, the default `https://<the public name of the site>` is used.
Without a public name either, the API does not check the origin and logs a
warning. The public name is defined in one place:
`src/config/shared/frontendname.ts`. To change the name, change that
file only; the site's public name and the allowed origin then follow it. An
`ALLOWED_ORIGIN` in `.env.<env>` overrides the origin.

The synthesis checks the values: `SESSION_SECRET` shorter than 32 bytes is an
error in every environment; a missing value is a warning in dev and an error in
stg and prod. A built site whose public name does not match `ALLOWED_ORIGIN` stops
the frontend synthesis.

| Variable | Given to the API as | Clouds |
|---|---|---|
| `SESSION_SECRET` | Secret of the cloud (AWS Secrets Manager `<PROJECT_NAME>-aws-secret-session-secret`, Google Secret Manager `<PROJECT_NAME>-google-secret-session-secret`, Azure Container App secret `session-secret`) | The API service; the scheduled jobs do not get it (AWS jobs run the API task definition, which has it) |
| `ALLOWED_ORIGIN` | Plain environment variable | The API service (the jobs do not get it, except on AWS) |

As with `ORIGIN_VERIFY_TOKEN`, the value stays in the Terraform state.

Changing `SESSION_SECRET` signs everyone out: the sessions made with the old
value stop working. If every login gets 403, check `ALLOWED_ORIGIN` against the
address the browser shows for the frontend site.

Order: set `SESSION_SECRET` (and `ALLOWED_ORIGIN`) in `.env.<env>` and deploy the
backend stack before the books app's API image that uses them is deployed.

## Known issues

### Google Cloud — Cloud Run: subnet cannot be deleted (wait 1-2 hours, then destroy again)

```
Error 400: The subnetwork resource '.../subnetworks/<vpc>-app-subnet' is already being used by
'.../addresses/serverless-ipv4-...', resourceInUseByAnotherResource
```

Cloud Run Direct VPC egress reserves internal IP addresses (`serverless-ipv4-*`)
that are not managed by Terraform. Google Cloud releases them **1-2 hours after
the Cloud Run service is deleted**, and the subnet (and therefore the VPC)
cannot be deleted before that.

Run `cdktn destroy` again 1-2 hours after the first attempt; the remaining
subnet and VPC are then deleted.
Reference: [Direct VPC egress with a VPC network](https://cloud.google.com/run/docs/configuring/vpc-direct-vpc)

### Google Cloud — Regional load balancer: proxy-only subnet in use

```
Error 400: The subnetwork resource '.../subnetworks/<vpc>-proxy-subnet' is already being used by
'.../forwardingRules/<lb>-http-fw', resourceInUseByAnotherResource
```

The forwarding rule must be deleted before the proxy-only subnet. The
application declares this order explicitly and waits 240 seconds before the
subnet is deleted. If the error still occurs, run `cdktn destroy` again.

### Google Cloud — Cloud SQL: Private Service Access connection cannot be deleted

Deleting the Private Service Access (service networking) connection can fail
after Cloud SQL is deleted: `Producer services (e.g. CloudSQL, Cloud Memstore,
etc.) are still using this connection`
([terraform-provider-google#16275](https://github.com/hashicorp/terraform-provider-google/issues/16275)).

The connection is created with `deletion_policy = "REMOVE_PEERING"`
(`deletionPolicy` in `src/config/backend/google/psa.ts`, google provider 8): when the API
refuses to delete it, the destroy removes the VPC peering instead so that the
network can be deleted. If the destroy still stops on it, remove them by hand
(Cloud Shell, the VPC name of `src/config/backend/google/vpc/vpc.ts`) and run
`cdktn destroy` again:

```bash
VPC=multicloud-gcp-vpc
gcloud services vpc-peerings delete --network=$VPC --service=servicenetworking.googleapis.com
# If it is refused or the peering remains:
gcloud compute networks peerings list --network=$VPC
gcloud compute networks peerings delete servicenetworking-googleapis-com --network=$VPC
```

If the destroy then fails on the connection that no longer exists, remove it
from the state (`terraform state rm` of the
`google_service_networking_connection` in `cdktf.out/stacks/backend`). Delete only
the connection and the peering by hand; the destroy removes the rest.

### Azure — Application Insights: the "Application Insights Smart Detection" action group remains

With the uptime checks (build stage 3), Azure creates, with the Application
Insights resource, a Failure Anomalies alert rule and an action group named
`Application Insights Smart Detection` (location global). cdktn does not
manage them, so the destroy leaves the action group in the resource group
(Microsoft documents the rule and the group; the azurerm provider cannot
prevent the group: terraform-provider-azurerm#16124, #18026). It is harmless,
does not stop the destroy (the resource group is not managed by cdktn) and is
reused by the next build. To delete it:

```bash
az monitor action-group delete -g rg_multicloud -n "Application Insights Smart Detection"
az resource list -g rg_multicloud -o table   # look for leftovers without filtering by type
```

### Azure — Container Apps: first destroy fails

Destroying Container Apps can fail on the first attempt. Run `cdktn destroy`
again.

### Azure — PostgreSQL: server parameter cannot be reset

Destroying a server parameter (e.g. `wal_level`) resets it on the server
and can fail with `InternalServerError` ("An unexpected error occured while
processing the request"), likely because resetting `wal_level` needs a
restart that cannot succeed while the database has logical replication
slots (a cluster). `npm run before-destroy` removes the parameters from the
state first (they are deleted with the server). If the error occurs anyway,
run `npm run before-destroy` and `cdktn destroy` again.

### AWS — ECR: repository not empty

```
Error: ECR Repository (<name>) not empty, consider using force_delete: ... RepositoryNotEmptyException
```

CI/CD pushes images to the ECR repository, and a repository with images
cannot be deleted. `ecr.forceDelete` (`src/config/backend/aws/cicd.ts`,
default `true`) deletes the images with the repository. It takes effect after
a `cdktn deploy`: a repository deployed before this setting existed (or with
`false`) must be deleted by hand, then destroy again:

```bash
aws ecr delete-repository --repository-name <name> --force --region ap-northeast-1
cdktn destroy frontend backend base
```

### AWS — Aurora / RDS: CloudWatch log groups remain

Aurora / RDS recreate their CloudWatch log groups while being deleted, so the
following log groups can remain after `destroy`. Delete them manually:

```
RDSOSMetrics
/aws/rds/cluster/<cluster-name>/audit
/aws/rds/cluster/<cluster-name>/error
/aws/rds/cluster/<cluster-name>/slowquery
/aws/rds/instance/<instance-name>/audit
/aws/rds/instance/<instance-name>/postgresql
```
