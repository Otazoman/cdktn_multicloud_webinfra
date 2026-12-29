# Architecture

[日本語](architecture.ja.md)

For the meaning of every setting, see the [configuration reference](configuration/README.md).

## Diagram

![Diagram of the three clouds. Route 53 sends each user to one cloud, and all writes go over the VPN to the primary database](images/architecture.png)

- The diagram shows all three clouds and the VPN enabled. The primary is on AWS as an example.
- Green lines are writes. Dashed lines are replication between the databases.
- Reads stay within the same cloud and do not use the VPN.

## Layers

```text
app.ts
 └ src/stacks/base/basestack.ts                   public DNS zones (deployed first)
 │   ├ src/stacks/base/publiczones/orchestrator.ts        public zones of the clouds
 │   │   └ src/stacks/base/publiczones/<cloud>.ts    create the zones (features.dns)
 │   └ src/shared/publicdnsdelegation.ts      NS records of the public zones in the parent zone
 └ src/stacks/backend/backendstack.ts             everything else; knows no cloud names
 │   ├ src/providers/providers.ts              the only place providers are created
 │   ├ src/stacks/backend/clouds/registry.ts                  runs every registered cloud module
 │   │   └ src/stacks/backend/clouds/<cloud>/index.ts         foundations (network, ...) + feature modules
 │   │       └ src/stacks/backend/clouds/<cloud>/<feature>.ts dns (lookup) / storage / database / compute / container / cicd
 │   ├ src/stacks/backend/vpn/orchestrator.ts           cross-cloud VPN      (+ src/stacks/backend/vpn/<pair>.ts)
 │   └ src/stacks/backend/privatezone/orchestrator.ts   cross-cloud private DNS (+ src/stacks/backend/privatezone/<cloud>.ts)
 └ src/stacks/frontend/frontendstack.ts               static sites and public names; depends on base only
     ├ src/stacks/frontend/<cloud>/staticsites.ts    static sites per cloud
     ├ src/stacks/frontend/publicname.ts             public names (weighted records)
     └ src/stacks/frontend/monitoring.ts             certificate expiry monitoring

src/shared/   used by more than one stack: hostnames.ts, publiczonenames.ts, types.ts (PublicZones)
         ↓ call
    src/constructs/<category>/<cloud><service>.ts   resource definitions
         ↑ read
    src/config/   settings (data only): top level (global), base/, shared/, backend/, frontend/
    src/utils/    shared helpers (naming, dependencies)
```

Import rules: `src/stacks/base/` and `src/stacks/frontend/` import only `src/stacks/base/`, `src/shared/`,
`src/constructs/`, `src/config/`, `src/utils/` and `src/providers/`; neither imports `src/stacks/backend/`.
`src/stacks/backend/` does not import `src/stacks/base/` or `src/stacks/frontend/`. `src/config/shared/` and
`src/config/frontend/` do not import `src/config/backend/`. A config file imports only `src/config/`, `src/utils/env.ts`, and types from `src/constructs/` (type-only imports) (see [AGENTS.md](../AGENTS.md), section 6.1).

## Flow

### Stacks

| Stack | Creates | Order (`app.ts`) |
|---|---|---|
| `base` | Public DNS zones of the clouds (`features.dns`), and their NS records in the parent zone when `state/<env>/parent-dns.json` exists | Deployed first, destroyed last |
| `backend` | Everything else: the clouds' networks, VMs, databases, containers, DNS records, VPN and private DNS | Depends on `base`; destroyed before `base` |
| `frontend` | Static sites of each cloud, the public name (Route 53 zone and weighted records) and certificate expiry monitoring | Depends on `base` only; destroyed before `base` |

The commands in [operations.md](operations.md) name all three stacks, e.g. `cdktn deploy base backend frontend`.
`CDKTN_STACKS=base,frontend cdktn deploy base frontend` runs the frontend alone.

### Backend stack

