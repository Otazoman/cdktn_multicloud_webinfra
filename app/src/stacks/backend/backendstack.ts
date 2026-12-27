import { LocalBackend, TerraformStack } from "cdktn";
import { Construct } from "constructs";
import * as path from "path";
import { createCloudResources } from "./clouds/registry";
import { validateApiContainerSettings } from "./clouds/apicontainer";
import { CloudContext } from "./clouds/types";
import { hostZones, useVpn } from "../../config/commonsettings";
import { currentEnv } from "../../config/environment";
import { createProviders } from "../../providers/providers";
import { assertApiWafSettings } from "../../shared/waf";
import { createPrivateZoneResources } from "./privatezone/orchestrator";
import { createVpnResources } from "./vpn/orchestrator";

/**
 * BackendStack
 *
 * Orchestrates resource creation across all registered clouds
 * (src/stacks/backend/clouds/registry.ts).
 *
 * Each cloud's resources (VPC → PublicDNS → Storage → DB → VM → Containers → DNS A-records)
 * are fully self-contained within their own orchestrator. This ensures that Construct
 * references are available for CDKTN to generate proper references in cdk.tf.json,
 * which is the key fix for the Google VPC subnet zombie-deletion issue.
 *
 * Cross-cloud resources (VPN, Private DNS Zones) receive every cloud's output through
 * a single CloudContext.
 *
 * The public DNS zones and their parent zone delegation are in BaseStack
 * (deployed first; this stack depends on it, see app.ts). The zones are looked
 * up here by name.
 */
export class BackendStack extends TerraformStack {
  constructor(scope: Construct, id: string) {
    super(scope, id);

    // ── State per environment (FEAT-04): state/<DEPLOY_ENV>/backend.tfstate
    // (local, not in Git)
    new LocalBackend(this, {
      path: path.join(process.cwd(), "state", currentEnv(), "backend.tfstate"),
    });

    // ── Providers (declared only in src/providers/providers.ts) ────────────────
    const providers = createProviders(this);

    // ── API container settings (SESSION_SECRET, ALLOWED_ORIGIN, ORIGIN_VERIFY_TOKEN): checked
    // before any resource is created (src/stacks/backend/clouds/apicontainer.ts)
    validateApiContainerSettings();
    // ── API WAF settings (FEAT-11, src/config/shared/waf.ts): checked the same way
    assertApiWafSettings();

    // ── Per-cloud orchestrators ─────────────────────────────────────────────
    // Each orchestrator creates resources in the following order internally:
    //   VPC → Public DNS Zone → Storage → DB → VM → Containers → DNS A-records
    //
    // Per-cloud switches (`clouds` in commonsettings.ts) are evaluated inside
    // each orchestrator via src/config/features.ts. They do not depend on VPN
    // connections.
    const outputs = createCloudResources(this, providers);

    const ctx: CloudContext = { scope: this, providers, outputs };

    // ── Cross-cloud: VPN ────────────────────────────────────────────────────
    const vpn = useVpn ? createVpnResources(ctx) : undefined;

    // ── Cross-cloud: Private DNS Zones ──────────────────────────────────────
    // Needs VPC + DB/Storage outputs (from ctx) and the VPN resources for the
    // Azure Private DNS Resolver dependency on the GatewaySubnet.
    if (hostZones) {
      createPrivateZoneResources(ctx, vpn);
    }
  }
}
