# AWS configuration

[日本語](aws.ja.md)

Directory: `src/config/backend/aws/`. `common.ts` and `albs.ts` are in `src/config/shared/aws/`, because more than one stack uses them. Switches that turn features on or off are in [common.md](common.md#cloud-and-feature-switches-clouds). Conventions (`build`, `key`, references by name) are in [README.md](README.md).

## Common (`common.ts`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `REGION` | Region of all AWS resources | AWS region code | `ap-northeast-1` | |
| `PUBLIC_DOMAIN` | Public DNS domain. ALB host names (`api.<domain>`), certificates and the public zone are built from it | domain string, `byEnv` | `awstest.tohonokai.com` for all environments | Used only with `features.dns` or AWS-managed certificates. Set a different value per environment with `byEnv({ dev, stg, prod })` |

## VPC (`vpc/vpc.ts`, `vpc/subnets.ts`, `vpc/securitygroups.ts`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `vpcCidrBlock` | VPC CIDR | CIDR | `10.0.0.0/16` | Must not overlap the other clouds (sample values: Google Cloud `10.1.0.0/16`, Azure `10.2.0.0/16`) |
| `vpcName` | VPC name | string | `my-aws-vpc` | |
| `internetGatewayName` | Internet gateway name | string | `<PROJECT_NAME>-aws-igw` | |
| `vpcTags` | Tags of the VPC | map | — | |
| `defaultRouteTableName` | Name of the main route table | string | **Required** | |
| `ec2ICEndpoint.enable` | Create an EC2 Instance Connect endpoint | `boolean` | `true` | |
| `ec2ICEndpoint.endpointName` | Endpoint name | string | **Required** | |
| `ec2ICEndpoint.securityGroupNames` | Security groups of the endpoint | names in `securityGroups` | **Required** | |
| `natGateway.enable` | Create a NAT gateway | `boolean` | `true` | Has an hourly cost |
| `natGateway.name`, `natGateway.eipName`, `natGateway.tags` | Names and tags | string / map | `eipName`: `<PROJECT_NAME>-aws-nat-eip` | |
| `routeTables.public` / `routeTables.private` | Route tables | `{ name, associatedSubnetNames, tags? }` | **Required** | `associatedSubnetNames` must be subnet `name`s |

### Subnets (`subnets[]`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `name` | Subnet name | string | **Required** | Referenced by name from other files |
| `key` | Terraform address key | string | `name` | |
| `cidrBlock` | CIDR | CIDR inside the VPC | **Required** | |
| `az` | Availability zone | zone name | **Required** | |
| `type` | Public or private | `"public"`, `"private"` | **Required** | |
| `tags` | Tags | map | — | |

### Security groups (`securityGroups[]`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `name` | Group name | string | **Required** | Referenced by name |
| `key` | Terraform address key | string | `name` | |
| `resourcetype` | Purpose label | string (`ec2`, `rds`, `alb`, `ecs`, `code-build`, `other`) | **Required** | |
| `tags` | Tags | map | — | |
| `ingress[]`, `egress[]` | Rules | `{ fromPort, toPort, protocol, cidrBlocks, ipv6CidrBlocks?, description? }` | **Required** (may be `[]`) | `protocol: "-1"` means all. Cross-cloud CIDRs (`10.1.0.0/16`, `10.2.0.0/16`, `10.100.0.0/16`) are listed here |

Only PostgreSQL (5432) is opened in `myaws-db-sg`.

`myaws-ec2-sg` of the work VM accepts only SSH (22) from its VPC and ICMP from the VPCs of the three clouds. Changes of `ingress` are ignored on an existing group (the EC2 Instance Connect rule is added by a separate resource); they take effect when the group is created again.

## EC2 (`ec2.ts`, `ec2Configs[]`, feature `vms`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create this instance | `boolean` | **Required** | |
| `key` | Terraform address key | string | `tags.Name` | |
| `ami` | AMI ID | string | **Required** | |
| `instanceType` | Instance type | string | **Required** | |
| `keyName` | Existing EC2 key pair | string | **Required** | |
| `tags` | Tags | map; `Name` is **required** | — | |
| `subnetKey` | Subnet | subnet `name` | **Required** | |
| `securityGroupIds` | Security groups | names in `securityGroups` | **Required** | |
| `diskSize` | Root volume size (GiB) | number | AMI default | |
| `userDataScriptPath` | User data script | path | — | `./scripts/vm-init.sh` |

## EFS (`efs.ts`, `efsConfigs[]`, feature `storage`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create | `boolean` | **Required** | |
| `name`, `key` | Name; Terraform address key | string | **Required**; key = `name` | |
| `encrypted` | Encryption | `boolean` | `true` | |
| `performanceMode` | Performance mode | `"generalPurpose"`, `"maxIO"` | AWS default | |
| `throughputMode` | Throughput mode | `"bursting"`, `"provisioned"`, `"elastic"` | AWS default | |
| `provisionedThroughputInMibps` | Throughput | number | — | With `provisioned` |
| `subnetKeys` | Mount target subnets | subnet `name`s | **Required** | One mount target per subnet |
| `securityGroupIds` | Security groups | names | **Required** | |
| `tags` | Tags | map; `Name` **required** | — | |
| `transitionToIa`, `backupPolicy` | Lifecycle and backup | `AFTER_7_DAYS` etc.; `ENABLED`, `DISABLED` | — | Listed in the sample config |
| `cnameRecordName` | CNAME registered in the `aws.inner` private zone | FQDN | — | See Private DNS |
| `accessPoints[]` | Access points | `{ name, key?, resourceName?, path?, posixUser?, creationInfo? }` | `[]` | `resourceName` default `<PROJECT_NAME>-aws-efs-access-point-<name>` |

## Databases (`aurorards/`, feature `dbs`) — PostgreSQL only

`rdsConfigs[]` (RDS instance) and `auroraConfigs[]` (Aurora cluster).

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create | `boolean` | **Required** | |
| `identifier` / `clusterIdentifier` | Instance / cluster identifier | string | **Required** | |
| `key` | Terraform address key | string | identifier | |
| `names` | Names of generated resources | `{ subnetGroup, parameterGroup, optionGroup, clusterParameterGroup, instanceParameterGroup, instances[] }` | default name | `instances[]`: one per instance, in order |
| `engine` | Engine | `"postgres"` (RDS), `"aurora-postgresql"` (Aurora) | **Required** | MySQL / MariaDB are not supported |
| `engineVersion` | Engine version | string | **Required** | |
| `instanceClass` | Instance class | string | **Required** | |
| `instanceCount` | Aurora instances | number | `1` | Aurora only. `2` or more: a writer and readers (redundancy: a reader becomes the writer on failover); give one name per instance in `names.instances`. The logical replication slots are on the shared cluster storage |
| `allocatedStorage`, `storageType` | Storage | GiB; `gp3` etc. | — | RDS only |
| `username` / `masterUsername`, `password` | Master user | from `AWSDB_ROOT_USER`, `AWSDB_ROOT_PASSWORD` | — | |
| `manageMasterUserPassword` | Let AWS keep the password in Secrets Manager | `boolean` | `false` in samples | When `true`, `password` is not used |
| `subnetKeys` | DB subnet group subnets | subnet `name`s | **Required** | |
| `vpcSecurityGroupNames` | Security groups | names | **Required** | |
| `parameterGroupFamily`, `parameterGroupParametersFile` | RDS parameter group and its parameter file | family e.g. `postgres18`; path | — | The file exports `postgresParameters[]` `{ name, value, applyMethod: "immediate" \| "pending-reboot" }` |
| `dbClusterParameterGroupFamily`, `dbClusterParameterGroupParametersFile` | Aurora cluster parameter group | family e.g. `aurora-postgresql18`; path | — | `rds.logical_replication` is set for active/active |
| `instanceParameterGroupFamily`, `instanceParameterGroupParametersFile` | Aurora instance parameter group | | — | |
| `skipFinalSnapshot` | Skip the snapshot on delete | `boolean` | **Required** | |
| `backupRetentionPeriod` | Backup days | number | `7` | |
| `preferredBackupWindow`, `preferredMaintenanceWindow`, `instancePreferredMaintenanceWindow` | Windows (UTC) | `hh:mm-hh:mm`; `ddd:hh:mm-ddd:hh:mm` | AWS default | Last one: Aurora instances |
| `enablePerformanceInsights`, `performanceInsightsRetentionPeriod` | Performance Insights | `boolean`; days | — | |
| `enableEnhancedMonitoring`, `monitoringInterval`, `monitoringRoleName` | Enhanced Monitoring | `boolean`; seconds; role name in `iam.ts` | interval `60` | Interval is `0` when disabled |
| `enabledCloudwatchLogsExports` | Log types exported to CloudWatch | e.g. `["postgresql", "upgrade"]` | — | Each needs a log group named `/aws/rds/instance/<identifier>/<type>` or `/aws/rds/cluster/<identifier>/<type>` in `cloudwatchlogs.ts` |
| `autoMinorVersionUpgrade` | Auto minor upgrade | `boolean` | `true` | |
| `multiAz` | Multi-AZ | `boolean` | — | RDS only |
| `storageEncrypted` | Encryption | `boolean` | — | |
| `tags` | Tags | map | — | |

### Parameter files

A parameter file is a TypeScript module that exports an array of `{ name, value, applyMethod }`. It is read at synth time (`require`), and its path is relative to `app/`. The first export (or the default export) is used.

- Aurora cluster parameters: `src/config/backend/aws/aurorards/aurorapostgresclusterparameters.ts`, set as `dbClusterParameterGroupParametersFile` (already used; it sets `rds.logical_replication`).
- Aurora instance parameters: create a file in the same format and set `instanceParameterGroupParametersFile` in `src/config/backend/aws/aurorards/aurorards.ts` to its path. The instance parameter group is created only when `instanceParameterGroupFamily` is also set.
- RDS (non-Aurora) instance parameters: `parameterGroupParametersFile`, with `parameterGroupFamily`.

The example file `src/config/backend/aws/aurorards/postgresparameters.ts` (an RDS example with `shared_preload_libraries` `pg_stat_statements,pgaudit`, `log_statement` `ddl`, and similar) was removed because no config referenced it. To restore it, run from the repository root (`<commit>` is the commit that deleted the file, the first line of the `git log` output):

```bash
git log --diff-filter=D --oneline -- app/src/config/backend/aws/aurorards/postgresparameters.ts
git show <commit>^:app/src/config/backend/aws/aurorards/postgresparameters.ts > app/src/config/backend/aws/aurorards/postgresparameters.ts
```

## Secrets (`secret.ts`, `awsSecretsConfig`, feature `dbs`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `initialValue` | Dummy value stored at creation | string | `CHANGE_ME` | Kept in the state. The real value is set with the AWS CLI (see [operations.md](../operations.md)); later changes are ignored by Terraform |
| `recoveryWindowInDays` | Days a deleted secret can be restored | `0`, `7`–`30` | `0` | With `7`–`30` the name cannot be reused until the period ends |
| `secrets[].key` | Key | string | **Required** | |
| `secrets[].name` | Secret name | string | `<PROJECT_NAME>-aws-secret-<key>` | |
| `secrets[].description` | Description | string | **Required** | |

## Containers (feature `containers`)

### Load balancers (`albs.ts`, `albConfigs[]`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create | `boolean` | **Required** | Keep the HTTPS and the plain-HTTP pattern as two entries and switch with `build` |
| `name`, `key` | ALB name; Terraform address key | string | **Required**; key = `name` | |
| `internal` | Internal ALB | `boolean` | **Required** | |
| `verifyOrigin` | The primary listener answers 403 without the `X-Origin-Verify` header (`ORIGIN_VERIFY_TOKEN`), and the priority-1 rule that ECS Blue/Green switches matches that header instead of every path. The `listenerRules` of the primary listener get the header condition too | `boolean` | none (no check) | Needs the token; without it the setting does nothing. `true` on both entries. `plain-http-alb` (HTTP) sends the value in clear text: not for production. Such an ALB gets no `/readyz` uptime check (`uptimeCheck`) |
| `securityGroupNames`, `subnetNames` | Security groups and subnets | names | **Required** | |
| `dnsConfig.subdomain`, `dnsConfig.fqdn` | Public zone and record name | strings | — | Built from `PUBLIC_DOMAIN`. An A alias record is created when `features.dns` is on and the zone exists |
| `certificateConfig.enabled` | Use a certificate | `boolean` | — | |
| `certificateConfig.mode` | How the certificate is obtained | `"AWS_MANAGED"` (ACM, DNS validation), `"IMPORT"` (files) | — | |
| `certificateConfig.domains` | Domains | strings | — | First = main name, others = SANs |
| `certificateConfig.validationZone` | Public zone for DNS validation | zone name | — | `AWS_MANAGED` only; needs `features.dns`. Without a certificate, an HTTPS listener makes synth print a warning and the deploy fails (AWS requires a certificate); use the plain-HTTP pattern (`build`) or `IMPORT` instead |
| `certificateConfig.certificatePath`, `privateKeyPath`, `certificateChainPath` | Files to import | paths | — | `IMPORT` only; missing files give a warning and no certificate |
| `listenerConfig` | Main listener | `{ name, port, protocol, sslPolicy?, defaultAction }` | **Required** | `protocol` `HTTP` or `HTTPS`. The certificate is attached automatically. `sslPolicy` of an HTTPS listener defaults to `ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09` (TLS 1.2 and 1.3) |
| `additionalListeners[]` | Other listeners (HTTP redirect, blue/green test listener) | same as `listenerConfig`, plus `key?` | — | |
| `defaultAction` | Action | `type`: `forward` (`targetGroupName`), `redirect` (`redirect`), `fixed-response` (`fixedResponse`) | **Required** | |
| `targetGroups[]` | Target groups | `{ name, key?, port, protocol, targetType, healthCheckPath }` | **Required** | `targetType`: `ip`, `instance` |
| `listenerRules[]` | Rules | `{ priority, conditions: { pathPatterns?, hostHeaders?, httpHeaders? }, action }` | `[]` | |
| `tags` | Tags | map | — | |

### ECS (`ecs.ts`, `awsEcsConfigs[]`, `awsEcsClusterSettings`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create | `boolean` | **Required** | |
| `name`, `key` | Service / task family name; Terraform address key | string | **Required**; key = `name` | |
| `clusterName` | Cluster (created by the first service that uses it) | string | **Required** | |
| `cpu`, `memory` | Task size | Fargate-valid strings (`"256"`, `"512"`) | **Required** | |
| `desiredCount` | Tasks | number | **Required** | |
| `deploymentStrategy` | Deployment | `"ROLLING"`, `"BLUE_GREEN"` | `ROLLING` | `BLUE_GREEN`: ECS switches the traffic by rewriting the priority-1 rules of the ALB listeners, so cdktn does not change their forwarding after creating them (a changed `defaultAction` target group in `albs.ts` is not applied to an existing rule) |
| `bakeTime` | Minutes before a blue/green deployment is stable | number | — | |
| `enableExec` | ECS Exec | `boolean` | `false` | |
| `autoScaling` | Target tracking | `{ enabled, minCapacity, maxCapacity, cpuThreshold?, memoryThreshold?, requestCountPerTarget?, scaleInCooldown?, scaleOutCooldown?, cpuPolicyName?, memoryPolicyName?, requestPolicyName? }` | — | `requestCountPerTarget` only with `ROLLING` and an ALB target group. Policy names default to `<PROJECT_NAME>-aws-ecs-<cpu\|mem\|req>-scaling-<service>` |
| `executionRoleName`, `taskRoleName`, `infraRoleName` | IAM roles | `name`s in `iam.ts` | **Required**; `infraRoleName` only for `BLUE_GREEN` | |
| `cloudwatchLogGroupName` | Log group | name in `cloudwatchlogs.ts` | **Required** | |
| `logMode`, `logMaxBufferSize` | awslogs delivery | `"blocking"`, `"non-blocking"`; e.g. `"25m"` | account setting; `10m` | |
| `containerName`, `image`, `port`, `environment[]` | Container | strings; `{ name, value }` | **Required** except `environment` | |
| `securityGroupNames`, `subnetNames` | Network | names | **Required** | |
| `targetGroupName`, `targetGroupNameGreen`, `listenerName`, `testListenerName` | Link to the ALB | names set in `albs.ts` | — | |
| `awsEcsClusterSettings.<cluster>.containerInsights` | Container Insights | `"enhanced"`, `"enabled"`, `"disabled"` | account setting | `enhanced` adds metric charges |
| `tags` | Tags | map | — | |

## WAF and rate limits of the API (`src/config/shared/waf.ts`, `api.aws`)

- `api.aws.enabled` (default `false`) creates the regional web ACL `<PROJECT_NAME>-aws-waf-acl-api` and associates it with each built ALB that has `verifyOrigin: true` (`src/config/shared/aws/albs.ts`).
- `api.aws.rateLimit` (default `true`, used only with `enabled`) adds two rate rules that answer **429**: the login path (`/auth/login`, `api.rateLimits.login`) and all requests (`api.rateLimits.all`). Both count per client address over `api.rateLimits.windowSeconds`, and only requests with the `X-Origin-Verify` header.
- The managed rule groups `CommonRuleSet`, `KnownBadInputsRuleSet` and `SQLiRuleSet` follow `api.managedRules` (`"log"` or `"block"`). `SizeRestrictions_BODY` only counts, because the API accepts 100 KB bodies.
- With `rateLimit`, the frontend's `/api` behaviors run the CloudFront function `<PROJECT_NAME>-aws-api-client-ip-function`, which sets `X-Client-Ip` to the viewer's address.
- Cost: a web ACL costs a monthly fee, plus a fee per rule and per million requests. Prices checked on 2026-12-27 (US dollars): web ACL 5 per month, rule 1 per month, 0.6 per million requests. From 2027-02-01 the price becomes 0.01 per protected resource per hour, plus the per-request fee.

## CI/CD (`cicd.ts`, `awsCicdConfigs[]`, feature `cicd`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build`, `name`, `key` | Create; ECR / project name; address key | | **Required**; key = `name` | |
| `ecr.imageRetentionInDays` | Expire images after N days | number | **Required** | |
| `ecr.scanOnPush` | Scan on push | `boolean` | **Required** | |
| `ecr.forceDelete` | Delete the repository with its images on destroy | `boolean` | `true` | `false`: destroy fails while the repository contains images (CI/CD pushes images) |
| `codebuild.computeType`, `image`, `type`, `privilegedMode` | Build environment | e.g. `BUILD_GENERAL1_SMALL`; image; `LINUX_CONTAINER`; `boolean` | **Required** | `privilegedMode` is needed for Docker builds |
| `codebuild.securityGroupNames`, `subnetNames` | VPC placement | names | **Required** | |
| `codebuild.repositoryUrl` | Source repository | URL | `appRepositoryUrl` (`src/config/backend/cicd.ts`) | |
| `codebuild.codeConnectionName` | Name of the CodeConnections connection to GitHub (`AVAILABLE`) | name, `byEnv` | `multicloud-github` | Created and approved before the deploy ([getting-started/aws.md](../getting-started/aws.md#connect-to-github)). The ARN is looked up by name at plan time (the plan fails if no such connection exists). When set: the source is read through it, a webhook starts the build on pushes to `cicdTrigger.branches`, and the service role gets `codeconnections:*` on it. Empty: warning, no webhook |
| `codebuild.environmentVariables` | Plain-text variables | `{ name, value }[]` | — | |
| `codebuild.serviceRoleName` | IAM role | name in `iam.ts` | **Required** | |
| `codebuild.cloudwatchLogGroupName` | Log group | name in `cloudwatchlogs.ts` | — | |
| `deployTarget.ecsServiceName` | ECS service the build deploys to | service `name` in `ecs.ts` (`build: true`) | — (build and push only) | Passes `ECS_CLUSTER`, `ECS_SERVICE`, `CONTAINER_NAME` to the build and adds `ecs:DescribeServices` / `UpdateService` on the service, `ecs:RegisterTaskDefinition` / `DescribeTaskDefinition`, and `iam:PassRole` on the service's execution and task roles to the service role. `REPOSITORY_URI` is always passed |
| `tags` | Tags | map | — | |

## IAM (`iam.ts`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `iamRolesConfig[]` | Roles created up-front and referenced by name | `{ name, key?, assumeRolePolicy, managedPolicyArns?, inlinePolicies?: [{ name, policy }], customPolicyNames? }` | — | `policy` is a plain object (JSON-stringified internally). Roles: RDS monitoring, ECS execution / task / infrastructure, CodeBuild |
| `iamPoliciesConfig[]` | Standalone policies shared by roles via `customPolicyNames` | `{ name, key?, policy, description? }` | `[]` | |

## CloudWatch Logs (`cloudwatchlogs.ts`, `cloudwatchLogGroupsConfig[]`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `name` | Log group name | string | **Required** | Must match the name used by the RDS / ECS / CodeBuild / VPN config that writes to it |
| `key` | Terraform address key | string | `name` | |
| `retentionInDays` | Retention | CloudWatch-valid days | `0` (never expire) | |
| `tags` | Tags | map | — | |

## Monitoring (`monitoring.ts`)

### Alerting (feature `alerting`, `awsAlertingConfig`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `notificationTargets[]` | SNS topics | `{ key, name?, emails[], tags? }` | `ops` with `ALERT_EMAILS` | `name` default `<PROJECT_NAME>-aws-alerts-<key>`. Each recipient must confirm the subscription e-mail |
| `metricFilters[]` | Log metric filters | `{ name, key?, logGroupName, pattern, metricName, metricNamespace, value?, defaultValue? }` | `[]` | `logGroupName` must exist in `cloudwatchlogs.ts`. `value` default `"1"` |
| `alarms[]` | Metric alarms | `{ alarmName, key?, namespace, metricName, dimensions, statistic \| extendedStatistic, comparisonOperator, threshold, period, evaluationPeriods, notify?, notifyOnOk?, loadBalancer?, dbs?, enabled?, treatMissingData? }` | API errors, journal and replication check job failures, Aurora transaction logs (`TransactionLogsDiskUsage` above 1 GiB, `dbs`), 5xx and latency (p95 of `TargetResponseTime` above 1 s) of each ALB ([operations.md](../operations.md), "Alerting") | `loadBalancer`: ALB name in `albs.ts`; the alarm is created only when that ALB is built, with its `LoadBalancer` dimension. `dbs`: created only when the `dbs` feature is enabled. `extendedStatistic`: a percentile such as `p95` instead of `statistic`. `enabled: false`: not created. `treatMissingData`: how a period without data counts (`missing`, `ignore`, `breaching`, `notBreaching`). Unset: CloudWatch's `missing`, so the alarm keeps its state. The log alarms use `notBreaching` | `notify`: keys of `notificationTargets`. `notifyOnOk` default `false` |
| `uptimeCheck` | Route 53 health check of `/readyz` per built ALB, alarm in us-east-1 (from build stage 3) | `{ enabled, requestInterval, failureThreshold, notify[] }` | `true`, `30`, `3`, `ops` | `requestInterval`: 30 or 10 seconds. The alarms and their SNS topics (`notify` targets, with their own subscriptions to confirm) are created in us-east-1, where the health check metrics are. An ALB with `verifyOrigin` (and the token) gets no health check: it cannot send the header ([operations.md](../operations.md), "Alerting") |
| `buildNotifications` | CI/CD build results by email (EventBridge rule on the built CodeBuild projects to SNS) | `{ states[], notify[] }` or `undefined` | `SUCCEEDED`, `FAILED`, `STOPPED` to `ops` | Created with the `cicd` feature. Adds a topic policy that lets EventBridge publish (it keeps the default statement, so the CloudWatch alarms keep publishing) |

### Log archive (feature `logArchive`, `awsLogArchiveConfig`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `deleteOnDestroy` | Delete the bucket and logs on destroy | `boolean` | `true` | `false` keeps them, but destroy fails while the bucket is not empty |
| `mode` | Delivery method | `"firehose"` (continuous, per-GB charge), `"export"` (daily via Lambda) | `firehose` | A log group can have at most 2 subscription filters |
| `bucket.name` | S3 bucket | globally unique string | **Required** when `logArchive` is on | Use `byEnv` for per-environment names |
| `bucket.lifecycle` | Glacier / expiry | `{ transitionToGlacierDays?, expireDays? }` | `30`, `365` | |
| `logGroups` | Log groups to archive | names in `cloudwatchlogs.ts` | api-service | |
| `firehose` | Buffering | `{ bufferingSizeMb, bufferingIntervalSeconds }` | `5`, `300` | `firehose` only |
| `export` | Schedule | `{ scheduleExpression, scheduleExpressionTimezone?, lambdaLogRetentionDays }` | `cron(0 2 * * ? *)`, `Asia/Tokyo`, `14` | `export` only. Exports the last full UTC day that ended 12+ hours ago |
| `names` | Names of roles, Lambda, schedule, streams, filters | see `monitoring.ts` | `<PROJECT_NAME>-aws-log-archive-<role>` | |
| `tags` | Tags | map | — | |

## Private DNS (`privatezone.ts`, `awsPrivateZoneParams`, when `hostZones` is on)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `enableConditionalForwarding` | Forward other clouds' private domains with Route 53 Resolver | `boolean` | `true` | |
| `resolverSecurityGroupName` | Security group of the resolver endpoints | name in `securityGroups` | `route53-resolver-sg` | Opens TCP / UDP 53 to the VPC and the other clouds |
| `forwardingDomains` | Domains forwarded to the other clouds | strings | Azure PostgreSQL / Private Link / Azure Files domains, `azure.inner`, `google.inner` | |
| `outboundEndpointName`, `inboundEndpointName` | Resolver endpoint names | string | | |
| `resolverRuleNames` | Rule name per forwarding domain | map | `<PROJECT_NAME>-aws-resolver-rule-<domain>` | |
| `rdsInternalZone` | Private zone for short names | `{ zoneName, comment, tags }` | `aws.inner` | |
| `rdsCnameRecords[]` | Short names of databases | `{ shortName, dbIdentifier, type: "rds" \| "aurora" }` | — | `dbIdentifier` must match `aurorards.ts` |
| `privateZoneComments`, `tags` | Comments and tags | | | |

## VPN (`vpn.ts`, `awsVpnparams`)

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `bgpAwsAsn` | AWS-side BGP ASN | number | `64512` | |
| `vpnGatewayName` | Virtual private gateway name | string | **Required** | |
| `customerGateways.<google\|azure>.customerGatewayNames` | Customer gateway names, one per peer gateway IP (`singleTunnel`: 1, `haBgp`: 2) | strings | `<PROJECT_NAME>-aws-cgw-<destination>-<n>` | |
| `...vpnConnectionNames` | VPN connection names | strings | `<PROJECT_NAME>-aws-vpn-connection-<destination>-<n>` | |
| `...logGroupName` | Log group of tunnel logs | name in `cloudwatchlogs.ts` | **Required** | |
| `...logs` | Tunnel activity logs | `boolean` | **Required** | |
| `...logOutputFormat` | Log format | `"text"`, `"json"` | AWS default | Changing it interrupts each tunnel for several minutes |
| `propagateRouteTableNames` | Route tables that receive VPN routes | route table `name`s | **Required** | |
| `vpnGatewayTags`, `customerGatewayTags` | Tags | map | — | |
