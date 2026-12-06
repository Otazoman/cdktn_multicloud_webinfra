import { LocalBackend, TerraformStack } from "cdktn";
import { Construct } from "constructs";
import * as path from "path";
import { currentEnv } from "../../config/environment";
import { createProviders } from "../../providers/providers";
import { createPublicDnsDelegation } from "../../shared/publicDnsDelegation";
import { createPublicZoneResources } from "./publicZoneResources";

/**
 * BaseStack
 *
 * Public DNS zones (features.dns, src/config/publiczones.ts) and their NS
 * delegation from the parent zone (src/config/base/parentdns.ts). Deployed before
 * MultiCloudBackendStack, which looks the zones up by name.
 */
export class BaseStack extends TerraformStack {
  constructor(scope: Construct, id: string) {
    super(scope, id);

    // ── State per environment: state/<DEPLOY_ENV>/base.tfstate (local, not in Git)
    new LocalBackend(this, {
      path: path.join(process.cwd(), "state", currentEnv(), "base.tfstate"),
    });

    // ── Providers (declared only in src/providers/providers.ts) ────────────────
    const providers = createProviders(this);

    // ── Public DNS zones of every cloud ─────────────────────────────────────
    const publicZones = createPublicZoneResources(this, providers);

    // ── NS records of the public zones in the parent zone ───────────────────
    // Only with state/<env>/parent-dns.json (src/config/base/parentdns.ts).
    createPublicDnsDelegation(this, providers, publicZones);
  }
}
