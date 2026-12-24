/**
 * CI/CD of the frontend site (src/config/frontend/cicd.ts): each cloud that
 * builds the site gets its own build service, which builds the site from the
 * frontend repository on a push to the environment's branch and uploads it to
 * that cloud's site. Called from src/stacks/frontend/frontendstack.ts after the
 * static sites, with the sites' targets (the buckets and storage accounts).
 *
 * A cloud gets its CI/CD only when clouds.<cloud>.features.frontendCicd is on,
 * the cloud is enabled and the cloud builds the site; a cloud with the flag on
 * but without a built site there gets a warning and nothing.
 */
import { DataAwsCodestarconnectionsConnection } from "@cdktn/provider-aws/lib/data-aws-codestarconnections-connection";
import { Resource as NullResource } from "@cdktn/provider-null/lib/resource";
import { Construct } from "constructs";
import { frontendCicdConfig } from "../../config/frontend/cicd";
import { frontendAzureNetworkConfig } from "../../config/frontend/azure/network";
import { frontendSiteConfigs } from "../../config/frontend/sites";
import { isFeatureEnabled } from "../../config/features";
import { CloudId } from "../../config/commonsettings";
import { azureDevOpsConfig } from "../../config/shared/azure/cicd";
import { PROJECT_NAME as GOOGLE_PROJECT } from "../../config/shared/google/common";
import { createAwsFrontendCicd } from "../../constructs/frontend/awsfrontendcicd";
import { createAzureFrontendCicd } from "../../constructs/frontend/azurefrontendcicd";
import { FrontendDeliveryTargets } from "../../constructs/frontend/deliverytypes";
import { createGoogleFrontendCicd } from "../../constructs/frontend/googlefrontendcicd";
import { createAzureDevOpsPipeline } from "../../constructs/cicd/azuredevopspipeline";
import { Providers } from "../../providers/providers";
import { addTerraformDependency } from "../../utils/terraformdependency";
import { branchPattern } from "../../utils/branchpattern";
import { NAME_RULES, idPart, resourceName } from "../../utils/naming";

const CONFIG_FILE = "src/config/frontend/cicd.ts";

/** An empty set of targets, filled by the static site orchestrators */
export const emptyDeliveryTargets = (): FrontendDeliveryTargets => ({ aws: {}, google: {}, azure: {} });

/**
 * Creates the CI/CD of the frontend site for every cloud that has the
 * frontendCicd flag on and builds the site. `targets` are the built static
 * sites of each cloud (by static site name).
 */
