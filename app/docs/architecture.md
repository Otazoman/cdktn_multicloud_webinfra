# Architecture

[日本語](architecture.ja.md)

For the meaning of every setting, see the [configuration reference](configuration/README.md).

## Layers

```text
app.ts
 └ stacks/BaseStack.ts                   public DNS zones (deployed first)
 │   ├ base/publicZoneResources.ts        public zones of the clouds
 │   │   └ base/publicZones/<cloud>.ts    create the zones (features.dns)
 │   └ shared/publicDnsDelegation.ts      NS records of the public zones in the parent zone
 └ stacks/MultiCloudBackendStack.ts      everything else; knows no cloud names
 │   ├ providers/providers.ts              the only place providers are created
 │   ├ backend/clouds/registry.ts                  runs every registered cloud module
 │   │   └ backend/clouds/<cloud>/index.ts         foundations (network, ...) + feature modules
 │   │       └ backend/clouds/<cloud>/<feature>.ts dns (lookup) / storage / database / compute / container / cicd
 │   ├ backend/vpnResources.ts           cross-cloud VPN      (+ backend/vpn/<pair>.ts)
 │   └ backend/privateZoneResources.ts   cross-cloud private DNS (+ backend/privatezone/<cloud>.ts)
 └ stacks/FrontendStack.ts               static sites and public names; depends on base only
     ├ frontend/<cloud>/staticsites.ts    static sites per cloud
     ├ frontend/publicName.ts             public names (weighted records)
     └ frontend/monitoring.ts             certificate expiry monitoring

shared/   used by more than one stack: hostnames.ts, publicZoneNames.ts, types.ts (PublicZones)
         ↓ call
    constructs/<category>/<cloud><service>.ts   resource definitions
         ↑ read
    config/   settings (data only): top level (global), base/, shared/, backend/, frontend/
    utils/    shared helpers (naming, dependencies)
```

Import rules: `base/` and `frontend/` import only `base/`, `shared/`,
`constructs/`, `config/`, `utils/` and `providers/`; neither imports `backend/`.
`backend/` does not import `base/` or `frontend/`. `config/shared/` and
`config/frontend/` do not import `config/backend/` (see [AGENTS.md](../AGENTS.md), section 6.1).

## Flow

1. `createProviders()` declares the AWS, Google Cloud and Azure providers.
   Auxiliary providers (null) are created on demand through `providers.null(alias)`.
2. `createCloudResources()` runs each entry of `backend/clouds/registry.ts` and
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

## Switches

| Setting (`config/commonsettings.ts`) | Read through | Meaning |
|---|---|---|
| `clouds.<cloud>.enabled` | `isCloudEnabled()` (`config/features.ts`) | Create the cloud at all |
| `clouds.<cloud>.features.<feature>` | `isFeatureEnabled()` | Create a feature. Independent of VPN |
| `awsToGoogle`, `awsToAzure`, `googleToAzure` | `isConnected()`, `isCloudConnected()`, `vpnConnections()` (`config/connections.ts`) | Direct VPN connection per pair |
| `vpnMode` | `vpnMode === "singleTunnel"` | Single-tunnel VPN (`singleTunnel`) / HA VPN with BGP (`haBgp`); set per environment with `byEnv` |

Code must use the functions, not the flags, so that adding a cloud or
replacing the pair flags with a connection list only touches `config/`.

## Environments

One repository and one branch deploy `dev`, `stg` and `prod` to separate cloud accounts. The environment is chosen by `DEPLOY_ENV` (one container per environment).

| Concern | How |
|---|---|
| Selecting values | `byEnv({...})` in the config file (`config/environment.ts`); only values that differ between environments are written per environment |
| Unique names | `envScopedName()` appends the environment name outside `dev` (Key Vault, ACR, Azure DB servers, storage accounts) |
| Credentials and secrets | `.env.<env>` in the repository root, loaded by `compose.yaml` into the container of that environment |
| Accounts | `accounts` in `config/commonsettings.ts` and `PROJECT_NAME` in `config/shared/google/common.ts`; the providers refuse to run against another account |
| State | `state/<env>/base.tfstate` (`BaseStack`), `backend.tfstate` (`MultiCloudBackendStack`) and `frontend.tfstate` (`FrontendStack`), `LocalBackend` in each stack |
| VPN method | `vpnMode`, per environment |

See [configuration/common.md](configuration/common.md).

## Design rules

| Rule | Detail |
|---|---|
| One place for each concern | Providers in `providers/providers.ts`; connection logic in `config/connections.ts`; VPN inside addresses in `config/backend/vpn/addressPlan.ts`; regions in `config/shared/<cloud>/common.ts` |
| Names come from config | Every resource and sub-resource name is set in the config file of its feature. Omitted names fall back to `<PROJECT_NAME>-<cloud>-<type>[-<key>]` (`utils/naming.ts`) |
| Stable construct IDs | Construct IDs (Terraform addresses) are built from `key ?? name` with `idPart()` (`utils/naming.ts`) and never from list positions, so adding, removing or reordering config entries does not change other resources. Set `key` to the old name to rename a resource without replacing it |
| Explicit dependencies | Use `addTerraformDependency()` (`utils/terraformDependency.ts`). `node.addDependency()` is **not** rendered into `depends_on` by cdktn |
| Pair logic stays explicit | Pairwise processing (VPN) is one module per pair; the code only shares the wiring |
| Constructs do not decide | Enable/disable decisions belong to the stack modules (`backend/`, `base/`, `frontend/`) |

## Testing

| Test | What it checks |
|---|---|
| `__tests__/synth-matrix.test.ts` | Synthesizes every `vpnMode` × VPN connection pattern for two feature sets (current config, everything enabled) and checks: no dependency cycles, valid `depends_on`, VPN pairs match the flags, Azure BGP addresses exist on the gateway |
| `__tests__/addressPlan.test.ts` | VPN inside addresses: /30 host addresses, no overlap, Azure APIPA range |
| `__tests__/construct-ids.test.ts` | Reversing the config lists keeps every Terraform address; renaming with `key` set to the old name keeps the address |
| `scripts/dev/synth-matrix.ts` | Before/after comparison of the synthesized output for refactoring |
