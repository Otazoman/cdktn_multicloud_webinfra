import { IamWorkloadIdentityPool } from "@cdktn/provider-google/lib/iam-workload-identity-pool";
import { IamWorkloadIdentityPoolProvider } from "@cdktn/provider-google/lib/iam-workload-identity-pool-provider";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { ServiceAccount } from "@cdktn/provider-google/lib/service-account";
import { ServiceAccountIamMember } from "@cdktn/provider-google/lib/service-account-iam-member";
import { StorageBucketIamMember } from "@cdktn/provider-google/lib/storage-bucket-iam-member";
import { Construct } from "constructs";

import { GITHUB_OIDC_ISSUER, GoogleDeliveryTarget, githubEnvironmentSubject } from "./deliverytypes";

export interface GoogleGithubDeployParams {
  /** Construct ID part */
  id: string;
  project: string;
  /** Workload identity pool ID */
  poolId: string;
  /** Provider ID in the pool */
  providerId: string;
  /** Service account account_id (6-30 chars) */
  serviceAccountId: string;
  owner: string;
  repository: string;
  environment: string;
  target: GoogleDeliveryTarget;
}

/**
 * Keyless deployment identity for a GitHub environment: a workload identity
 * pool and OIDC provider that accept only tokens of <owner>/<repository> with
 * the given environment, a service account that the environment's subject may
 * impersonate, and objectAdmin on the target static site bucket.
 */
export function createGoogleGithubDeployIdentity(
  scope: Construct,
  provider: GoogleProvider,
  params: GoogleGithubDeployParams,
): { workloadIdentityProviderName: string; serviceAccountEmail: string } {
  const prefix = `google-gh-deploy-${params.id}`;

  const pool = new IamWorkloadIdentityPool(scope, `${prefix}-pool`, {
    provider,
    project: params.project,
    workloadIdentityPoolId: params.poolId,
    displayName: params.poolId,
  });

  const poolProvider = new IamWorkloadIdentityPoolProvider(scope, `${prefix}-pool-provider`, {
    provider,
    project: params.project,
    workloadIdentityPoolId: pool.workloadIdentityPoolId,
    workloadIdentityPoolProviderId: params.providerId,
    oidc: { issuerUri: GITHUB_OIDC_ISSUER },
    attributeMapping: {
      "google.subject": "assertion.sub",
      "attribute.repository": "assertion.repository",
      "attribute.environment": "assertion.environment",
    },
    attributeCondition: `assertion.repository == "${params.owner}/${params.repository}" && assertion.environment == "${params.environment}"`,
  });

  const serviceAccount = new ServiceAccount(scope, `${prefix}-sa`, {
    provider,
    project: params.project,
    accountId: params.serviceAccountId,
    displayName: `GitHub deploy (${params.environment})`,
  });

  const subject = githubEnvironmentSubject(params.owner, params.repository, params.environment);
  new ServiceAccountIamMember(scope, `${prefix}-sa-wif-user`, {
    provider,
    serviceAccountId: serviceAccount.name,
    role: "roles/iam.workloadIdentityUser",
    member: `principal://iam.googleapis.com/${pool.name}/subject/${subject}`,
  });

  new StorageBucketIamMember(scope, `${prefix}-bucket-deploy`, {
    provider,
    bucket: params.target.bucketName,
    role: "roles/storage.objectAdmin",
    member: `serviceAccount:${serviceAccount.email}`,
  });

  return {
    workloadIdentityProviderName: poolProvider.name,
    serviceAccountEmail: serviceAccount.email,
  };
}
