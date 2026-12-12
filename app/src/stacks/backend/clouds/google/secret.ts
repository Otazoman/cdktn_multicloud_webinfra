import { apiContainerConfig } from "../../../../config/shared/apicontainer";
import { isFeatureEnabled } from "../../../../config/features";
import { googleSecretsConfig } from "../../../../config/backend/google/secret";
import { createGoogleSecrets } from "../../../../constructs/secrets/googlesecret";
import { GoogleBuildContext } from "./context";

/** 4.5. Secret Manager secrets of the databases (feature: dbs) */
export function createGoogleSecretResources(ctx: GoogleBuildContext): void {
  if (isFeatureEnabled("google", "dbs")) {
    const { originVerify } = apiContainerConfig;
    ctx.dbSecrets = createGoogleSecrets(ctx.scope, ctx.googleProvider, {
      ...googleSecretsConfig,
      secrets: [
        ...googleSecretsConfig.secrets,
        // API-23: value set by cdktn (not a dummy), only when ORIGIN_VERIFY_TOKEN is set
        ...(originVerify.token
          ? [
              {
                key: originVerify.secretKey,
                description: "Value of the X-Origin-Verify header (ORIGIN_VERIFY_TOKEN)",
                value: originVerify.token,
              },
            ]
          : []),
      ],
    });
  }
}
