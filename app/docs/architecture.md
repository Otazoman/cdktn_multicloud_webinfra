# Architecture

[日本語](architecture.ja.md)

For the meaning of every setting, see the [configuration reference](configuration/README.md).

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
