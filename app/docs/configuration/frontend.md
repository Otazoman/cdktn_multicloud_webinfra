# Frontend configuration

[日本語](frontend.ja.md)

Directory: `config/frontend/`. The frontend sites are created by the `frontend` stack (`stacks/FrontendStack.ts`), which depends only on `base`. Conventions (`build`, `key`, `names`, references by name) are in [README.md](README.md). AWS and Google static sites are implemented; Azure entries are added later.

## Sites (`sites.ts`)

`frontendSiteConfigs`: one entry per public site. Each cloud's part refers to a static site of that cloud by name.

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create the site and check it | `boolean` | **Required** | `false`: not checked and not created |
| `name` | Logical name of the site | string | **Required** | |
| `key` | Terraform address key | string | `name` | Keep it when renaming |
| `clouds.aws.staticSite` | AWS static site (`config/frontend/aws/staticsites.ts`) that serves the site | name of a built AWS static site | — | Must be `build: true` in `aws/staticsites.ts`, otherwise the synthesis stops |
| `clouds.google.staticSite` | Google static site (`config/frontend/google/staticsites.ts`) that serves the site | name of a built Google static site | — | Same rules as `clouds.aws.staticSite` |
| `clouds.aws.weight` | Relative weight of AWS in the public name | number | `1` (`FRONTEND_DEFAULT_WEIGHT`) | Not used yet (public name: PR5) |
| `healthCheck.path` | Health check request path | string | `/` (`FRONTEND_DEFAULT_HEALTH_PATH`) | Not used yet (PR5) |
| `healthCheck.requestInterval` | Seconds between health checks | number | `30` (`FRONTEND_DEFAULT_REQUEST_INTERVAL`) | Not used yet (PR5) |
| `healthCheck.failureThreshold` | Failures before a cloud is taken out | number | `3` (`FRONTEND_DEFAULT_FAILURE_THRESHOLD`) | Not used yet (PR5) |

The public name (`publicName`) and its zone are not part of this file yet: they are added with the public name (FEAT-05 PR5).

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
| `hostName` | Name the site is served under | domain name | `<name>.<PUBLIC_DOMAIN>` (`config/aws/common.ts`) | Must lie in a built AWS public zone (`config/publiczones.ts`), otherwise the synthesis stops. Unique among the built sites |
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
| `names.bucket` | Bucket name | string | `<PROJECT_NAME>-frontend-<key>` (`PROJECT_NAME` of `config/google/common.ts`, i.e. the Google project ID) | Cloud Storage bucket names are global. At most 63 characters and must not contain `google`; the synthesis stops otherwise. Set it when the default is taken |
| `names.backendBucket` | Name of the backend bucket | string | `<PROJECT_NAME>-google-frontend-backend-bucket-<key>` (`PROJECT_NAME` of `config/naming.ts`) | |
| `hostName` | Name the site is served under | domain name | `<name>.<PUBLIC_DOMAIN>` (`config/google/common.ts`) | Must lie in a built Google public zone (`config/publiczones.ts`). Unique among the built sites |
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
| `build` | Create the load balancer and check it | `boolean` | **Required** | A built load balancer that no built site uses stops the synthesis |
| `name` | Logical name, referenced by `entry.lbName` | string | **Required** | |
| `key` | Terraform address key | string | `name` | |
| `names.staticIp` / `urlMap` / `httpsProxy` / `httpProxy` / `forwardingRule` / `certificateMap` | Resource names | string | `<PROJECT_NAME>-google-frontend-<type>-<key>` (`PROJECT_NAME` of `config/naming.ts`) | Dedicated sites use the same defaults with their own key |
| `certificateConfig.enabled` | HTTPS on 443 with a certificate for every site host name | `boolean` | **Required** | `true` needs `clouds.google.features.dns`. `false`: HTTP on 80 only, no certificate |
| `certificateConfig.mode` | `"CERTIFICATE_MANAGER"` \| `"IMPORT"` | **Required** | `CERTIFICATE_MANAGER`: one Google-managed certificate with every site host name. `IMPORT`: one certificate file pair that must cover every site host name |
| `certificateConfig.certificatePath` / `privateKeyPath` | `IMPORT`: PEM files | path | — | Read at synthesis. Never commit the key |
| `labels` | Labels of the static IP | map | — | |

The dedicated site's `entry.certificateConfig` has the same fields as the load balancer's `certificateConfig` (one certificate for its `hostName`).

What the synthesis creates per built site: the bucket (uniform bucket-level access, public access prevention `enforced`, website configuration), the backend bucket, and an IAM binding that gives the load balancer's service agent `service-<project number>@https-lb.iam.gserviceaccount.com` the read-only role `roles/storage.objectViewer` on the bucket. The bucket stays private: no `allUsers` grant. The binding is created after the backend bucket, because the service agent exists only after one is created. Per load balancer: a global static IP, a URL map (the first site is the default; a shared load balancer routes each host name to its site with host rules), and then:

- with a certificate: a certificate map with one entry per host name, an HTTPS proxy (443) that uses the map, and an HTTP proxy (80) whose URL map redirects to HTTPS;
- without a certificate: an HTTP proxy (80) only.

The certificate is a Certificate Manager certificate in location `global`. `CERTIFICATE_MANAGER` uses a DNS authorization (`PER_PROJECT_RECORD`) per host name, whose CNAME record is written to the Google public zone; Google issues and renews the certificate. `IMPORT` uploads the PEM files as a self-managed certificate (not renewed by Google; monitor the expiry). The regional certificates of the backend's load balancers are not affected.

Outputs: bucket name, backend bucket name, and the load balancer IP (`google-static-<key>-bucket-name`, `google-static-<key>-backend-bucket-name`, `google-static-<key>-lb-ip`).

Notes:

- `spaFallback` sets the bucket's `notFoundPage` to `index.html`. The Google documentation pages I could fetch do not say whether a load balancer returns the bucket's not-found page for a backend bucket, so this is not confirmed; check it after the first build. A URL map custom error response was not used: the provider version in use has no path for it, so it cannot serve `/index.html`.
- The bucket is read through the load balancer only. Google documents private backend buckets as read-only access for the load balancer's service agent (https://docs.cloud.google.com/load-balancing/docs/https/ext-load-balancer-backend-buckets).

## Example

`sites.ts`, `aws/staticsites.ts` and `google/staticsites.ts` contain an example `feweb` with `build: false`. Set the entries to `build: true` to create them. The host name `feweb.<PUBLIC_DOMAIN>` needs the AWS public zone, which the base stack creates only when `clouds.aws.features.dns` is on (`config/commonsettings.ts`); otherwise the frontend stack cannot find the zone at deploy.