1. `createProviders()` declares the AWS, Google Cloud and Azure providers.
   Auxiliary providers (null) are created on demand through `providers.null(alias)`.
2. `createCloudResources()` runs each entry of `src/stacks/backend/clouds/registry.ts` and
   collects the outputs into `CloudOutputs` (keyed by cloud id).
3. Each cloud module creates its foundations in `index.ts` (VPC / VNet; on
   AWS also CloudWatch Log Groups and IAM, on Azure also Azure Monitor), then
   calls one function per feature. Alerting (`monitoring.ts`) runs last so
   that alarms can target the resources created before it. Values shared
   between feature modules are passed in `<Cloud>BuildContext` (`context.ts`).
4. The stack builds a `CloudContext` (`scope`, `providers`, `outputs`) and
   passes it to the cross-cloud modules:
   - VPN, when `useVpn` is enabled — see [networking/vpn.md](networking/vpn.md)
   - private DNS, when `hostZones` is enabled
   - delegation of the public zones from the parent zone (Route 53 of another
     AWS account), when `state/<env>/parent-dns.json` exists

### Frontend stack

1. Enabled sites: a site with `build: true` is created only when its cloud is enabled and
   `features.frontend` is on. Otherwise it is skipped with a warning (`src/stacks/frontend/enabledsites.ts`).
2. Static sites per cloud (`src/stacks/frontend/<cloud>/staticsites.ts`): AWS (CloudFront and S3),
   Google (Cloud Storage and global load balancer) and Azure (Blob static website and Application Gateway).
   The public name zone is created before the sites, because the certificates validate in it.
3. Public name (`src/stacks/frontend/publicname.ts`): the weighted records of the public name point to the
   endpoints of the sites. They are created after the sites.
4. Monitoring (`src/stacks/frontend/monitoring.ts`): certificate expiry and renewal alerts.

## Switches

| Setting (`src/config/commonsettings.ts`) | Read through | Meaning |
|---|---|---|
| `clouds.<cloud>.enabled` | `isCloudEnabled()` (`src/config/features.ts`) | Create the cloud at all |
| `clouds.<cloud>.features.<feature>` | `isFeatureEnabled()` | Create a feature. Independent of VPN |
| `clouds.<cloud>.features.frontend` | `isFeatureEnabled()` (`src/stacks/frontend/enabledsites.ts`) | The cloud's frontend static sites. A site is built only with `build: true` in its config, the cloud enabled, and this on |
| `clouds.<cloud>.features.dns` | `isFeatureEnabled()` | The cloud's public DNS zone in the base stack (`src/stacks/base/publiczones/<cloud>.ts`). The certificates need this zone: AWS static sites with a certificate fail at synthesis without it (`src/stacks/frontend/aws/staticsites.ts`), and so do Azure sites with Let's Encrypt (`src/stacks/frontend/azure/staticsites.ts`) |
| `awsToGoogle`, `awsToAzure`, `googleToAzure` | `isConnected()`, `isCloudConnected()`, `vpnConnections()` (`src/config/connections.ts`) | Direct VPN connection per pair |
| `vpnMode` | `vpnMode === "singleTunnel"` | Single-tunnel VPN (`singleTunnel`) / HA VPN with BGP (`haBgp`); set per environment with `byEnv` |

Code must use the functions, not the flags, so that adding a cloud or
replacing the pair flags with a connection list only touches `src/config/`.

## Environments

One repository and one branch deploy `dev`, `stg` and `prod` to separate cloud accounts. The environment is chosen by `DEPLOY_ENV` (one container per environment).