export function createFrontendCicd(
  scope: Construct,
  providers: Providers,
  targets: FrontendDeliveryTargets,
): void {
  const cfg = frontendCicdConfig;
  const clouds = (["aws", "google", "azure"] as CloudId[]).filter((cloud) =>
    isFeatureEnabled(cloud, "frontendCicd"),
  );
  if (clouds.length === 0) return;

  const label = `Frontend CI/CD "${cfg.name}" (${CONFIG_FILE})`;
  const site = frontendSiteConfigs.find((s) => s.build && s.name === cfg.site);
  if (!site) {
    throw new Error(`${label}: site "${cfg.site}" is not a built site of src/config/frontend/sites.ts.`);
  }
  const id = idPart(cfg.name);
  const repositoryUrl = `https://github.com/${cfg.repository.owner}/${cfg.repository.name}.git`;
  const branches = cfg.branches;

  const noSite = (cloud: CloudId): void => {
    console.warn(
      `⚠️  Warning: ${label}: clouds.${cloud} has frontendCicd on but does not build site "${cfg.site}" ` +
        `(no static site in src/config/frontend/sites.ts or its features.frontend is off), so no CI/CD is created there.`,
    );
  };

  // AWS: CodeBuild project and webhook for the site's bucket and distribution
  if (clouds.includes("aws")) {
    const staticSite = site.clouds.aws?.staticSite;
    const target = staticSite && targets.aws[staticSite];
    if (!target) {
      noSite("aws");
    } else {
      const projectName = resourceName(cfg.names?.awsProject, "aws", "frontend-cicd", cfg.name);
      const connectionArn = new DataAwsCodestarconnectionsConnection(
        scope,
        `aws-fe-cicd-codeconnection-${id}`,
        { provider: providers.aws, name: cfg.aws.codeConnectionName },
      ).arn;
      const aws = createAwsFrontendCicd(scope, providers.aws, {
        id,
        roleName: resourceName(cfg.names?.awsRole, "aws", "frontend-cicd-role", cfg.name),
        projectName,
        logGroupName: `/aws/codebuild/${projectName}`,
        logRetentionInDays: cfg.aws.logRetentionInDays,
        connectionArn,
        repositoryUrl,
        triggerHeadRefPattern: branchPattern(branches, "refs/heads/"),
        computeType: cfg.aws.computeType,
        image: cfg.aws.image,
        buildspec: cfg.aws.buildspec,
        target,
      });
      // CreateProject checks the role's access to the connection: wait until the
      // new policy has propagated in IAM. Without it the first deploy fails with
      // OAuthProviderException: User is not authorized to access connection
      // (the same wait the backend's CodeBuild project uses: clouds/aws/cicd.ts of the backend stack)
      const policyWait = new NullResource(scope, `aws-fe-cicd-policy-wait-${id}`, {
        provider: providers.null(),
        triggers: { policy: aws.policy.policy },
      });
      policyWait.addOverride("provisioner", [{ "local-exec": { command: "sleep 30" } }]);
      addTerraformDependency(policyWait, aws.policy);
      addTerraformDependency(aws.codebuild, policyWait);
    }
  }

  // Google Cloud: Cloud Build trigger on the 2nd gen connection, for the site's bucket
  if (clouds.includes("google")) {
    const staticSite = site.clouds.google?.staticSite;
    const target = staticSite && targets.google[staticSite];
    if (!target) {
      noSite("google");
    } else {
      createGoogleFrontendCicd(scope, providers.google, {
        id,
        project: GOOGLE_PROJECT,
        location: cfg.google.location,
        connectionName: cfg.google.connectionName,
        repositoryName: cfg.repository.name,
        remoteUri: repositoryUrl,
        branches,
        filename: cfg.google.filename,
        serviceAccountId: resourceName(
          cfg.names?.googleServiceAccount,
          "google",
          "fe-cicd",
          cfg.name,
          NAME_RULES.googleServiceAccount,
        ),
        triggerName: resourceName(cfg.names?.googleTrigger, "google", "fe-cicd", cfg.name),
        target,
      });
    }
  }

  // Azure: Azure DevOps pipeline, service connection with workload identity federation
  if (clouds.includes("azure")) {
    const staticSite = site.clouds.azure?.staticSite;
    const target = staticSite && targets.azure[staticSite];
    if (!target) {
      noSite("azure");
    } else {
      const pipeline = createAzureDevOpsPipeline(
        scope,
        providers.azuredevops(),
        {
          name: resourceName(cfg.names?.azurePipeline, "azure", "frontend-cicd", cfg.name),
          project: azureDevOpsConfig.project,
          githubServiceConnectionName: cfg.azure.githubServiceConnectionName,
          repository: `${cfg.repository.owner}/${cfg.repository.name}`,
          ymlPath: cfg.azure.ymlPath,
          branches,
          agentPoolName: cfg.azure.agentPoolName,
          variables: {
            STORAGE_ACCOUNT: target.storageAccountName,
          },
        },
        [],
      );
      createAzureFrontendCicd(scope, providers.azure, providers.azuredevops(), {
        id,
        identityName: resourceName(cfg.names?.azureIdentity, "azure", "frontend-cicd-identity", cfg.name),
        resourceGroupName: frontendAzureNetworkConfig.resourceGroupName,
        location: frontendAzureNetworkConfig.location,
        adoProject: azureDevOpsConfig.project,
        serviceConnectionName: cfg.azure.azureServiceConnectionName,
        pipelineId: pipeline.pipeline.id,
        target,
      });
    }
  }
}
