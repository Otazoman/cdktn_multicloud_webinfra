import { LocalBackend, TerraformStack } from "cdktn";
import { Construct } from "constructs";
import * as path from "path";
import { currentEnv } from "../config/environment";
import { createAwsStaticSites } from "../frontends/aws/staticsites";
import { createAzureStaticSites } from "../frontends/azure/staticsites";
import { createGoogleStaticSites } from "../frontends/google/staticsites";
import { createProviders } from "../providers/providers";

/**
 * FrontendStack
 *
 * Frontend sites (config/frontend/): the static sites of each cloud. Deployed
 * after BaseStack (the public zones are looked up by name); it does not
 * depend on MultiCloudBackendStack (app.ts).
 */
export class FrontendStack extends TerraformStack {
  constructor(scope: Construct, id: string) {
    super(scope, id);

    // ── State per environment: state/<DEPLOY_ENV>/frontend.tfstate
    // (local, not in Git)
    new LocalBackend(this, {
      path: path.join(process.cwd(), "state", currentEnv(), "frontend.tfstate"),
    });

    // ── Providers (declared only in providers/providers.ts) ────────────────
    const providers = createProviders(this);

    // ── Static sites per cloud ──────────────────────────────────────────────
    createAwsStaticSites(this, providers);
    createGoogleStaticSites(this, providers);
    createAzureStaticSites(this, providers);
  }
}