| Concern | How |
|---|---|
| Selecting values | `byEnv({...})` in the config file (`src/config/environment.ts`); only values that differ between environments are written per environment |
| Unique names | `envScopedName()` appends the environment name outside `dev` (Key Vault, ACR, Azure DB servers, storage accounts) |
| Credentials and secrets | `.env.<env>` in the repository root, loaded by `compose.yaml` into the container of that environment |
| Accounts | `accounts` in `src/config/commonsettings.ts` and `PROJECT_NAME` in `src/config/shared/google/common.ts`; the providers refuse to run against another account |
| State | `state/<env>/base.tfstate` (`BaseStack`), `backend.tfstate` (`BackendStack`) and `frontend.tfstate` (`FrontendStack`), `LocalBackend` in each stack |
| VPN method | `vpnMode`, per environment |

See [configuration/common.md](configuration/common.md).

## Design rules

| Rule | Detail |
|---|---|
| One place for each concern | Providers in `src/providers/providers.ts`; connection logic in `src/config/connections.ts`; VPN inside addresses in `src/config/backend/vpn/addressplan.ts`; regions in `src/config/shared/<cloud>/common.ts` |
| Names come from config | Every resource and sub-resource name is set in the config file of its feature. Omitted names fall back to `<PROJECT_NAME>-<cloud>-<type>[-<key>]` (`src/utils/naming.ts`) |
| Stable construct IDs | Construct IDs (Terraform addresses) are built from `key ?? name` with `idPart()` (`src/utils/naming.ts`) and never from list positions, so adding, removing or reordering config entries does not change other resources. Set `key` to the old name to rename a resource without replacing it |
| Explicit dependencies | Use `addTerraformDependency()` (`src/utils/terraformdependency.ts`). `node.addDependency()` is **not** rendered into `depends_on` by cdktn |
| Pair logic stays explicit | Pairwise processing (VPN) is one module per pair; the code only shares the wiring |
| Constructs do not decide | Enable/disable decisions belong to the stack modules (`src/stacks/backend/`, `src/stacks/base/`, `src/stacks/frontend/`) |

## Design decisions

| Item | Decision | Reason |
|---|---|---|
| Write path | Writes go to the primary database. Each API connects to the primary over the VPN. A write is confirmed once at least one other node has it, so no acknowledgement from all nodes is needed. The primary can be switched within minutes. | Managed databases cannot set synchronous replication across clouds, so the app handles confirmation and switchover. |
| Replication | PostgreSQL logical replication between the clouds, over the VPN on port 5432, with TLS (`require`). | Keeps the data inside the VPN. The server certificate is not verified yet. |
| API topology | `apiContainerConfig.topology`: `cluster` (default) or `independent`. | An independent API changed to a cluster later keeps its data on one cloud only. |
| Queues | Not used for transactional data. Only for follow-up work such as notifications. | A write must be confirmed by the database itself. |
| Secrets | `app_api` and `app_repl` have the same password on every node. cdktn creates the containers and dummy values; a script sets the real values. | Replication and switchover need the same role password on every node. |
| Branches and environments | `dev` → dev, `staging` → stg, `prod` → prod. `main` records the code that went to prod. Promotion is always a pull request. | Shows which code is in each environment. |
| Frontend hosting | Each cloud serves its own copy: CloudFront + S3 (AWS), global load balancer + Cloud Storage (Google), Application Gateway + Blob (Azure). Two or three clouds are active at the same time. | A cloud that fails is removed from the public name, and the others keep serving. |
| Frontend CI/CD | Each cloud's own service: CodeBuild, Cloud Build, Azure DevOps. No GitHub Actions. | No VPC is needed, and no GitHub environments or secrets have to be managed. |
| Frontend and backend | The frontend stack depends only on `base`. It finds the public zones by name. | The frontend can be deployed alone, and no values pass between the stacks. |
| Public name | Route 53 weighted records with health checks. When a site has an API route, the check uses `/api/readyz`. | A cloud whose API is down is also removed from the weights. |
| Azure certificates | Let's Encrypt. For DNS validation, a `_acme-challenge` CNAME in Route 53 points to Azure DNS, and the renewal job writes only to Azure DNS. | The Azure job needs no permission on Route 53. |
| Shared entries | Each site sets `entry` to `dedicated` or `shared` (Google and Azure). Backend load balancers are never shared. | An Application Gateway holds all its listeners and rules in one resource. Sharing it with the backend would mix the changes of two stacks. |
| Blob anonymous read | Left open. | The content is the same as the public site. Closing it would need a firewall change on each delivery from Microsoft-hosted agents. |
| API origin check | A request without `X-Origin-Verify` gets 403 at the load balancer (ALB, Google URL map, Azure WAF_v2) and in the app. Only `/`, `/healthz` and `/readyz` (and their `/api` forms) are exempt. | The load balancer rejects direct access. The app keeps its own check as a second layer. |
| Limit of the origin check | The entry adds `X-Origin-Verify`, and the value is a secret (`ORIGIN_VERIFY_TOKEN`). The header does not replace login. | Anyone can still call the public `/api/*` through the entry, so writes are protected by the user login. |
| Frontend security headers | The entries add security headers, a CSP without `'unsafe-inline'`, and HSTS only for sites with a certificate. | Inline scripts and styles are blocked, so the frontend must not use them. |
| WAF | Off by default for the API and the frontend (`src/config/shared/waf.ts`). Dev runs the Azure API gateway as WAF_v2 for the origin check. | A WAF costs money per rule and per request. It is switched per cloud. |
| Rate limits and client IP | Limits count per client IP over 300 seconds: API login 30, API all 1000, frontend 3000. Each entry sets the client-IP header itself (`X-Client-Ip` on AWS and Google, `X-Forwarded-For` on Azure). | A client can forge the `X-Forwarded-For` it sends, so the entry must overwrite it. |
| WAF change order | Turn on: frontend first, then backend. Turn off: backend first, then frontend. | The entry must send the client IP before the API counts it. |
| Replication monitoring | A check job runs every 5 minutes on all three clouds and raises `replication-check-failed` when it finds a problem: an inactive slot, a disabled or stopped subscription, or no message for 10 minutes. | The standard metrics of the three clouds cannot show a stopped or disabled subscription. |

