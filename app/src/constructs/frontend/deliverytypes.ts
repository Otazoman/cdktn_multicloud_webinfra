// ---------------------------------------------------------------------------
// Shared types of the delivery constructs (FE-01 PR6b): what the static sites
// of each cloud expose to the delivery identities, and the GitHub Actions
// OpenID Connect constants.
// ---------------------------------------------------------------------------

/** Issuer of GitHub Actions' OpenID Connect tokens */
export const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";

/** Subject of a GitHub environment's token: repo:<owner>/<repo>:environment:<env> */
export const githubEnvironmentSubject = (
  owner: string,
  repository: string,
  environment: string,
): string => `repo:${owner}/${repository}:environment:${environment}`;

/** AWS static site: its bucket and CloudFront distribution */
export interface AwsDeliveryTarget {
  bucketName: string;
  bucketArn: string;
  distributionId: string;
  distributionArn: string;
}

/** Google static site: its bucket */
export interface GoogleDeliveryTarget {
  bucketName: string;
}

/** Azure static site: its storage account (static website, $web container) */
export interface AzureDeliveryTarget {
  storageAccountName: string;
  storageAccountId: string;
}

/**
 * Filled by the static site orchestrators (by static site name) and read by
 * the delivery (src/stacks/frontend/delivery.ts).
 */
export interface FrontendDeliveryTargets {
  aws: Record<string, AwsDeliveryTarget>;
  google: Record<string, GoogleDeliveryTarget>;
  azure: Record<string, AzureDeliveryTarget>;
}
