# Frontend configuration

[日本語](frontend.ja.md)

Directory: `config/frontend/`. The frontend sites are created by the `frontend` stack (`stacks/FrontendStack.ts`), which depends only on `base`. Conventions (`build`, `key`, `names`, references by name) are in [README.md](README.md). Only AWS static sites are implemented so far; Google and Azure entries are added later.

## Sites (`sites.ts`)

`frontendSiteConfigs`: one entry per public site. Each cloud's part refers to a static site of that cloud by name.

| Item | Description | Allowed values | Default | Notes |
|---|---|---|---|---|
| `build` | Create the site and check it | `boolean` | **Required** | `false`: not checked and not created |
| `name` | Logical name of the site | string | **Required** | |
| `key` | Terraform address key | string | `name` | Keep it when renaming |
| `clouds.aws.staticSite` | AWS static site (`config/frontend/aws/staticsites.ts`) that serves the site | name of a built AWS static site | — | Must be `build: true` in `aws/staticsites.ts`, otherwise the synthesis stops |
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

## Example

`sites.ts` and `aws/staticsites.ts` contain an example `feweb` with `build: false`. Set both to `build: true` to create it. The host name `feweb.<PUBLIC_DOMAIN>` needs the AWS public zone, which the base stack creates only when `clouds.aws.features.dns` is on (`config/commonsettings.ts`); otherwise the frontend stack cannot find the zone at deploy.
