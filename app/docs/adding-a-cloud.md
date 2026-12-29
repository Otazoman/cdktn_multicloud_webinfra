# Adding a cloud

[日本語](adding-a-cloud.ja.md)

This guide uses a hypothetical cloud `oci`. Existing cloud modules and constructs
of other clouds do not need to change. Sections 1 to 6 cover the backend stack. Adding
the cloud to the base stack (public zone) and the frontend stack (static site) is optional:
see sections 7 and 8.

## 1. Settings

1. `src/config/commonsettings.ts`
   - Add `"oci"` to `CloudId`.
   - Add an `oci` entry to `clouds` (`enabled`, `features`).
   - For each pair with an existing cloud, add a pair flag (e.g. `ociToAzure`).
2. `src/config/connections.ts`: add the pair flags to `connectionFlags`.
3. `src/config/shared/oci/common.ts` (region and names, used by more than one stack) and
   `src/config/backend/oci/`: per-cloud settings of the backend stack, including the resource names (see "Resource names" in [getting-started.md](getting-started.md#resource-names)).

## 2. Provider

`src/providers/providers.ts`: declare the provider and add it to `Providers`.

## 3. Constructs

`src/constructs/<category>/oci<service>.ts`, following `AGENTS.md` §9.1:
functions `createOci<Thing>(scope, provider, params)`, names from parameters
with `resourceName()` as fallback, `addTerraformDependency()` for ordering.

## 4. Cloud module

1. `src/stacks/backend/clouds/oci/types.ts`: the module output (`OciResourcesOutput`) and other types.
2. `src/stacks/backend/clouds/oci/context.ts`: values shared between feature modules.
3. `src/stacks/backend/clouds/oci/index.ts`: foundations (network) and one call per feature,
   guarded by `isCloudEnabled("oci")` / `isFeatureEnabled("oci", ...)`.
4. `src/stacks/backend/clouds/oci/<feature>.ts`: one file per feature.
5. Register it:
   - `src/stacks/backend/clouds/types.ts`: add `oci: OciResourcesOutput` to `CloudOutputs`.
   - `src/stacks/backend/clouds/registry.ts`: add `oci: createOciResources`.

## 5. VPN (if the cloud connects to others)

1. `src/stacks/backend/vpn/orchestrator.ts`: add the OCI gateway to `hubGatewaySteps`
   (guarded by `isCloudConnected("oci")`).
2. `src/stacks/backend/vpn/<pair>.ts`: one module per pair (e.g. `ociAzureVpn.ts`) with
   the signature `(ctx, resources, isSingleTunnel)`; register it in
   `pairwiseConnectionSteps`.
3. `src/config/backend/vpn/addressplan.ts`: the pair's BGP inside addresses.
   If the pair connects to Azure, add an entry to `AZURE_APIPA_SOURCES`
   (`src/stacks/backend/vpn/helpers.ts`).
4. `src/stacks/backend/vpn/types.ts`: add the gateway to `VpnResources.gateways` and,
   if needed, a resource kind to `VpnConnectionResources`.

See [networking/vpn.md](networking/vpn.md).

## 6. Private DNS (if needed)

Add `src/stacks/backend/privatezone/oci.ts` for the OCI side and call it from
`src/stacks/backend/privatezone/orchestrator.ts`.

## 7. Base: public zone (optional)

Needed when the cloud has a public DNS zone (`clouds.oci.features.dns`), created by the base stack.

1. `src/config/publiczones.ts`: add an entry to `publicZoneConfigs` (`build`, `cloud: "oci"`, `domain`).
   The domain comes from `src/config/shared/oci/common.ts`.
2. `src/stacks/base/publiczones/oci.ts`: create the zone, guarded by `isFeatureEnabled("oci", "dns")`
   (as in `aws.ts`). Call it from `src/stacks/base/publiczones/orchestrator.ts`.
3. `src/shared/types.ts`: add `oci` to `PublicZones`.
4. `src/shared/publiczonenames.ts`: add a name function if the zone needs one (as `googlePublicZoneName()` does).

The backend stack looks the zone up by name (`src/stacks/backend/clouds/oci/dns.ts`), so it needs no other change.

## 8. Frontend: static site (optional)

Needed when the cloud serves frontend sites (`clouds.oci.features.frontend`), in the frontend stack.

1. `src/config/frontend/oci/staticsites.ts`: the site settings (follow `src/config/frontend/aws/staticsites.ts`).
2. `src/stacks/frontend/oci/staticsites.ts`: create the sites, guarded by `isFeatureEnabled("oci", "frontend")`
   through `enabledBuiltSites()` (`src/stacks/frontend/enabledsites.ts`). Call it from
   `src/stacks/frontend/frontendstack.ts`.
3. `src/stacks/frontend/publicname.ts`: add `"oci"` to `CLOUDS` and to the endpoints of
   `frontendCloudEndpoints()`, and pass the endpoints from `frontendstack.ts`.
4. `src/config/frontend/sites.ts`: add an `oci` entry to `clouds` of each site that serves a public name.

## 9. Tests and checks

1. `scripts/dev/synthmatrix.ts`: add `oci` to `FEATURE_SETS.allOn.clouds` and
   the new pair flags to the matrix.
2. `__tests__/regression/synthmatrix.test.ts`: add VPN assertions for the new pairs.
3. `npx tsc --noEmit -p .`, `npx jest __tests__/regression/synthmatrix.test.ts __tests__/backend/addressplan.test.ts`,
   then `cdktn diff base`, `cdktn diff backend` and `cdktn diff frontend` (one stack per command).
4. If sections 7 and 8 are changed: `npx jest __tests__/base __tests__/frontend`. The frontend tests are
   in `__tests__/frontend/` (`frontendaws`, `frontendgoogle`, `frontendazure`, `frontendpublicname`,
   `frontendswitch`, `frontendexamples`); add a test for the new cloud next to them.
