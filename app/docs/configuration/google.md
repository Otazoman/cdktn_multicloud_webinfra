# Google Cloud configuration

[日本語](google.ja.md)

Directory: `src/config/backend/google/`. `common.ts` and `cloudloadbalancing.ts` are in `src/config/shared/google/`, because more than one stack uses them. Feature switches are in [common.md](common.md#cloud-and-feature-switches-clouds). Conventions (`build`, `key`, references by name) are in [README.md](README.md).

## Common (`common.ts`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `PROJECT_NAME` | Google Cloud project ID of the environment. Used by every resource's `project` and by the provider | project ID string, `byEnv` | `dev`: `multicloud-sitevpn-project`; `stg`, `prod`: empty | **Required** per environment. Empty stops synth when Google Cloud is enabled. Not the naming prefix `PROJECT_NAME` of `src/config/naming.ts` |
| `LOCATION` | Region | region code | `asia-northeast1` | |
| `PUBLIC_DOMAIN` | Public DNS domain. LB host names (`api.<domain>`), managed certificate domains and the public zone are built from it | domain string, `byEnv` | `googletest.tohonokai.com` for all environments | Used only with `features.dns` or HTTPS patterns |

## VPC (`vpc/vpc.ts`, `vpc/subnets.ts`, `vpc/firewallrules.ts`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `vpcName` | VPC name | string | `multicloud-gcp-vpc` | |
| `vpcCidrblock` | CIDR of the VPC (used for firewall and VPN routes) | CIDR | `10.1.0.0/16` | Must not overlap AWS / Azure |
| `vpcLabels` | Labels | map | — | |
| `subnets[]` | Subnets: `{ name, resourceName, cidr, region, labels? }` | | **Required** | Referenced by `name` (e.g. `app-subnet`). `resourceName` is the real name (the VPC name is prefixed when referenced by instances) |
| `proxySubnets[]` | Proxy-only subnets for regional LBs: `{ name, resourceName, cidr, region }` | | `10.1.110.0/24` | Needed by regional external Application LBs |
| `firewallIngressRules[]` | Ingress rules: `{ name, resourceName, permission: { protocol, ports? }, sourceRanges, priority }` | `protocol`: `tcp`, `udp`, `all`, ... | **Required** | Cross-cloud CIDRs and PostgreSQL (5432), NFS (2049, 111, 20048) are listed here |
| `firewallEgressRules[]` | Egress rules: same plus `destinationRanges` | | **Required** | |
| `natConfig.enable` | Cloud NAT | `boolean` | `true` | |
| `natConfig.name`, `ipName`, `routerName`, `region` | NAT, address and router names | string | | |

## GCE (`gce.ts`, `gceInstancesParams`, feature `vms`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `project` | Project | `PROJECT_NAME` | | |
| `instanceConfigs[].build` | Create | `boolean` | **Required** | |
| `name`, `key` | Instance name; address key | string | **Required**; key = `name` | |
| `machineType`, `zone` | Size and zone | strings | **Required** | |
| `tags`, `labels` | Network tags; labels | `string[]`; map | `tags` **required** | |
| `bootDiskImage`, `bootDiskSize`, `bootDiskType`, `bootDiskDeviceName` | Boot disk | image path; GiB; `pd-standard` etc.; string | **Required** | |
| `subnetworkName` | Subnet | subnet `name` | **Required** | |
| `serviceAccountScopes` | OAuth scopes of the default service account | URLs | **Required** | |
| `startupScriptPath` | Startup script | path | — | `./scripts/vm-init.sh` |

## Private Service Access (`psa.ts`, `googlePsaConfig`)

One peering connection with several non-overlapping reserved ranges.

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `psaConstructId` | Construct ID of the singleton | string | `google-psa` | Do not change after deploy |
| `isExisting` | Reference existing addresses instead of creating | `boolean` | `false` | |
| `serviceRanges.cloudSql[]` | Ranges for Cloud SQL | `{ rangeName, address, prefixLength, key? }` | `10.100.16.0/20` | |
| `serviceRanges.filestore[]` | Ranges for Filestore | same | `10.100.10.0/24`, `10.100.11.0/24` | `rangeName` must equal `reservedIpRange` in `filestore.ts`. A /29 is the minimum per BASIC instance |
| `serviceRanges.cloudbuild[]` | Range for the Cloud Build private pool | same | `10.110.0.0/16` | |

## Cloud SQL (`cloudsql/cloudsql.ts`, `cloudSqlConfig`, feature `dbs`) — PostgreSQL only

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `project` | Project | `PROJECT_NAME` | | |
| `instances[].build` | Create | `boolean` | **Required** | |
| `name` | Instance name | string | **Required** | A deleted name cannot be reused for about a week; the sample name has a date suffix |
| `aRecordName` | A record in the `google.inner` private zone | FQDN | — | |
| `edition` | Edition | `ENTERPRISE`, `ENTERPRISE_PLUS` | **Required** | `ENTERPRISE_PLUS` needs a `db-perf-optimized-*` tier |
| `databaseVersion` | Version | e.g. `POSTGRES_18` | **Required** | |
| `tier` | Machine tier | e.g. `db-custom-2-8192` | **Required** | |
| `region` | Region | | **Required** | |
| `availabilityType` | Availability | `ZONAL`, `REGIONAL` | **Required** | `REGIONAL`: high availability (a standby in another zone; about twice the cost) |
| `diskType`, `diskSize`, `diskAutoresize`, `diskAutoresizeLimit` | Disk | `PD_SSD`/`PD_HDD`; GiB; `boolean`; GiB | **Required** | |
| `username`, `password` | Admin user | from `GOOGLEDB_ROOT_USER`, `GOOGLEDB_ROOT_PASSWORD` | | |
| `managedPasswordEnabled` | Let Google manage the password | `boolean` | **Required** | |
| `privateNetwork` | Private IP through PSA | `boolean` | **Required** | |
| `authorizedNetworks` | Public networks allowed | CIDR list | **Required** (`[]`) | |
| `backupEnabled`, `backupStartTime`, `backupRetainedBackups`, `backupTransactionLogRetentionDays` | Backup | `boolean`; `HH:MM` (UTC); count; days | **Required** | |
| `pointInTimeRecoveryEnabled` | PITR | `boolean` | — | |
| `maintenanceWindowDay`, `maintenanceWindowHour`, `maintenanceUpdateTrack` | Maintenance | 1 (Mon)–7; 0–23; `stable`, `canary`, `week5` | **Required** | |
| `highAvailabilityEnabled` | HA | `boolean` | **Required** | |
| `insightsEnabled`, `queryStringLength`, `recordApplicationTags`, `recordClientAddress` | Query Insights | `boolean`; number; `boolean`; `boolean` | **Required** | |
| `deletionProtection` | Deletion protection | `boolean` | **Required** | `true` blocks destroy |
| `labels` | Labels | map | **Required** | |
| `databaseFlagsFile` | File with database flags | path | — | `postgresparameters.ts` exports `postgresDatabaseFlags[]` `{ name, value }`. `cloudsql.logical_decoding=on` is set for active/active |

## Filestore (`filestore.ts`, `filestoreConfigs`, feature `storage`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `project` | Project | `PROJECT_NAME` | | |
| `instances[].build` | Create | `boolean` | **Required** | |
| `name`, `key` | Name; address key | string | **Required**; key = `name` | |
| `location` | Zone | e.g. `asia-northeast1-a` | **Required** | |
| `tier` | Tier | `BASIC_HDD`, `BASIC_SSD`, `HIGH_SCALE_SSD`, `ENTERPRISE`, `ZONAL`, `REGIONAL` | **Required** | |
| `fileShare.name`, `fileShare.capacityGb` | Share | string; GiB | **Required** | |
| `networkName` | VPC | `vpcName` | **Required** | |
| `connectMode` | Connection | `DIRECT_PEERING`, `PRIVATE_SERVICE_ACCESS` | provider default | |
| `reservedIpRange` | PSA range name | `rangeName` in `psa.ts` | — | |
| `aRecordName` | A record in `google.inner` | FQDN | — | |
| `labels` | Labels | map | — | |

## Secrets (`secret.ts`, `googleSecretsConfig`, feature `dbs`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `project` | Project | `PROJECT_NAME` | | |
| `initialValue` | Dummy first version | string | `CHANGE_ME` | Kept in the state. Add the real value as a new version with `gcloud` (see [operations.md](../operations.md)) |
| `secrets[].key` | Key | string | **Required** | |
| `secrets[].name` | Secret ID | string | `<PROJECT_NAME>-google-secret-<key>` | |
| `secrets[].description` | Description | string | **Required** | |

## Containers (feature `containers`)

### Cloud Run (`cloudrun.ts`, `gcpRunConfigs[]`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create | `boolean` | **Required** | |
| `name`, `key` | Service name; address key | string | **Required**; key = `name` | |
| `project`, `location` | Project and region | | **Required** | |
| `image` | Container image | string | **Required** | |
| `port` | Container port | number | **Required** | |
| `cpu`, `memory` | Resources | `"1"`, `"0.5"`; `"512Mi"` | `"0.5"`, `"256Mi"` | |
| `minInstances`, `maxInstances` | Scaling | number | `0`, `3` | |
| `maxInstanceRequestConcurrency` | Concurrent requests per instance | number | `80` | |
| `cpuAlwaysAllocated` | CPU stays allocated between requests | `boolean` | `false` | |
| `allowUnauthenticated` | Public invoker (`allUsers`) | `boolean` | `false` | |
| `useLb` | Reachable only through a load balancer | `boolean` | `false` | `true`: ingress `INTERNAL_LOAD_BALANCER`; `false`: all traffic |
| `subnetworkName` | Direct VPC egress subnet | `resourceName` of a subnet | — | |
| `logs`, `logBucket` | Route logs to a log bucket | `boolean`; key in `cloudlogging.ts` | — | `logs: false` only excludes from `_Default` |

### Cloud Load Balancing (`cloudloadbalancing.ts`, `gcpLbConfigs[]`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create | `boolean` | **Required** | Keep HTTP, regional HTTPS and global HTTPS as separate entries and switch with `build` |
| `name`, `key` | LB name; address key | string | **Required**; key = `name` | |
| `names` | `staticIp`, `proxy`, `forwardingRule`, `sslPolicy` names | strings | `<PROJECT_NAME>-google-lb-ip-<name>` etc.; `sslPolicy`: `<PROJECT_NAME>-google-region-ssl-policy-<name>` | |
| `project`, `region` | | | **Required** | |
| `loadBalancerType` | Scope | `"REGIONAL"`, `"GLOBAL"` | **Required** | Regional needs a proxy-only subnet |
| `protocol`, `port` | Frontend | `"HTTP"`, `"HTTPS"`; number | **Required** | |
| SSL policy (HTTPS) | Minimum TLS version | fixed | `MODERN` profile, TLS 1.2 minimum (`google_compute_region_ssl_policy`, or `google_compute_ssl_policy` for a global load balancer) | Attached to the HTTPS proxy; the name is `names.sslPolicy` |
| `reserveStaticIp` | Reserve an IP | `boolean` | **Required** | |
| `networkTier`, `loadBalancingScheme` | | `PREMIUM`; `EXTERNAL_MANAGED` | provider default | |
| `dnsConfig.subdomain`, `dnsConfig.fqdn` | Public zone and record | strings | — | Built from `PUBLIC_DOMAIN`. A record is created with `features.dns` |
| `managedSsl` | Certificate | `{ mode?, certificateName?, domains, validationZone?, dnsAuthorizationNames?, certificatePath?, privateKeyPath? }` | — | `mode: "CERTIFICATE_MANAGER"` (regional only): Google-managed certificate of Certificate Manager, issued and renewed by Google. A DNS authorization (`PER_PROJECT_RECORD`) per domain and its CNAME record in the public zone `validationZone` are created; needs `features.dns` (without the zone no certificate is created and synth warns) and the Certificate Manager API. `dnsAuthorizationNames` default `<PROJECT_NAME>-google-dns-authorization-<LB name>-<domain>`. Otherwise (`IMPORT` or omitted): files given: uploaded self-managed certificate (regional); no files: Google-managed (global). Default name `<PROJECT_NAME>-google-ssl-certificate-<LB name>` |
| `sslCertificateNames` | Existing certificates | names | — | |
| `backends[]` | Backends | `{ name, key?, names?: { serverlessNeg?, healthCheck? }, protocol, loadBalancingScheme, timeoutSec?, cloudRunServiceName?, healthCheck?: { requestPath, port } }` | **Required** | `cloudRunServiceName` must match a built Cloud Run service |
| `defaultBackendName` | Default backend | `backends[].name` | **Required** | |
| `hostRules[]`, `pathMatchers[]` | Host / path routing | `{ hosts, pathMatcher }`; `{ name, defaultBackendName, pathRules: [{ paths, backendName }] }` | — | |
| `verifyOrigin` | Regional LBs only: the URL map answers 403 without the `X-Origin-Verify` header (`ORIGIN_VERIFY_TOKEN`), except the `apiContainerConfig.originVerify.exemptPaths` (`/`, `/healthz`, `/readyz`, `/api`, `/api/`, `/api/healthz`, `/api/readyz`) | `boolean` | none (no check) | Needs the token; without it nothing is done. `true` on both entries. The HTTP entry sends the value in clear text: not for production. `GLOBAL` throws. Cannot be combined with `hostRules` or `pathMatchers` (the check builds its own) |
| `gcpPublicZoneNames` | Public zone resource name per domain | map | `<PROJECT_NAME>-google-public-zone-<domain>` | |

## WAF and rate limits of the API (`src/config/shared/waf.ts`, `api.google`)

- `api.google.enabled` (default `false`) creates the regional Cloud Armor policy `<PROJECT_NAME>-google-armor-policy-api-<LB name>` and attaches it to the regional backend service of each built load balancer with `verifyOrigin: true` (`src/config/shared/google/cloudloadbalancing.ts`). The GLOBAL load balancers cannot check the header, so they get no policy.
- The rules, in priority order: the preconfigured WAF rule sets `sqli-v422-stable` and `xss-v422-stable` at sensitivity 1 (priority 1000 and 1001; preview, that is log only, with `managedRules: "log"`), the login throttle (2000), the throttle of all requests (3000), and the default rule (allow). Throttles answer **429** and count per the `X-Client-Ip` header.
- The rules in `api.google.disabledRules` (default `942290` and `942550`) are left out of the rule sets (`opt_out_rule_ids`), because both match every normal GraphQL request.
- `api.google.rateLimit` (default `true`, used only with `enabled`) turns the two throttles on or off.
- The frontend's global API backend service adds `X-Client-Ip: {client_ip_address}` to the requests when the rate limits are on.
- The preconfigured rule sets work on the regional policy (dev, 2026-12-29, log mode).

## CI/CD (`cicd.ts`, `googleCicdConfigs[]`, feature `cicd`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build`, `name`, `project` | Create; pipeline name; project | | **Required** | |
| `artifactRegistry.repositoryId`, `location`, `format`, `description` | Artifact Registry | strings; `format`: `DOCKER` etc. | **Required** except `description` | |
| `cloudbuildPrivatePool.workerPoolName`, `location`, `key?` | Private pool | strings | **Required** | Needs the `cloudbuild` PSA range |
| `cloudbuildPrivatePool.machineType` | Machine type | string | `e2-standard-2` | |
| `cloudbuildPrivatePool.diskSizeGb` | Disk | GiB | `100` | |
| `cloudbuildPrivatePool.peeredNetworkIpRange` | Range inside the peering | CIDR or empty | provider chooses | |
| `githubTrigger.build` | Create the trigger | `boolean` | — | |
| `githubTrigger.name`, `key` | Trigger name; address key | string | **Required**; key = `name` | |
| `githubTrigger.connectionName` | Cloud Build GitHub connection (2nd gen) | name | **Required** | Created and approved with gcloud before the deploy, in the region of `cloudbuildPrivatePool.location` ([getting-started/google.md](../getting-started/google.md#connect-to-github)) |
| `githubTrigger.repositoryName`, `remoteUri` | Repository linked to the connection | name; HTTPS URL | `appRepository` (`src/config/backend/cicd.ts`) | |
| `githubTrigger.filename` | Build definition in the repository | path | `cloudbuild.yaml` | |
| `githubTrigger.serviceAccountId` | Service account the build runs as (created) | 6–30 characters | `cloudbuild-deployer` | Gets `logging.logWriter`, `cloudbuild.workerPoolUser` (project), `artifactregistry.writer` (repository) |
| `githubTrigger.deployTarget.cloudRunServiceName` | Cloud Run service the build deploys to | service `name` in `cloudrun.ts` (`build: true`) | — | Passed as `_SERVICE`; the service account gets `run.developer` on the service and `iam.serviceAccountUser` on the default compute service account. Terraform ignores the service's image. Without it, `cloudbuild.yaml` fails at its deploy step |
| Trigger branches | Pushes to these branches start the build | `cicdTrigger.branches` in `src/config/backend/cicd.ts` | dev `dev`, stg `staging`, prod `prod` | `_REGION`, `_AR_REPOSITORY`, `_WORKER_POOL` are always passed |
| `tags` | Labels | map | — | |

## Logging (`cloudlogging.ts`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `googleUseLogBuckets` | Route `logs: true` resources to the log buckets below | `boolean`, `byEnv` | `dev`: `false`; others: `true` | `false`: no log buckets or sinks; logs stay in `_Default` (30 days). For environments destroyed and deployed again within 7 days (a deleted bucket ID cannot be reused for 7 days) |
| `googleLogBucketsConfig[].key` | Key referenced by `logBucket` | string | **Required** | Only referenced buckets are created |
| `bucketId` | Bucket ID | string | `<PROJECT_NAME>-google-logs-<key>` | A deleted ID cannot be reused for 7 days |
| `location` | Location | region | **Required** | Cannot be changed after creation |
| `retentionDays` | Retention | 1–3650 | **Required** | More than 30 days is charged |
| `enableAnalytics` | Observability Analytics | `boolean` | `false` | Cannot be turned off once enabled |
| `googleLogRouteNames` | Sink and exclusion names per route (`vpn`, `cloudrun-<service>`) | `{ sinkName?, exclusionName? }` | `<PROJECT_NAME>-google-log-sink-<route>` / `-log-exclusion-<route>` | |

## Monitoring (`monitoring.ts`)

### Alerting (feature `alerting`, `googleAlertingConfig`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `notificationTargets[]` | E-mail channels | `{ key, name?, emails[] }` | `ops` with `ALERT_EMAILS` | `name` default `<PROJECT_NAME>-google-alerts-<key>` |
| `logMetrics[]` | Log-based metrics | `GcpLogMetricDefinition` (see `src/constructs/observability/googlecloudmonitoring.ts`) | `[]` | Metric type `logging.googleapis.com/user/<name>` |
| `alertPolicies[]` | Alert policies | `GcpAlertPolicyDefinition` without `notificationChannels`, plus `notify?: string[]`, `loadBalancer?: string`, `cicd?: boolean`, `dbs?: boolean`, `fromStage?`, `enabled?: boolean`. `severity?`: `CRITICAL`, `ERROR`, `WARNING`. `comparison?`: `COMPARISON_GT`, `COMPARISON_LT` | Cloud SQL disk utilization above 80 % (`dbs`), replication check job failures, API errors, journal job failures, 5xx and latency (p95 of `total_latencies` above 1 s) of each regional load balancer, Cloud Build results (`cloud-build-succeeded`, `cloud-build-failed`) | `notify`: keys of `notificationTargets`. `loadBalancer`: name in `cloudloadbalancing.ts`; the policy is created only when that load balancer is built. `cicd`: only with the `cicd` feature. `logMatchFilter`: a log-match condition (one email per matching entry, at most once per 5 minutes) instead of the threshold fields. `enabled: false`: not created |
| `uptimeCheck` | Uptime check of `/readyz` per built load balancer and its alert policy (from build stage 3) | `{ enabled, period, timeout, selectedRegions?, failedRegionsAbove, duration, notify[] }` | `true`, `60s`, `10s`, all regions, `1`, `120s`, `ops` | Fires when more than `failedRegionsAbove` checker regions fail for `duration` (Google's recommended condition). `period`: `60s`, `300s`, `600s` or `900s` |

### Log archive (feature `logArchive`, `googleLogArchiveConfig`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `deleteOnDestroy` | Delete the bucket and logs on destroy | `boolean` | `true` | |
| `bucket.name` | Cloud Storage bucket | globally unique string | **Required** when `logArchive` is on | Use `byEnv` for per-environment names |
| `bucket.location` | Location | region | `LOCATION` | |
| `bucket.lifecycle` | Class change / deletion | `{ toArchiveClassDays?, deleteDays? }` | `30`, `365` | |
| `sinkName` | Log sink | string | `<PROJECT_NAME>-google-log-archive` | |
| `cloudRunServices` | Services to archive | names | every built service | |
| `filter` | Logging query used instead | string | — | |
| `labels` | Labels | map | — | |

## Private DNS (`privatezone.ts`, `googlePrivateZoneParams`, when `hostZones` is on)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `enableForwarding` | Forward other clouds' private domains | `boolean` | `true` | |
| `forwardingDomains` | Domains | strings | Azure PostgreSQL / Private Link / Azure Files domains, `azure.inner`, `aws.inner` | |
| `forwardingZoneNames`, `privateZoneNames` | Zone names per domain | map | `<PROJECT_NAME>-google-forwarding-zone-<domain>` / `-private-zone-<domain>` | Forwarding zone when the peer DNS is reachable, otherwise a private zone |
| `forwardingZoneDescription`, `privateZoneDescription`, `labels` | Descriptions and labels | | | |
| `inboundServerPolicyName` | Policy accepting queries from AWS / Azure | string | `gcp-resolver-inbound` | |
| `peeredDnsDomainNames` | Service Networking peered DNS domains (forwarding domain → peering name): Cloud SQL, in Google's service producer network, resolves these domains through the VPC, so its replication subscriptions reach the other databases by their private DNS names | domain → string | `aws.inner` → `aws-inner`, `azure.inner` → `azure-inner` | Created for the connected forwarding domains when a Private Service Access connection exists (dbs or storage). Google's documentation lists Cloud SQL as not supported for DNS peering; tested working for PostgreSQL logical replication (2026-10-25). Needs the Cloud DNS API |
| `cloudSqlARecords`, `filestoreARecords` | Short-name zone `google.inner` | `{ internalZoneName, zoneResourceName, zoneDescription }` | `google.inner` | Both share one zone |

## VPN (`vpn.ts`, `googleVpnParams`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `logs`, `logBucket` | VPN and Cloud Router logs | `boolean`; key in `cloudlogging.ts` | `true`, `vpn` | |
| `vpnGatewayName`, `connectDestination` | Gateway name; label of the shared gateway | string | **Required** | |
| `gatewayIpName`, `forwardingRuleNames` | Single-tunnel (Classic VPN) address and rules `esp`, `udp500`, `udp4500` | string / map | | `singleTunnel` only |
| `haIpNames` | HA VPN addresses (two) | strings | | `haBgp` only |
| `peers.<aws\|azure>` | Names per peer: `externalGatewayName`, `tunnelNames`, `routeNames` (static routes, `singleTunnel` only), `routerInterfaceNames`, `routerPeerNames` | strings, used in order | `<PROJECT_NAME>-google-<type>-<peer>-<n>` | AWS has four tunnels (two connections × two tunnels) |
| `cloudRouterName` | Cloud Router | string | **Required** | |
| `bgpGoogleAsn` | Google-side BGP ASN | number | `65000` | |
| `ikeVersion` | IKE version | `1`, `2` | `2` | |
| `customIpRanges` | Ranges advertised by the router | CIDR list | `10.100.0.0/16`, `35.199.192.0/19` | Cloud SQL / Filestore (PSA) and Google DNS |
| `labels` | Labels | map | — | |

## Custom IAM roles (removed construct)

The construct `src/constructs/iam/googleiam.ts` (class `GcpIamResources`) created Google Cloud custom IAM roles, service accounts, and project-level role bindings for those service accounts. No stack used it, so the file was removed.

- Constructor: `new GcpIamResources(scope, id, provider, config)`. `provider` is the `GoogleProvider`.
- `GcpIamResourcesConfig`: `projectId` (required); `customRoles?` (`GcpCustomRoleDefinition[]`: `roleId`, `title`, `permissions`, `description?`); `serviceAccounts?` (`GcpServiceAccountDefinition[]`: `accountId`, `displayName?`, `projectRoles?`, where a custom role of the same construct is named by its `roleId` and any other role name is used as it is); `hooks?` (`onCustomRoleCreated`, `onServiceAccountCreated`).
- The created resources are kept in `createdCustomRoles` (by `roleId`) and `createdServiceAccounts` (by `accountId`).

Minimal usage (inside a stack constructor; adjust the import path to the importing file):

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

To restore the construct, run from the repository root (`<commit>` is the commit that deleted the file, the first line of the `git log` output):

```bash
git log --diff-filter=D --oneline -- app/src/constructs/iam/googleiam.ts
git show <commit>^:app/src/constructs/iam/googleiam.ts > app/src/constructs/iam/googleiam.ts
```
