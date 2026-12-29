# Getting started (preparation before the first build)

[日本語](getting-started.ja.md)

This is the list of preparation to finish before you build your first environment ([Build an environment](operations.md#build-an-environment)).

## Overview

Read the "When" column and do only the steps you need.

| Order | Task | When it is needed | Guide |
|---|---|---|---|
| 1 | Tools and prerequisites | [Once] Set up the work machine | [Tools and prerequisites](#tools-and-prerequisites) |
| 2 | Create the environment file and start the container | [Once per environment] `dev`, `stg`, `prod` each | [Create the environment file and start the container](#create-the-environment-file-and-start-the-container) |
| 3 | Certificates and keys | [Only for some features] Importing a Google Cloud or Azure certificate, a test certificate, the Azure VMs | [Certificates and keys](getting-started/certificates.md) |
| 4 | Prepare AWS | [Once per account] For an environment that uses AWS. Permissions depend on the features | [Prepare AWS](getting-started/aws.md) |
| 5 | Prepare Google Cloud | [Once per project] For an environment that uses Google Cloud | [Prepare Google Cloud](getting-started/google.md) |
| 6 | Prepare Azure | [Once per subscription] For an environment that uses Azure | [Prepare Azure](getting-started/azure.md) |
| 7 | Delegate the public DNS subdomains | [Only for some features] When you use public zones (`features.dns`). Automatic or manual, depending on the parent zone | [Delegate the public DNS subdomains](getting-started/dns.md) |
| 8 | Connect CI/CD to GitHub | [Only for some features] Once per cloud that uses `cicd`. Approval in a browser | [AWS](getting-started/aws.md#connect-to-github), [Google Cloud](getting-started/google.md#connect-to-github), [Azure](getting-started/azure.md#connect-to-github) |
| 9 | Write the settings | [Per environment] Before the build, when you decide the enabled clouds and the values | [Write the settings](#write-the-settings) |
| 10 | Check before the build | [Every time] Just before you start the build | [Check before the build](#check-before-the-build) |

When the preparation is complete, go on to [Build an environment](operations.md#build-an-environment).

## Tools and prerequisites

**When**: The first time you use the work machine.

### Basic commands

1. On the work machine (host), install Docker and Docker Compose. Check:
   ```bash
   docker compose version
   ```
   Success: the Compose version is shown.
2. On the host, install the CLI of each cloud you use (AWS CLI, Azure CLI, gcloud). For Google Cloud you can also work in Cloud Shell.
3. Prepare the account of each cloud you use: an AWS account, a Google Cloud project, an Azure subscription.

### Notes

- Tested versions: Docker 28.5, Compose 2.40 (Ubuntu 24.04).
- All builds run inside the `cdktn-webinfra` container, which has Node.js, the cdktn CLI, Terraform and OpenTofu (see `Dockerfile`).
- A frontend site with a public name (`publicName`) needs AWS credentials, even when AWS is otherwise disabled ([configuration/frontend.md](configuration/frontend.md#prerequisites-per-cloud)).

## Create the environment file and start the container

**When**: The first time you start the container of an environment (`dev`, `stg`, `prod`).

### Basic commands

1. In the repository root, create the tool-version file (host).
   ```bash
   cp .env.sample .env
   ```
2. Create the environment file (host). The example is `dev`. It is not in Git.
   ```bash
   cp .env.ENV.sample .env.dev
   ```
3. Fill in the values in `.env.dev` (host editor). See the tables below.
4. Create `ORIGIN_VERIFY_TOKEN` and `SESSION_SECRET` with the following command (host). Run it twice so the two values differ. Paste each output into its line in `.env.dev`. Do not write the values in the command line.
   ```bash
   openssl rand -hex 32
   ```
   Success: the output is 64 letters and digits.
5. Check the accounts (host). See [Account check](#account-check).
6. Start the container (host, repository root).
   ```bash
   DEPLOY_ENV=dev docker compose -p cdktn-dev up -d --build
   ```
   Success: `docker compose -p cdktn-dev ps` shows the container as `running`.
7. Open a shell in the container and install the dependencies (host, then inside the container).
   ```bash
   docker compose -p cdktn-dev exec cdktn-webinfra bash
   npm install
   cdktn get
   ```
   Success: the working directory is `/app`, and `.gen/` is created. When you change `cdktf.json`, run `cdktn get` again.
8. If you add a value to `.env.dev` later, pass it without recreating the container (host, repository root).
   ```bash
   export ORIGIN_VERIFY_TOKEN="$(grep '^ORIGIN_VERIFY_TOKEN=' .env.dev | cut -d= -f2- | tr -d "\"'")"
   export SESSION_SECRET="$(grep '^SESSION_SECRET=' .env.dev | cut -d= -f2- | tr -d "\"'")"
   docker exec -it -e ORIGIN_VERIFY_TOKEN -e SESSION_SECRET cdktn-dev-cdktn-webinfra-1 bash
   ```
   Success: in the shell that opened, the following shows `dev 64 64` (the numbers are the lengths of the values).
   ```bash
   echo "$DEPLOY_ENV ${#ORIGIN_VERIFY_TOKEN} ${#SESSION_SECRET}"
   ```

### Account check

In step 5, check that the host CLIs point to the accounts of this environment (run `az login` first).

```bash
aws sts get-caller-identity --query Account --output text   # AWS: 12-digit ID = accounts.awsAccountId
az account show --query id --output tsv                     # Azure: = accounts.azureSubscriptionId
gcloud config get-value project                             # Google Cloud: = GOOGLE_CLOUD_PROJECT in .env.dev
```

You write `accounts` in [Write the settings](#write-the-settings).

### Variables (credentials)

| Variable | Description |
|---|---|
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | AWS IAM user credentials |
| `ARM_SUBSCRIPTION_ID`, `ARM_CLIENT_ID`, `ARM_CLIENT_SECRET`, `ARM_TENANT_ID`, `ARM_ENVIRONMENT` | Azure service principal |
| `GOOGLE_CLOUD_KEYFILE_JSON` | Path **inside the container** to the Google Cloud service account key. `compose.yaml` mounts the host directory that contains the key |
| `GOOGLE_CLOUD_PROJECT` | Google Cloud project ID |

### Secrets

| Variable | Used by |
|---|---|
| `AWSDB_ROOT_USER`, `AWSDB_ROOT_PASSWORD` | RDS / Aurora administrator |
| `GOOGLEDB_ROOT_USER`, `GOOGLEDB_ROOT_PASSWORD` | Cloud SQL administrator |
| `AZUREDB_ROOT_USER`, `AZUREDB_ROOT_PASSWORD` | Azure Database administrator |
| `AZURE_APPGW_SSL_CERT_PASSWORD` | Password of the Application Gateway PFX certificate ([Certificates and keys](getting-started/certificates.md)) |
| `GOOGLE_AZURE_VPN_PRESHARED_KEY` | Pre-shared key of the Google Cloud and Azure VPN tunnels |
| `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` | Object ID of the "DevOpsInfrastructure" service principal ([Prepare Azure](getting-started/azure.md#connect-to-github)). Keep it out of Git |
| `ALERT_EMAILS` | Addresses that receive the alerts of every cloud, comma-separated. Keep it out of Git. AWS sends each address a confirmation email first |
| `FRONTEND_ALERT_EMAILS` | Optional. Addresses for the frontend alerts, comma-separated. If empty, `ALERT_EMAILS` is used. Keep it out of Git |
| `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` | Object IDs (comma-separated) of the users who put the database secrets into the Azure Key Vault from an Azure VM. Check yours with `az ad signed-in-user show --query id -o tsv`. Without it, the command fails with `ForbiddenByRbac`. Keep it out of Git |
| `ORIGIN_VERIFY_TOKEN` | Optional. Value of the `X-Origin-Verify` header that the frontend sends to the API (step 4). Letters and digits only, 32 to 128 characters. If empty, the API does not check the header. Keep it out of Git ([operations.md](operations.md#origin-verify-token-and-session-settings)) |
| `SESSION_SECRET` | Key that signs the login sessions of the books app's API (at least 32 bytes; step 4). Required on a cloud with a database. The same value on every cloud. Keep it out of Git ([operations.md](operations.md#origin-verify-token-and-session-settings)) |
| `ALLOWED_ORIGIN` | Optional. Origin of the frontend site that the API accepts for POST requests (for example `https://feweb.example.com`). If empty, `https://<the site's public name>`. Keep it out of Git |

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `Set DEPLOY_ENV (dev, stg or prod)` | `docker compose` ran without `DEPLOY_ENV` | Add `DEPLOY_ENV=dev`, as in step 6 |
| `DEPLOY_ENV is not set. Use one of: dev, stg, prod` | `DEPLOY_ENV` is empty in the container | Start the container with the environment, as in step 6 |
| `Unknown DEPLOY_ENV "…". Use one of: dev, stg, prod.` | The environment name is misspelled | Use `dev`, `stg` or `prod` |
| `echo` shows `dev 0 0` or similar | The values are empty, or they were not passed (step 8) | Fill in the values in `.env.dev`, and pass them with step 8 |
| A value is cut off | A value that contains `$` is not in quotes | Wrap the value in single quotes (see Notes) |

### Notes

- The container reads `.env.<env>` only when it starts. Fill in the values before you start it.
- The environment names are listed in `ENVIRONMENTS` in `src/config/environment.ts`. To add an environment, add its name there and create `.env.<env>`.
- Start another environment with its own project name, for example `DEPLOY_ENV=prod docker compose -p cdktn-prod up -d --build`.
- All containers share `app/` and `cdktf.out/`. Do not synthesize or deploy two environments at the same time.
- Docker Compose reads `.env.<env>`. Wrap a value that contains `$` in **single** quotes (otherwise `$...` is expanded as a variable, also inside double quotes). Wrap a value that contains ` #` in quotes (otherwise the rest of the line is a comment).

## Write the settings

**When**: Before the build, when you decide which clouds and features are enabled, the per-environment values and the names.

### Basic commands

1. For values that differ per environment, use `byEnv()` where the value is set (`src/config/environment.ts`).
   ```ts
   instanceType: byEnv({ dev: "t3.micro", stg: "t3.small", prod: "t3.medium" }),
   build: byEnv({ default: false, stg: true }),   // default + overrides
   ```
2. Global switches are in `src/config/commonsettings.ts`.

   | Setting | Description |
   |---|---|
   | `accounts` | Account IDs per environment ([Account check](#account-check)) |
   | `vpnMode` | `"singleTunnel"`: single-tunnel VPN with static routes. `"haBgp"`: HA VPN with BGP. Default: `dev` and `stg` `singleTunnel`, `prod` `haBgp` |
   | `useVpn` | Create VPN resources |
   | `awsToGoogle`, `awsToAzure`, `googleToAzure` | Connect two clouds **directly** with VPN. With two of them enabled, the shared cloud acts as a hub and routes between the other two with BGP (`haBgp` only) |
   | `hostZones` | Create private DNS zones and cross-cloud DNS forwarding |
   | `clouds.<cloud>.enabled` | Create the cloud's network and everything on it (`<cloud>`: `aws`, `google`, `azure`) |
   | `clouds.<cloud>.features` | Features: `vms`, `dbs`, `storage`, `containers`, `cicd`, `dns`, `alerting`, `logArchive`, `frontend`, `frontendCicd` |

3. Per-cloud settings are in `src/config/backend/<cloud>/` (networks, VM sizes, database engines, container images, and so on), and the frontend is in `src/config/frontend/` ([configuration/](configuration/README.md)).
4. Write the CI/CD values as in this table.

   | Value | File | Item |
   |---|---|---|
   | `$GITHUB_OWNER`, `$GITHUB_REPO` | `src/config/backend/cicd.ts` | `appRepository` (shared by every cloud) |
   | Branches that start the build | `src/config/backend/cicd.ts` | `cicdTrigger.branches` (`byEnv`: dev `dev`, stg `staging`, prod `prod`) |
   | `$AWS_CONNECTION_NAME` | `src/config/backend/aws/cicd.ts` | `codebuild.codeConnectionName` (`byEnv`; default `multicloud-github`) |
   | `$GCP_CONNECTION_NAME` | `src/config/backend/google/cicd.ts` | `githubTrigger.connectionName` (created in `$GCP_REGION`) |
   | `$ADO_ORG`, `$ADO_PROJECT`, the service connection name | `src/config/shared/azure/cicd.ts` | `organization`, `project`, `githubServiceConnectionName` (`byEnv`) |
   | The DevOpsInfrastructure object ID | `.env.<env>` | `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` |

5. The WAF and rate-limit switches are in `src/config/shared/waf.ts`. All switches are off by default (the Azure API gateway is on in dev). For how to switch them and their notes, see [Switch the WAF and rate limits](operations.md#switch-the-waf-and-rate-limits).

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| synth warning: `codeConnectionName` is empty | The CodeBuild project is created without a webhook and cannot read the private repository | Write the connection name in `codebuild.codeConnectionName` |
| synth warning: no `parent-dns.json` | The NS records cannot be registered automatically | Do step 5 of [Delegate the public DNS subdomains](getting-started/dns.md#automatic-delegation), or follow [Manual delegation](getting-started/dns.md#manual-delegation) |
| synth warning: `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` is missing | Step 11 of the Azure CI/CD is not done | Do step 11 of [Prepare Azure](getting-started/azure.md#connect-to-github) |

### Notes

- Names that must be unique across all environments (Key Vault, ACR, Azure Database servers, storage accounts) use `envScopedName()`. `dev` keeps the name, and other environments get the environment name appended.
- The BGP addresses (APIPA) of each VPN pair, used with `haBgp`, are set in `src/config/backend/vpn/addressplan.ts`. `npx jest __tests__/backend/addressplan.test.ts` checks them.
- Features do not depend on VPN connections. A feature is created whenever its cloud and the feature are enabled, even with `useVpn = false`.

### Resource names

Every resource name, including sub-resources such as Application Gateway listeners and IP configurations, is set in the config file of the feature that creates it. For example, VPN names are in `src/config/backend/<cloud>/vpn.ts`, and subnet names are in `src/config/backend/<cloud>/vpc*/subnets.ts`.

- Where an entry's `name` is a logical key referenced from other settings, the actual cloud-side name is set separately (`resourceName`, or a `names` block for the resources created for that entry).
- When a name is omitted, a default name is generated: `<PROJECT_NAME>-<cloud>-<resource type>[-<key>]`. `PROJECT_NAME` is set in `src/config/naming.ts`.
- Names fixed by the cloud provider (for example Azure `GatewaySubnet`, `AzureBastionSubnet`) cannot be changed.
- A rename usually makes the cloud provider replace the resource. Check `cdktn diff` before you deploy a name change.
- The Terraform address (construct ID) of most entries is built from the entry's name. To rename an entry without Terraform treating it as a new resource, set `key` to the previous name (for example `key: "old-name"`). Azure Files shares use `shareKey`, and Container Apps environments use `environmentKey`.

## Check before the build

**When**: Just before you start [Build an environment](operations.md#build-an-environment).

### Basic commands

1. In the container, check that the environment is correct.
   ```bash
   echo "$DEPLOY_ENV"      # dev, stg or prod
   ```
2. In the container (`/app`), run the type check. No output means success.
   ```bash
   npx tsc --noEmit -p .
   ```
3. For each feature you enabled, check the following.

   - [ ] **All**: `.env.<env>` is prepared (values added later: step 8 of [Create the environment file and start the container](#create-the-environment-file-and-start-the-container)). `npm install` and `cdktn get` were run.
   - [ ] **AWS**: the permissions are granted ([Prepare AWS](getting-started/aws.md#grant-permissions)). For `cicd`, the GitHub connection is `AVAILABLE` ([Connect to GitHub](getting-started/aws.md#connect-to-github)).
   - [ ] **Google Cloud**: the APIs are enabled and the cdktn service account has the four roles ([Prepare Google Cloud](getting-started/google.md#prepare-the-project)). For `cicd`, the connection is `COMPLETE` ([Connect to GitHub](getting-started/google.md#connect-to-github)).
   - [ ] **Azure**: the resource group `rg_multicloud` exists and the providers are registered ([Prepare Azure](getting-started/azure.md#prepare-the-subscription)). For `cicd`, steps 1 to 12 ([Connect to GitHub](getting-started/azure.md#connect-to-github)).
   - [ ] **Certificates**: the certificate conditions of each cloud are met ([Certificates and keys](getting-started/certificates.md)).
   - [ ] **Public zones**: the NS records are registered in the parent zone, automatically or by hand ([Delegate the public DNS subdomains](getting-started/dns.md)). The frontend public name is in the parent account's policy list.
   - [ ] **Frontend**: for the Azure Basic SKU, `AllowApplicationGatewayBasicSku` shows `Registered`. The addresses of `FRONTEND_ALERT_EMAILS` (or `ALERT_EMAILS`) are subscribed to the SNS topic `<PROJECT_NAME>-frontend-cert-alerts` in us-east-1 (AWS sends a confirmation email).

### Notes

- When the check is complete, go on to the build. The build commands (plan, deploy) and the steps after them are in [Build an environment](operations.md#build-an-environment).
- For destroy procedures and known issues, see [operations.md](operations.md).
