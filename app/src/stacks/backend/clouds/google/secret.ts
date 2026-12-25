import { isFeatureEnabled } from "../../../../config/features";
import { googleSecretsConfig } from "../../../../config/backend/google/secret";
import { createGoogleSecrets } from "../../../../constructs/secrets/googlesecret";
import { apiSecretValues } from "../apicontainer";
import { GoogleBuildContext } from "./context";

/** 4.5. Secret Manager secrets of the databases (feature: dbs) */
export function createGoogleSecretResources(ctx: GoogleBuildContext): void {
  if (isFeatureEnabled("google", "dbs")) {
    ctx.dbSecrets = createGoogleSecrets(ctx.scope, ctx.googleProvider, {
      ...googleSecretsConfig,
      secrets: [
        ...googleSecretsConfig.secrets,
        // API-23 / FEAT-09 §11: values set by cdktn, only when set in the environment
        ...apiSecretValues().map((s) => ({
          key: s.key,
          description: s.description,
          value: s.value,
        })),
      ],
    });
  }
}
