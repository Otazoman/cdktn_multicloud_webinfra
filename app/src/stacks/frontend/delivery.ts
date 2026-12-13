/**
 * Delivery of a frontend site from GitHub Actions (FE-01 PR6b,
 * src/config/frontend/delivery.ts; app/docs/ai/feat05_frontend_design.md §16.4).
 * Called from src/stacks/frontend/frontendstack.ts after the static sites:
 * for every cloud that builds the site, an identity that the repository's
 * GitHub environment can use over OpenID Connect, and then the GitHub
 * environment with the Variables the workflow reads. A cloud whose part of
 * the site is not built gets nothing, and its Variables are not set (the
 * workflow skips that cloud).
 */
import { DataAzurermClientConfig } from "@cdktn/provider-azurerm/lib/data-azurerm-client-config";
import { Construct } from "constructs";

import { frontendDeliveryConfig } from "../../config/frontend/delivery";
import { frontendSiteConfigs } from "../../config/frontend/sites";
import { frontendAzureNetworkConfig } from "../../config/frontend/azure/network";
import { REGION as AWS_REGION } from "../../config/shared/aws/common";
import { PROJECT_NAME as GOOGLE_PROJECT } from "../../config/shared/google/common";
import { createAwsGithubDeployRole } from "../../constructs/frontend/awsgithubdeploy";
import { createAzureGithubDeployIdentity } from "../../constructs/frontend/azuregithubdeploy";
import {
  FrontendDeliveryTargets,
  githubEnvironmentSubject,
} from "../../constructs/frontend/deliverytypes";
import { createGithubDeployEnvironment } from "../../constructs/frontend/githubenvironment";
import { createGoogleGithubDeployIdentity } from "../../constructs/frontend/googlegithubdeploy";
import { Providers } from "../../providers/providers";
import { NAME_RULES, idPart, resourceName } from "../../utils/naming";

const CONFIG_FILE = "src/config/frontend/delivery.ts";
/** Workload identity pool and provider IDs: 4-32 lowercase letters, digits, hyphens; not gcp- */
const GOOGLE_WIF_ID = /^(?!gcp-)[a-z0-9-]{4,32}$/;

/** An empty set of delivery targets, filled by the static site orchestrators */
export const emptyDeliveryTargets = (): FrontendDeliveryTargets => ({ aws: {}, google: {}, azure: {} });

/**
 * Creates the delivery of src/config/frontend/delivery.ts when it is enabled.
 * `targets` are the built static sites of each cloud (by static site name).
 */
export function createFrontendDelivery(
  scope: Construct,
  providers: Providers,
  targets: FrontendDeliveryTargets,
): void {
  const cfg = frontendDeliveryConfig;
  if (!cfg.enabled) return;
  const label = `Frontend delivery "${cfg.name}" (${CONFIG_FILE})`;
  const site = frontendSiteConfigs.find((s) => s.build && s.name === cfg.site);
  if (!site) {
    throw new Error(`${label}: site "${cfg.site}" is not a built site of src/config/frontend/sites.ts.`);
  }
  for (const [field, value] of Object.entries({
    workloadIdentityPoolId: cfg.google.workloadIdentityPoolId,
    workloadIdentityProviderId: cfg.google.workloadIdentityProviderId,
  })) {
    if (!GOOGLE_WIF_ID.test(value)) {
      throw new Error(
        `${label}: google.${field} "${value}" must be 4-32 lowercase letters, digits or hyphens, not starting with "gcp-".`,
      );
    }
  }

  const { owner, repository, environment, branch } = cfg.github;
  const subject = githubEnvironmentSubject(owner, repository, environment);
  const id = idPart(cfg.name);
  const variables: Record<string, string> = {};

  // AWS: role for the site's bucket and distribution
  const awsTarget = site.clouds.aws && targets.aws[site.clouds.aws.staticSite];
  if (awsTarget) {
    const aws = createAwsGithubDeployRole(scope, providers.aws, {
      id,
      oidcProvider: cfg.aws.oidcProvider,
      roleName: resourceName(cfg.names?.awsRole, "aws", "frontend-deploy-role", cfg.name),
      subject,
      target: awsTarget,
    });
    Object.assign(variables, {
      AWS_ROLE_ARN: aws.role.arn,
      AWS_REGION,
      AWS_S3_BUCKET: awsTarget.bucketName,
      AWS_CLOUDFRONT_DISTRIBUTION_ID: awsTarget.distributionId,
    });
  }

  // Google Cloud: workload identity pool and a service account for the site's bucket
  const googleTarget = site.clouds.google && targets.google[site.clouds.google.staticSite];
  if (googleTarget) {
    const google = createGoogleGithubDeployIdentity(scope, providers.google, {
      id,
      project: GOOGLE_PROJECT,
      poolId: cfg.google.workloadIdentityPoolId,
      providerId: cfg.google.workloadIdentityProviderId,
      serviceAccountId: resourceName(
        cfg.names?.googleServiceAccount,
        "google",
        "fe-deploy",
        cfg.name,
        NAME_RULES.googleServiceAccount,
      ),
      owner,
      repository,
      environment,
      target: googleTarget,
    });
    Object.assign(variables, {
      GCP_PROJECT: GOOGLE_PROJECT,
      GCP_WORKLOAD_IDENTITY_PROVIDER: google.workloadIdentityProviderName,
      GCP_SERVICE_ACCOUNT: google.serviceAccountEmail,
      GCS_BUCKET: googleTarget.bucketName,
    });
  }

  // Azure: managed identity with a federated credential for the site's storage account
  const azureTarget = site.clouds.azure && targets.azure[site.clouds.azure.staticSite];
  if (azureTarget) {
    const azure = createAzureGithubDeployIdentity(scope, providers.azure, {
      id,
      name: resourceName(cfg.names?.azureIdentity, "azure", "frontend-deploy-identity", cfg.name),
      resourceGroupName: frontendAzureNetworkConfig.resourceGroupName,
      location: frontendAzureNetworkConfig.location,
      subject,
      target: azureTarget,
    });
    const client = new DataAzurermClientConfig(scope, `azure-gh-deploy-${id}-client`, {
      provider: providers.azure,
    });
    Object.assign(variables, {
      AZURE_CLIENT_ID: azure.clientId,
      AZURE_TENANT_ID: azure.tenantId,
      AZURE_SUBSCRIPTION_ID: client.subscriptionId,
      AZURE_STORAGE_ACCOUNT: azureTarget.storageAccountName,
    });
  }

  if (Object.keys(variables).length === 0) {
    // Not an error, like a site whose clouds are all off
    console.warn(
      `⚠️  Warning: ${label}: no cloud builds site "${cfg.site}", so nothing is delivered and the ` +
        `GitHub environment is not created.`,
    );
    return;
  }
  createGithubDeployEnvironment(scope, providers.github(), {
    id,
    repository,
    environment,
    branch,
    variables,
  });
}