## Testing

| Test | What it checks |
|---|---|
| `__tests__/regression/synthmatrix.test.ts` | Synthesizes every `vpnMode` × VPN connection pattern for two feature sets (current config, everything enabled) and checks: no dependency cycles, valid `depends_on`, VPN pairs match the flags, Azure BGP addresses exist on the gateway |
| `__tests__/backend/addressplan.test.ts` | VPN inside addresses: /30 host addresses, no overlap, Azure APIPA range |
| `__tests__/shared/constructids.test.ts` | Reversing the config lists keeps every Terraform address; renaming with `key` set to the old name keeps the address |
| `__tests__/base/publiczones.test.ts` | The public zones and parent zone NS records are in the base stack; the backend stack looks the zones up by name and depends on base |
| `__tests__/base/parentdns.test.ts` | The NS records of each cloud's public zone are written into the parent zone through an aliased AWS provider |
| `__tests__/frontend/frontendaws.test.ts` | AWS static sites: the S3 and CloudFront resources and the certificate |
| `__tests__/frontend/frontendgoogle.test.ts` | Google static sites: the Cloud Storage bucket, the global load balancer and the certificate |
| `__tests__/frontend/frontendazure.test.ts` | Azure static sites: the Blob static website, the Application Gateway and the certificates |
| `__tests__/frontend/frontendpublicname.test.ts` | Public name: config checks, public zone, weighted records and health checks, certificate validation records, expiry monitoring |
| `__tests__/frontend/frontendswitch.test.ts` | A built site is created only when its cloud is enabled and `features.frontend` is on; otherwise it is skipped with a warning |
| `__tests__/frontend/frontendexamples.test.ts` | The committed frontend examples with the committed settings: only the enabled clouds create their part |
| `scripts/dev/synthmatrixcli.ts` | Before/after comparison of the synthesized output for refactoring |
