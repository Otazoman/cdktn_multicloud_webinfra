import { awsSecretsConfig } from "../../../../config/backend/aws/secret";
import { apiContainerConfig } from "../../../../config/shared/apicontainer";
import { isFeatureEnabled } from "../../../../config/features";
import { createAwsSecrets } from "../../../../constructs/secrets/awssecret";
import { AwsBuildContext } from "./context";

/** 4.5. Secrets Manager secrets of the databases (feature: dbs) */
export function createAwsSecretResources(ctx: AwsBuildContext): void {
  if (isFeatureEnabled("aws", "dbs")) {
    const { originVerify } = apiContainerConfig;
    ctx.dbSecrets = createAwsSecrets(ctx.scope, ctx.awsProvider, {
      ...awsSecretsConfig,
      secrets: [
        ...awsSecretsConfig.secrets,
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
