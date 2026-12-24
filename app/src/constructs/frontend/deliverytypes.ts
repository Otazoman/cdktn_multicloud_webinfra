// ---------------------------------------------------------------------------
// Shared types of the frontend CI/CD constructs: what the static sites of each
// cloud expose to the CI/CD of the site (src/stacks/frontend/cicd.ts).
// ---------------------------------------------------------------------------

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
 * the CI/CD (src/stacks/frontend/cicd.ts).
 */
export interface FrontendDeliveryTargets {
  aws: Record<string, AwsDeliveryTarget>;
  google: Record<string, GoogleDeliveryTarget>;
  azure: Record<string, AzureDeliveryTarget>;
}
