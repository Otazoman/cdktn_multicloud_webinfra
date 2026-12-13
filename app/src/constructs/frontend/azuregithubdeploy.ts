import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { UserAssignedIdentity } from "@cdktn/provider-azurerm/lib/user-assigned-identity";
import { FederatedIdentityCredential } from "@cdktn/provider-azurerm/lib/federated-identity-credential";
import { RoleAssignment } from "@cdktn/provider-azurerm/lib/role-assignment";
import { Construct } from "constructs";
import { AzureDeliveryTarget, GITHUB_OIDC_ISSUER } from "./deliverytypes";

/**
 * Azure delivery identity (FE-01 PR6b): a user-assigned identity that GitHub
 * Actions logs in with through OpenID Connect, allowed to write the blobs of
 * the static site's storage account.
 */
export interface AzureGithubDeployParams {
  /** Construct ID part (idPart(key ?? name)) */
  id: string;
  /** Identity name */
  name: string;
  resourceGroupName: string;
  location: string;
  /** GitHub OIDC subject, e.g. repo:owner/repo:environment:dev */
  subject: string;
  /** Storage account of the static site the identity deploys to */
  target: AzureDeliveryTarget;
  tags?: Record<string, string>;
}

export function createAzureGithubDeployIdentity(
  scope: Construct,
  provider: AzurermProvider,
  params: AzureGithubDeployParams
): { clientId: string; tenantId: string; principalId: string } {
  const identity = new UserAssignedIdentity(scope, `azure-gh-deploy-${params.id}-identity`, {
    provider,
    name: params.name,
    resourceGroupName: params.resourceGroupName,
    location: params.location,
    tags: params.tags,
  });

  new FederatedIdentityCredential(scope, `azure-gh-deploy-${params.id}-federated`, {
    provider,
    name: `${params.name}-github`,
    userAssignedIdentityId: identity.id,
    audience: ["api://AzureADTokenExchange"],
    issuer: GITHUB_OIDC_ISSUER,
    subject: params.subject,
  });

  new RoleAssignment(scope, `azure-gh-deploy-${params.id}-blob-role`, {
    provider,
    scope: params.target.storageAccountId,
    roleDefinitionName: "Storage Blob Data Contributor",
    principalId: identity.principalId,
    principalType: "ServicePrincipal",
  });

  return {
    clientId: identity.clientId,
    tenantId: identity.tenantId,
    principalId: identity.principalId,
  };
}
