import { isFeatureEnabled } from "../../../../config/features";
import { googleSecretsConfig } from "../../../../config/backend/google/secret";
import { createGoogleSecrets } from "../../../../constructs/secrets/googlesecret";
import { GoogleBuildContext } from "./context";

/** 4.5. Secret Manager secrets of the databases (feature: dbs) */
export function createGoogleSecretResources(ctx: GoogleBuildContext): void {
  if (isFeatureEnabled("google", "dbs")) {
    ctx.dbSecrets = createGoogleSecrets(ctx.scope, ctx.googleProvider, googleSecretsConfig);
  }
}
