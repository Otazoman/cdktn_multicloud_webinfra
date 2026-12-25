import { awsSecretsConfig } from "../../../../config/backend/aws/secret";
import { isFeatureEnabled } from "../../../../config/features";
import { createAwsSecrets } from "../../../../constructs/secrets/awssecret";
import { apiSecretValues } from "../apicontainer";
import { AwsBuildContext } from "./context";

/** 4.5. Secrets Manager secrets of the databases (feature: dbs) */
export function createAwsSecretResources(ctx: AwsBuildContext): void {
  if (isFeatureEnabled("aws", "dbs")) {
    ctx.dbSecrets = createAwsSecrets(ctx.scope, ctx.awsProvider, {
      ...awsSecretsConfig,
      secrets: [
        ...awsSecretsConfig.secrets,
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
