# Frontend configuration

[日本語](frontend.ja.md)

Directory: `src/config/frontend/`. The frontend sites are created by the `frontend` stack (`src/stacks/frontend/frontendstack.ts`), which depends only on `base`. Conventions (`build`, `key`, `names`, references by name) are in [README.md](README.md). AWS, Google and Azure static sites are implemented.

## Sites (`sites.ts`)

`frontendSiteConfigs`: one entry per public site. Each cloud's part refers to a static site of that cloud by name.

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create the site and check it | `boolean` | **Required** | `false`: not checked and not created. `true` creates it only when the cloud is enabled and `clouds.<cloud>.features.frontend` is `true` (`src/config/commonsettings.ts`); otherwise a warning is printed and the site is skipped |
| `name` | Logical name of the site | string | **Required** | |
| `key` | Terraform address key | string | `name` | Keep it when renaming |
| `clouds.aws.staticSite` | AWS static site (`src/config/frontend/aws/staticsites.ts`) that serves the site | name of a built AWS static site | — | Must be `build: true` in `aws/staticsites.ts`, otherwise the synthesis stops |
| `clouds.google.staticSite` | Google static site (`src/config/frontend/google/staticsites.ts`) that serves the site | name of a built Google static site | — | Same rules as `clouds.aws.staticSite` |
| `clouds.azure.staticSite` | Azure static site (`src/config/frontend/azure/staticsites.ts`) that serves the site | name of a built Azure static site | — | Same rules as `clouds.aws.staticSite` |
| `clouds.aws.weight` | Relative weight of AWS in the public name | integer 0–255 | `1` (`FRONTEND_DEFAULT_WEIGHT`) | Used with `publicName` (per cloud, `clouds.<cloud>.weight`) |
| `clouds.google.weight`, `clouds.azure.weight` | Same for Google and Azure | integer 0–255 | `1` | Same |
| `healthCheck.path` | Health check request path | string | `/` (`FRONTEND_DEFAULT_HEALTH_PATH`); `/api/readyz` when `api.enabled` (`FRONTEND_API_HEALTH_PATH`) | Used with `publicName` (HTTPS check of each cloud's own host name). See [API route](#api-route-api) |
| `healthCheck.requestInterval` | Seconds between health checks | number | `30` (`FRONTEND_DEFAULT_REQUEST_INTERVAL`) | Used with `publicName` |
| `healthCheck.failureThreshold` | Failures before a cloud is taken out | number | `3` (`FRONTEND_DEFAULT_FAILURE_THRESHOLD`) | Used with `publicName` |
| `publicName` | One name served by every enabled cloud of the site (per environment, `byEnv`) | DNS name | — (no public name) | Each cloud of the site needs a certificate (`certificateConfig.enabled: true`). Dedicated sites only (Google and Azure); AWS works with any static site. A name that no enabled cloud serves is skipped with a warning (no zone, records or health check) |
| `zone.createZone` | Create the Route 53 public zone of `publicName` (AWS child account) | `true` | — | Must be `true` (an existing zone is not supported yet) |
| `zone.delegateFromParent` | Add the NS records of that zone to the parent zone | `boolean` | — | Needs `state/<env>/parent-dns.json` (see [../getting-started.md](../getting-started.md)); without it the NS records are registered by hand (a warning is printed) |
| `api` | API route: forward `/api` and `/api/*` of the site to the API of each cloud | `{ enabled: boolean, hostNames?: { aws?, google?, azure? } }` | — (no API route) | See the section "API route (`api`)" below |

A cloud with `enabled: false` in `src/config/commonsettings.ts` is left out of the weighted records of the public name.

### API route (`api`)

Example (`src/config/frontend/sites.ts`, the `feweb` site):

```ts
api: { enabled: true },
```

Each cloud's entry of the site forwards `/api` and `/api/*` to the API of the same cloud. The path is not rewritten: the API serves every path also under `/api`. Browsers call `/api/graphql` on the site's own name, so no CORS is needed.

The default API host name of a cloud is `api.<PUBLIC_DOMAIN>` (`src/config/shared/<cloud>/common.ts`). To use another name, set `hostNames.aws`, `hostNames.google` or `hostNames.azure`.

What is created for each cloud:

- **AWS**: the CloudFront distribution gets a custom origin (the API host name, HTTPS only) and cache behaviors for `/api` and `/api/*`. They are not cached (managed policy `CachingDisabled`), allow all methods, and forward the viewer headers, cookies and query strings except `Host` (managed origin request policy `AllViewerExceptHostHeader`).
- **Google Cloud**: the global load balancer gets a global internet NEG (the API host name, port 443) and a backend service (HTTPS). Its custom request headers replace `Host` with the API host name. The URL map routes `/api` and `/api/*` to it. A dedicated load balancer gets a path matcher for every host. Global internet NEGs take no load balancer health check.
- **Azure**: the Application Gateway gets a backend pool with the API host name (HTTPS 443, probe `/healthz`), a URL path map on the site's serving listener with the path rule `/api` and `/api/*`, and a rewrite rule set that adds the header.

**Header**: when `ORIGIN_VERIFY_TOKEN` is set in `.env.<env>`, the entries add `X-Origin-Verify: <value>` to the forwarded requests. The API, with the same value, rejects requests without it. When the variable is unset, no header is added and the API does not check it. See "Origin verify token" in [../operations.md](../operations.md).

**Health check**: a site with `api` checks `/api/readyz` by default, so a cloud whose API is down also leaves the weighted records of the public name. Other sites check `/`. `healthCheck.path` overrides either default. On AWS, with `ORIGIN_VERIFY_TOKEN` set and from build stage 3, an alarm in us-east-1 (`frontendNotifications.aws.apiHealth` in `src/config/frontend/notification.ts`) watches this check and notifies the frontend recipients. It stands in for the ALB's own uptime check, which cannot send the header. A site with `api` and no `publicName` gets a warning: its AWS API is then not watched through the entry.

**Limits**:

- AWS: `cloudfront.spaFallback: true` cannot be combined with the API route. The CloudFront error responses would replace the API's 403 and 404 answers, so the synthesis stops.
- Azure (Basic SKU): a gateway has at most 5 backend pools. Each site with the API route takes two, so the synthesis stops when the limit would be exceeded. Whether the Basic SKU accepts the path rule and the header rewrite is not confirmed yet; check it on a real deployment.

### Security response headers (`securityheaders.ts`)

`src/config/frontend/securityheaders.ts` sets the same response headers on every frontend entry (CloudFront, the Google global load balancer and the Azure Application Gateway): on the static files of every static site and on `/api/*` (`Cache-Control` on `/api/*` only). There is no per-site override. `enabled: false` turns them off, and the entries then answer as before.

| Header | Value | Static files | `/api/*` |
|---|---|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'` | Yes | Yes |
| `Strict-Transport-Security` | `max-age=31536000` | Only a site with a certificate | Only a site with a certificate |
| `X-Content-Type-Options` | `nosniff` | Yes | Yes |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Yes | Yes |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` | Yes | Yes |
| `X-Frame-Options` | `DENY` | Yes | Yes |
| `Cache-Control` | `no-store` | No | Yes |

- **Content-Security-Policy**: the pages may load scripts and styles only from their own origin, and only from files. Inline `<script>` and `<style>` elements, scripts or fonts from third parties (CDNs, analytics) and `eval` are blocked. The policy also stops other sites from framing the site, and forms from posting to another origin. Styles that JavaScript sets through the DOM (React `style` props) are expected to work. Check the screens after a change: a blocked resource shows only in the browser console.
- To change the policy, edit `contentSecurityPolicy` in the config file and deploy the frontend (`CDKTN_STACKS=base,frontend cdktn deploy base frontend`). After the deployment, check with `curl -sI https://<site>/` and `curl -s -o /dev/null -D - https://<site>/api/readyz` that the headers of the table are there, and check the screens in a browser.
- **HSTS**: sent only over HTTPS, and only by a site with a certificate (on Azure, the certificate of the gateway). A browser remembers it for one year for the site's host name. The value has no `includeSubDomains` and no `preload`, so only the host name itself is covered, and it is not in the browsers' preload lists. A browser that has received the header keeps using HTTPS for the site until it expires, even after the header is removed. Before adding `includeSubDomains`, check that every host name under the domain serves HTTPS.
- **`/api/*`**: the API's answers get `Cache-Control: no-store`, so browsers and proxies do not keep them. The app's JSON answers carry only `content-type`.
- **Where they are set**: AWS: one response headers policy per CloudFront distribution for the static files (default behavior), and its own policy for `/api/*`. CSP, HSTS, `nosniff`, the referrer and the frame options go to the policy's security settings; `Permissions-Policy` and `Cache-Control` go to its custom headers. Google: `customResponseHeaders` of the site's backend bucket and of the API backend service. The URL map is shared by several sites and is not changed. Azure: the rewrite rule set `static-headers-<site>` on the listener's default route, and `api-headers-<site>` on the `/api` path rule (it also sets `X-Origin-Verify` when `ORIGIN_VERIFY_TOKEN` is set). Redirect listeners (HTTP to HTTPS) get none.

### CI/CD of the site (`cicd.ts`, the flag `frontendCicd`)

`src/config/frontend/cicd.ts` (`frontendCicdConfig`) describes how each cloud builds the site and uploads it. `src/stacks/frontend/cicd.ts` creates it, called from `frontendstack.ts`. Each cloud builds the site with its own service, from the frontend repository on a push to the environment's branch, and uploads it to the site of that cloud. No VPC is used, and no key is stored.

A cloud gets its CI/CD only when all of these hold:

- `clouds.<cloud>.enabled` is on and `clouds.<cloud>.features.frontendCicd` is on (`src/config/commonsettings.ts`; off for every cloud by default);
- the cloud builds the site (`clouds.<cloud>` in `sites.ts`, and its `features.frontend` is on).

A cloud with the flag on but no built site gets a warning and nothing else.

What is created per cloud:

- **AWS**: a CodeBuild project (no VPC, not privileged) with its build role, a CloudWatch log group, and a webhook for pushes to the branches. The role may write its log group, use the CodeConnections connection, list and write the site's bucket objects, and invalidate the site's CloudFront distribution. Environment variables: `S3_BUCKET`, `CLOUDFRONT_DISTRIBUTION_ID`. The build reads `buildspec.yml`.
- **Google Cloud**: a service account with `logging.logWriter` on the project and `storage.objectAdmin` and `storage.legacyBucketReader` (`gcloud storage rsync` reads the bucket's metadata) on the site's bucket only; a 2nd gen repository on the existing connection; and a Cloud Build trigger (regional) for the branches. The build reads `cloudbuild.yaml`, with the substitution `_GCS_BUCKET`.
- **Azure**: a user-assigned identity with Storage Blob Data Contributor on the site's storage account only; an Azure DevOps service connection (workload identity federation, no secret) and its federated credential; a pipeline (`azure-pipelines.yml`, variable `STORAGE_ACCOUNT`) on the Microsoft-hosted pool "Azure Pipelines", authorized for the connection.

The branches are per environment (`branches`): `dev` uses `["dev"]`, `stg` uses `["staging"]`, `prod` uses `["prod"]`. Each is an exact branch name.

The GitHub connections are the ones the backend uses: the frontend repository (`Otazoman/multipleclouds-frontend-app`) must be covered by the AWS CodeConnections connection, the Google Cloud Build connection and the Azure DevOps GitHub service connection (see [getting-started.md](../getting-started.md)). No new connection is created.

Settings (`src/config/frontend/cicd.ts`):

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `name` | Logical name (construct IDs and default resource names) | string | `feweb` | |
| `site` | Frontend site built and uploaded | name of a built site in `sites.ts` | `feweb` | Otherwise the synthesis stops when a cloud has the flag on |
| `repository.owner`, `repository.name` | GitHub repository of the frontend application | string | `Otazoman`, `multipleclouds-frontend-app` | |
| `branches` | Branches whose pushes start the build (per environment) | list of exact branch names | `dev` / `staging` / `prod` (`byEnv`) | |
| `aws.codeConnectionName` | CodeConnections connection to GitHub (looked up by name) | string | `multicloud-github` | Created by hand, as for the backend |
| `aws.computeType` | CodeBuild compute type | CodeBuild values | `BUILD_GENERAL1_SMALL` | |
| `aws.image` | CodeBuild image (must offer Node.js 22) | CodeBuild image identifier | `aws/codebuild/amazonlinux-x86_64-standard:5.0` | The Amazon Linux 2 image does not list Node.js 22 |
| `aws.buildspec` | Build definition in the repository | path | `buildspec.yml` | |
| `aws.logRetentionInDays` | Days to keep the build logs | CloudWatch values | `30` | |
| `google.connectionName` | Cloud Build GitHub connection (2nd gen) | string | `multicloud-github` | In `google.location` |
| `google.location` | Region of the connection and the trigger | region | `asia-northeast1` (shared `LOCATION`) | |
| `google.filename` | Build definition in the repository | path | `cloudbuild.yaml` | |
| `azure.githubServiceConnectionName` | GitHub service connection of the Azure DevOps project | string | from `src/config/shared/azure/cicd.ts` | |
| `azure.azureServiceConnectionName` | Azure DevOps service connection to the subscription | string | `frontend-deploy` | Must match `azureSubscription` in `azure-pipelines.yml` |
| `azure.ymlPath` | Build definition in the repository | path | `azure-pipelines.yml` | |
| `azure.agentPoolName` | Agent pool | string | `Azure Pipelines` | The Microsoft-hosted pool; nothing is created for it |
| `names.awsRole`, `names.awsProject`, `names.googleServiceAccount`, `names.googleTrigger`, `names.azureIdentity`, `names.azurePipeline` | Resource names (optional) | string | `<PROJECT_NAME>-<cloud>-<type>-<name>` | The Google service account ID is at most 30 characters |

The build definitions are in the frontend repository (`buildspec.yml`, `cloudbuild.yaml`, `azure-pipelines.yml`). Each pipeline must run once by hand before the site has content (see [operations.md](../operations.md)).

### Public name (`publicName`)

Example (`src/config/frontend/sites.ts`, the dev name per environment):

```ts
publicName: byEnv({ default: undefined, dev: "feweb.tohonokai.com" }),
zone: { createZone: true, delegateFromParent: true },
```

What is created for a built site with `publicName`:

- **Zone**: a Route 53 public hosted zone of the name in the child AWS account (the frontend's provider). With `delegateFromParent`, its NS records are written into the parent zone (`ns-delegation-<name>`, UPSERT).
- **Certificates**: the public name is a SAN of each cloud's certificate. ACM (AWS) validates it in the new zone; Google writes the DNS authorization record to the Route 53 zone; Azure's Let's Encrypt job requests it, and `_acme-challenge.<publicName>` is a CNAME (Route 53) to `_acme-challenge-public.<the Azure host name>`, which lego follows (lego v4.35.2 supports CNAME by default).
- **Weighted records**: one `A` record per cloud in the zone of the name, with `set_identifier` = cloud, `weight` and a Route 53 health check of that cloud's own host name (HTTPS, `healthCheck.*`). AWS is an alias to CloudFront; Google and Azure are `A` records to the load balancer / Application Gateway IP.

**Operator step (parent account, before the first deploy with `delegateFromParent`)**: the role in `parent-dns.json` must be allowed to change the NS record of the new name. Add the name to the Route 53 condition of the policy (the list keeps the existing names):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "route53:ChangeResourceRecordSets",
      "Resource": "arn:aws:route53:::hostedzone/<parent hosted zone ID>",
      "Condition": {
        "ForAllValues:StringEquals": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": [
            "<existing names>",
            "feweb.tohonokai.com"
          ]
        }
      }
    }
  ]
}
```

Check the policy in the parent account before `cdktn deploy` (the user runs the deploy). The `ForAllValues` list must contain every name the role changes.

### Mixed weighted records (verify on dev)

An alias record (AWS) and plain `A` records (Google, Azure) in one weighted set, each with a health check: the combination is not verified yet. Check on dev that Route 53 accepts the health check on the alias record and that a cloud whose health check fails leaves the answer (open FEAT-05 §12).

### Certificate expiry and renewal monitoring (`notification.ts`)

`src/config/frontend/notification.ts`: recipients default to `ALERT_EMAILS` (`src/config/shared/notifications.ts`); set `FRONTEND_ALERT_EMAILS` in `.env.<env>` (comma-separated) to send the frontend alerts elsewhere.

| Cloud | What | Threshold setting |
|---|---|---|
| AWS | `DaysToExpiry` alarm per CloudFront certificate (metric and SNS topic in us-east-1) | `aws.expiryThresholdDays` (30) |
| Google | Uptime check of each dedicated site's host name with `validateSsl`, and an alert on the SSL certificate lifetime (email channel per recipient) | `google.expiryThresholdDays` (30) |
| Azure | Log Analytics workspace of the frontend (renewal job logs, `azure.logAnalytics.retentionInDays`, 30), and a scheduled query alert on a failed renewal (action group) | `azure.logAnalytics.retentionInDays` |

Azure renewal alerts (two scheduled query rules, same action group, 15-minute window, any match alerts):

1. **Console lines** (the job's own failure). The `[cert-renew]` lines of `scripts/azure/cert-renew.sh` that report a failure: `returned HTTP` (Key Vault) or `ERROR` (lego). Table `ContainerAppConsoleLogs_CL`:

   ```kusto
   ContainerAppConsoleLogs_CL
   | where Log_s has "[cert-renew]" and (Log_s has "returned HTTP" or Log_s has "ERROR")
   ```

   The script is shared with the backend renewal job, so it is not changed for this alert. A failure that prints none of these lines is caught by rule 2 only if Container Apps writes an `Error` system message for it.

2. **System errors of the job's environment** (failures the script never sees: image pull, container start, revision errors). Table `ContainerAppSystemLogs_CL`, filtered by the environment name (`EnvironmentName_s`) and the `Error` messages Container Apps writes:

   ```kusto
   ContainerAppSystemLogs_CL
   | where EnvironmentName_s == "<frontend cert environment name>" and Log_s has "Error"
   ```

The table and column names are the ones Microsoft documents for Container Apps with a Log Analytics destination (`ContainerAppSystemLogs_CL`, `ContainerAppConsoleLogs_CL`; `ContainerAppName_s`, `EnvironmentName_s`, `Log_s`). Microsoft's log-monitoring page does not list a reason for a failed job execution, so rule 2 matches the documented `Error` messages, not a job-execution reason. To check which messages a failed execution writes, run a failing renewal on dev and query `ContainerAppSystemLogs_CL` for the job name.

Both rules are created without query validation (`skipQueryValidation`), because the `_CL` tables appear only when the first logs arrive. A mistake in a query is therefore not reported by the deploy. After the first logs arrive, run both queries in Log Analytics to check them.

## AWS static sites (`aws/staticsites.ts`)

`awsStaticSiteConfigs`: one entry per site. Each entry creates one private S3 bucket served by one CloudFront distribution (origin access control). The site's host name gets alias records in the AWS public zone that contains it.

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create the site and check it | `boolean` | **Required** | |
| `name` | Logical name, referenced from `sites.ts` | string | **Required** | Unique among the built AWS static sites |
| `key` | Terraform address key | string | `name` | |
| `names.bucket` | S3 bucket name | string | Generated: a prefix of `<PROJECT_NAME>-aws-frontend-bucket-<key>` (at most 37 characters, ending with `-`), and AWS appends a unique suffix | S3 bucket names are globally unique. Set it to use an exact name |
| `names.distribution` | Name tag of the distribution | string | `<PROJECT_NAME>-aws-frontend-distribution-<key>` | CloudFront has no name; used as the `Name` tag |
| `names.originAccessControl` | Name of the origin access control | string | `<PROJECT_NAME>-aws-frontend-oac-<key>` | |
| `hostName` | Name the site is served under | domain name | `<name>.<PUBLIC_DOMAIN>` (`src/config/shared/aws/common.ts`) | Must lie in a built AWS public zone (`src/config/publiczones.ts`), otherwise the synthesis stops. Unique among the built sites |
| `certificateConfig.enabled` | Create a certificate for `hostName` | `boolean` | **Required** | `true` needs `clouds.aws.features.dns` (the base stack creates the AWS public zone only then), otherwise the synthesis stops. `false`: the site is served on the CloudFront domain (`xxxx.cloudfront.net`) with the CloudFront default certificate. No alias and no DNS record |
| `certificateConfig.mode` | How the certificate is obtained | `"AWS_MANAGED"` \| `"IMPORT"` | **Required** | `AWS_MANAGED`: ACM issues it with DNS validation in the zone of `hostName`. `IMPORT`: the files below are uploaded to ACM |
| `certificateConfig.certificatePath` | `IMPORT`: certificate file | path | — | Read at synthesis |
| `certificateConfig.privateKeyPath` | `IMPORT`: private key file | path | — | Read at synthesis. Never commit it |
| `certificateConfig.certificateChainPath` | `IMPORT`: chain file | path | — | Optional |
| `cloudfront.priceClass` | Edge locations used | `"PriceClass_All"` \| `"PriceClass_200"` \| `"PriceClass_100"` | `PriceClass_200` | |
| `cloudfront.defaultRootObject` | Object served at `/` | string | `index.html` | |
| `cloudfront.spaFallback` | Serve `/index.html` (status 200) for 403 and 404 answers | `boolean` | `false` | For single page applications |
| `forceDestroy` | Delete the bucket's objects with the bucket on destroy | `boolean` | **Required** | Can use `byEnv`. `false` keeps the content: a destroy then fails until the bucket is emptied |
| `tags` | Extra tags on the bucket and the distribution | map | — | `Name` and `ManagedBy: "CDKTN"` are always set |

The certificate is requested in `us-east-1` (CloudFront needs it there) for both modes. The synthesis creates the following resources per built site: the bucket with public access blocked, ownership controls (bucket owner enforced), AES256 encryption, the origin access control, the distribution, the bucket policy (only this distribution may read), and with the certificate the A and AAAA alias records.

Outputs: bucket name, distribution id, distribution domain name (`aws-static-<key>-bucket-name`, `aws-static-<key>-distribution-id`, `aws-static-<key>-distribution-domain`).

## Google static sites (`google/staticsites.ts`, `google/loadbalancers.ts`)

`googleStaticSiteConfigs`: one entry per site. Each entry creates one private Cloud Storage bucket, served through a backend bucket of a **global external Application Load Balancer**. The site is either `dedicated` (its own load balancer) or `shared` (a load balancer from `googleFrontendLbConfigs` that several sites use). The host name gets an A record to the load balancer's static IP in the Google public zone that contains it.

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create the site and check it | `boolean` | **Required** | |
| `name` | Logical name, referenced from `sites.ts` | string | **Required** | Unique among the built Google static sites |
| `key` | Terraform address key | string | `name` | |
| `names.bucket` | Bucket name | string | `<PROJECT_NAME>-frontend-<key>` (`PROJECT_NAME` of `src/config/shared/google/common.ts`, i.e. the Google project ID) | Cloud Storage bucket names are global. At most 63 characters and must not contain `google`; the synthesis stops otherwise. Set it when the default is taken |
| `names.backendBucket` | Name of the backend bucket | string | `<PROJECT_NAME>-google-frontend-backend-bucket-<key>` (`PROJECT_NAME` of `src/config/naming.ts`) | |
| `hostName` | Name the site is served under | domain name | `<name>.<PUBLIC_DOMAIN>` (`src/config/shared/google/common.ts`) | Must lie in a built Google public zone (`src/config/publiczones.ts`). Unique among the built sites |
| `location` | Bucket location | string, e.g. `ASIA-NORTHEAST1` | **Required** | |
| `entry` | Load balancer of the site | `{ type: "dedicated", certificateConfig }` \| `{ type: "shared", lbName }` | **Required** | `dedicated`: the site gets its own load balancer, with its certificate for `hostName`. `shared`: `lbName` must be a built entry of `loadbalancers.ts`, otherwise the synthesis stops |
| `website.mainPageSuffix` | Main page of the bucket | string | `index.html` | |
| `website.notFoundPage` | Not-found page of the bucket | string | — | |
| `spaFallback` | Single page application: sets the not-found page to `index.html` | `boolean` | `false` | See the note below |
| `enableCdn` | Cloud CDN on the backend bucket | `boolean` | `false` | |
| `forceDestroy` | Delete the bucket's objects with the bucket on destroy | `boolean` | **Required** | Can use `byEnv`. `false` keeps the content: a destroy then fails until the bucket is emptied |
| `labels` | Labels of the bucket | map | — | `managed_by = "cdktn"` is always set |

The shared load balancers (`loadbalancers.ts`) are listed by `googleFrontendLbConfigs`:

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create the load balancer and check it | `boolean` | **Required** | A built load balancer that no built site uses is skipped with a warning (nothing is created for it) |
| `name` | Logical name, referenced by `entry.lbName` | string | **Required** | |
| `key` | Terraform address key | string | `name` | |
| `names.staticIp` / `urlMap` / `httpsProxy` / `sslPolicy` / `httpProxy` / `forwardingRule` / `certificateMap` | Resource names | string | `<PROJECT_NAME>-google-frontend-<type>-<key>` (`PROJECT_NAME` of `src/config/naming.ts`) | Dedicated sites use the same defaults with their own key |
| `certificateConfig.enabled` | HTTPS on 443 with a certificate for every site host name | `boolean` | **Required** | `true` needs `clouds.google.features.dns`. `false`: HTTP on 80 only, no certificate |
| `certificateConfig.mode` | `"CERTIFICATE_MANAGER"` \| `"IMPORT"` | **Required** | `CERTIFICATE_MANAGER`: one Google-managed certificate with every site host name. `IMPORT`: one certificate file pair that must cover every site host name |
| `certificateConfig.certificatePath` / `privateKeyPath` | `IMPORT`: PEM files | path | — | Read at synthesis. Never commit the key |
| `labels` | Labels of the static IP | map | — | |

The dedicated site's `entry.certificateConfig` has the same fields as the load balancer's `certificateConfig` (one certificate for its `hostName`).

What the synthesis creates per built site: the bucket (uniform bucket-level access, public access prevention `enforced`, website configuration), the backend bucket, and an IAM binding that gives the load balancer's service agent `service-<project number>@https-lb.iam.gserviceaccount.com` the read-only role `roles/storage.objectViewer` on the bucket. The bucket stays private: no `allUsers` grant. The binding is created after the backend bucket, because the service agent exists only after one is created. Per load balancer: a global static IP, a URL map (the first site is the default; a shared load balancer routes each host name to its site with host rules), and then:

- with a certificate: a certificate map with one entry per host name, an HTTPS proxy (443) that uses the map and an SSL policy (`MODERN` profile, TLS 1.2 minimum), and an HTTP proxy (80) whose URL map redirects to HTTPS;
- without a certificate: an HTTP proxy (80) only.

The certificate is a Certificate Manager certificate in location `global`. `CERTIFICATE_MANAGER` uses a DNS authorization (`PER_PROJECT_RECORD`) per host name, whose CNAME record is written to the Google public zone; Google issues and renews the certificate. `IMPORT` uploads the PEM files as a self-managed certificate (not renewed by Google; monitor the expiry). The regional certificates of the backend's load balancers are not affected.

Outputs: bucket name, backend bucket name, and the load balancer IP (`google-static-<key>-bucket-name`, `google-static-<key>-backend-bucket-name`, `google-static-<key>-lb-ip`).

Notes:

- `spaFallback` sets the bucket's `notFoundPage` to `index.html`. The Google documentation pages I could fetch do not say whether a load balancer returns the bucket's not-found page for a backend bucket, so this is not confirmed; check it after the first build. A URL map custom error response was not used: the provider version in use has no path for it, so it cannot serve `/index.html`.
- The bucket is read through the load balancer only. Google documents private backend buckets as read-only access for the load balancer's service agent (https://docs.cloud.google.com/load-balancing/docs/https/ext-load-balancer-backend-buckets).

## Azure static sites (`azure/staticsites.ts`, `azure/appgateways.ts`, `azure/network.ts`, `azure/keyvault.ts`)

`azureStaticSiteConfigs`: one entry per site. Each entry creates one storage account with a static website (`$web`), served by an **Application Gateway** in the frontend's own VNet (`azure/network.ts`). The site is either `dedicated` (its own gateway) or `shared` (a gateway from `azureFrontendAppGwConfigs` that several sites use, one HTTPS listener per host name). The host name gets an A record to the gateway's public IP in the Azure public zone that contains it.

Several gateways (dedicated sites and shared gateways) share the frontend VNet's gateway subnet (`10.200.0.0/24`, `/24` recommended for v2). Each gateway has its own public IP, identity, certificate, renewal job and listener limits (Basic: 5 listeners and 5 routing rules per gateway). The synthesis stops when two gateways would get the same resource name (for example a dedicated site key equal to a shared gateway key).

Before the first deploy, the **resource group must exist**: it is created by hand, not by cdktn. Its name is `frontendAzureNetworkConfig.resourceGroupName` (default: `RESOURCE_GROUP` of `src/config/shared/azure/common.ts`). The frontend resources are created in it.

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create the site and check it | `boolean` | **Required** | |
| `name` | Logical name, referenced from `sites.ts` | string | **Required** | Unique among the built Azure static sites |
| `key` | Terraform address key | string | `name` | |
| `names.storageAccount` | Storage account name | 3-24 lowercase letters and digits | `<PROJECT_NAME>azurefe<key>` | Storage account names are globally unique. A default that is not valid stops the synthesis: set the name |
| `names.appGateway` | Application Gateway of a dedicated site | string | `<PROJECT_NAME>-azure-fe-appgw-<key>` | |
| `hostName` | Name the site is served under | domain name | `<name>.<PUBLIC_DOMAIN>` (`src/config/shared/azure/common.ts`) | Must lie in a built Azure public zone (`src/config/publiczones.ts`). Unique among the built sites |
| `entry` | Gateway of the site | `{ type: "dedicated", sku, capacity?, certificateConfig }` \| `{ type: "shared", lbName }` | **Required** | `dedicated`: the site gets its own gateway with its certificate for `hostName`. `shared`: `lbName` must be a built entry of `appgateways.ts`, otherwise the synthesis stops |
| `entry.sku` (dedicated) | Gateway SKU | `"Basic"` \| `"Standard_v2"` | **Required** | See the Basic notes below |
| `entry.capacity` (dedicated) | Instances | number | `1` | `Basic`: 1 or 2 |
| `entry.certificateConfig` (dedicated) | Certificate of `hostName` | see the certificate table below | **Required** | |
| `website.indexDocument` | Index document | string | `index.html` | |
| `website.error404Document` | Not-found document | string | — | |
| `spaFallback` | Single page application: the not-found document is `index.html` | `boolean` | `false` | Ignored when `website.error404Document` is set |
| `probePath` | Request path of the gateway's health probe | string | `/` | The probe uses the storage web endpoint's host name over HTTPS, every 30 seconds, and takes the backend out after 3 failures |

Shared gateways (`appgateways.ts`, `azureFrontendAppGwConfigs`):

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create the gateway and check it | `boolean` | **Required** | A built gateway that no built site uses is skipped with a warning (nothing is created for it) |
| `name` | Logical name, referenced by `entry.lbName` | string | **Required** | |
| `key` | Terraform address key | string | `name` | |
| `names.gateway` / `publicIp` / `identity` | Resource names | string | `<PROJECT_NAME>-azure-fe-appgw-<key>`, `<PROJECT_NAME>-azure-appgw-pip-<gateway>`, `<PROJECT_NAME>-azure-frontend-identity-<key>` | |
| `sku` | Gateway SKU | `"Basic"` \| `"Standard_v2"` | **Required** | |
| `capacity` | Instances | number | `1` | `Basic`: 1 or 2 |
| `certificateConfig` | Certificate of the host names of the sites on this gateway | see below | **Required** | `LETS_ENCRYPT`: one certificate covers every host name of the gateway (they must lie in the same Azure public zone) |

Certificates (`certificateConfig`, same fields for dedicated and shared):

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `enabled` | Serve HTTPS with a certificate | `boolean` | **Required** | `false`: HTTP on 80 only, no certificate, no Key Vault, no renewal job. A single site then accepts any host name |
| `mode` | How the certificate is obtained | `"LETS_ENCRYPT"` \| `"IMPORT"` | **Required** | `LETS_ENCRYPT` needs `clouds.azure.features.dns` (the base stack creates the zone only then), otherwise the synthesis stops |
| `keyVaultCertificateName` | `LETS_ENCRYPT`: certificate name in the Key Vault | string | `<PROJECT_NAME>-azure-frontend-cert-<key>` | |
| `acmeServer` | `LETS_ENCRYPT`: ACME directory | `"production"` \| `"staging"` | `production` | `staging` for tests: its certificates are not trusted by browsers |
| `renewalJobName` | `LETS_ENCRYPT`: renewal job name (at most 32 characters) | string | `<PROJECT_NAME>-azure-fe-cert-<key>` (shortened) | |
| `data` | `IMPORT`: PFX file (or base64 data) | path | — | Read at synthesis |
| `password` | `IMPORT`: PFX password | string | — | Set it from `process.env`, never write it in the file. Required with `IMPORT` |

What the synthesis creates (the frontend VNet, the site's storage and gateway, and the certificate parts when used):

- VNet `10.200.0.0/16` (`frontendAzureNetworkConfig.vnetAddressSpace`) with the subnet `10.200.0.0/24` for the gateways only. It does not overlap the backend's VNets (`10.0.0.0/16`, `10.1.0.0/16`, `10.2.0.0/16`, `10.100.0.0/16`); the frontend test checks it.
- Storage account (StorageV2, LRS, TLS 1.2 at least, HTTPS only, no public blob containers) with the static website. The gateway's backend is the account's web endpoint (`primary_web_host`): HTTPS on 443, Host header set to that host name, and the probe uses the same host name.
- Gateway: static public IP (Standard), HTTPS listener per host name on 443 with the certificate, and an HTTP listener per host name on 80 that redirects to the HTTPS listener (with a certificate), or serves the site (without one). Several sites on one gateway are told apart by Host.
- `LETS_ENCRYPT` only: a Key Vault `multicloud-fe-kv-001` (`src/config/frontend/azure/keyvault.ts`, globally unique name, 3-24 characters) with **public network access enabled and RBAC only** (no private endpoint, no private DNS zone). The gateway's user-assigned identity gets "Key Vault Secrets User" on it. A Container Apps environment without a VNet (`frontend-cert-env`) runs the renewal job of each gateway (`src/constructs/container/azurecertjob.ts`, the backend's script `scripts/azure/cert-renew.sh`): its system identity gets "DNS Zone Contributor" on the Azure public zone and "Key Vault Certificates Officer" on the vault. The deploy starts the job once and waits for it (`scripts/azure/cert-job-wait.sh`), so the certificate exists before the gateway is created. The gateway references the certificate without a version, so renewals are picked up.
- A record of each host name in the Azure public zone (`features.dns`), pointing to the gateway's public IP.

Outputs: storage account name, web host and gateway public IP (`azure-static-<key>-storage-account-name`, `azure-static-<key>-web-host`, `azure-static-gateway-<gateway key>-ip`).

Basic SKU notes (preview; the feature `AllowApplicationGatewayBasicSku` must be registered in the subscription):

- Fixed capacity of 1 or 2, no autoscale. The routing rules carry a priority (required by the v2 tiers).
- Limits per gateway: 5 listeners, 5 routing rules, 5 backend pools. Each site takes one backend pool, one HTTP listener and one rule, plus an HTTPS listener and a rule with a certificate. A shared Basic gateway therefore holds at most 5 sites without a certificate, but at most 2 sites with certificates. Synthesis stops when a gateway would exceed the limit: use fewer sites on it, or `Standard_v2`.
- Not used here: WAF, URL rewrite, mutual TLS, Private Link.

Deleting a storage account deletes its content (Azure has no `forceDestroy` setting for storage accounts, so none is needed). Destroy the stack with the content you want to keep backed up elsewhere.

## WAF and rate limits of the entry (`src/config/shared/waf.ts`, `frontend`)

The switches and limits of the frontend's WAF are not in this stack's config: they are in `src/config/shared/waf.ts`, under `frontend` (see [operations](../operations.md#frontend-entry-frontend)). They cannot be switched in the config files of this stack. Notes:

- The WAF covers every built site of the cloud (AWS: each distribution; Google: the `/api` backend service of each site that has an API route; Azure: the entry gateways). The site's `api` route does not switch it on or off.
- Google: a site without an API route gets no Cloud Armor policy (a warning is printed), because the static files cannot be rate limited.
- Azure: with `frontend.azure.enabled`, the entry gateways are WAF_v2 and the `sku` of each gateway in `azure/appgateways.ts` and `azure/staticsites.ts` is not used. The TLS policy of WAF_v2 is `AppGwSslPolicy20220101`; the Basic policy `AppGwSslPolicy20170401S` is kept only for Basic.

## Example

`feweb` is declared with `build: true` and its certificate enabled in `sites.ts` (public name `feweb.tohonokai.com`; the name is set per environment with `byEnv`), and in `aws/staticsites.ts`, `google/staticsites.ts` and `azure/staticsites.ts`. The three dedicated sites serve it. The examples do not switch anything themselves: each cloud creates its part only when `clouds.<cloud>.enabled` and `features.frontend` are on in `src/config/commonsettings.ts`. A cloud that is off is skipped with a warning at synthesis.

The shared examples (`google/loadbalancers.ts` `frontend-shared`, `azure/appgateways.ts` `frontend-appgw`) are `build: true`, but no built site uses them yet. Each is skipped with a warning, and nothing is created for it. To use one, add a built site with `entry: { type: "shared", lbName }` that names it.

With the committed settings (AWS and Google disabled, Azure enabled with `features.dns`), the frontend creates the Azure example, the public name zone with its health check and records. The AWS and Google parts are skipped with a warning.

### Prerequisites per cloud

| Cloud | Needs (`src/config/commonsettings.ts`) | Notes |
|---|---|---|
| AWS | `clouds.aws.enabled: true`, `features.frontend: true`, `features.dns: true` (the zone of `PUBLIC_DOMAIN` is created only with `dns`) | The public name zone is created in the AWS child account, so AWS credentials are needed even when AWS is otherwise off |
| Google | `clouds.google.enabled: true`, `features.frontend: true`, `features.dns: true`; the Google project `PROJECT_NAME` (`src/config/shared/google/common.ts`) | The Google public zone of the host name must be built in `src/config/publiczones.ts` |
| Azure | `clouds.azure.enabled: true`, `features.frontend: true`, `features.dns: true`; Application Gateway Basic SKU; Let's Encrypt for the dedicated certificate | |
| `feweb.tohonokai.com` (public name) | The parent zone delegation (`state/<env>/parent-dns.json`, or the NS records added by hand) | Without the file a warning is printed. |

Each cloud's host name `feweb.<PUBLIC_DOMAIN>` needs that cloud's public zone, built in `src/config/publiczones.ts`.
