/**
 * Azure delivery identity (FE-01 PR6b): the user-assigned identity, its GitHub
 * OIDC federated credential and the blob role on the static site's storage account.
 */
import { Testing, TerraformOutput } from "cdktn";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { createAzureGithubDeployIdentity } from "../../src/constructs/frontend/azuregithubdeploy";
import { GITHUB_OIDC_ISSUER } from "../../src/constructs/frontend/deliverytypes";

/** Synthesized JSON of a bare scope (Testing.synthScope returns a string) */
const synthOf = (fn: (scope: any) => void): any => JSON.parse(Testing.synthScope(fn) as unknown as string);

const resourcesOf = (synth: any, type: string): [string, any][] =>
  Object.entries(synth.resource?.[type] ?? {});

const subject = "repo:example-owner/example-repo:environment:dev";
const target = {
  storageAccountName: "stfeweb",
  storageAccountId: "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-fe/providers/Microsoft.Storage/storageAccounts/stfeweb",
};

const synthDeploy = () =>
  synthOf((scope) => {
    const provider = new AzurermProvider(scope, "azurerm", { features: [{}] });
    createAzureGithubDeployIdentity(scope, provider, {
      id: "feweb",
      name: "id-feweb-deploy",
      resourceGroupName: "rg-fe",
      location: "japaneast",
      subject,
      target,
      tags: { app: "frontend" },
    });
  });

describe("Azure delivery identity", () => {
  test("a user-assigned identity with the name, resource group, location and tags", () => {
    const identities = resourcesOf(synthDeploy(), "azurerm_user_assigned_identity");
    expect(identities).toHaveLength(1);
    expect(identities[0][0]).toBe("azure-gh-deploy-feweb-identity");
    expect(identities[0][1]).toMatchObject({
      name: "id-feweb-deploy",
      resource_group_name: "rg-fe",
      location: "japaneast",
      tags: { app: "frontend" },
    });
  });

  test("a federated credential trusts GitHub Actions for the given subject", () => {
    const synth = synthDeploy();
    const creds = resourcesOf(synth, "azurerm_federated_identity_credential");
    expect(creds).toHaveLength(1);
    expect(creds[0][0]).toBe("azure-gh-deploy-feweb-federated");
    expect(creds[0][1]).toMatchObject({
      name: "id-feweb-deploy-github",
      audience: ["api://AzureADTokenExchange"],
      issuer: GITHUB_OIDC_ISSUER,
      subject,
    });
    // Bound to the identity created above
    expect(creds[0][1].user_assigned_identity_id).toContain("azurerm_user_assigned_identity");
  });

  test("the identity gets Storage Blob Data Contributor on the static site's storage account", () => {
    const synth = synthDeploy();
    const roles = resourcesOf(synth, "azurerm_role_assignment");
    expect(roles).toHaveLength(1);
    expect(roles[0][0]).toBe("azure-gh-deploy-feweb-blob-role");
    expect(roles[0][1]).toMatchObject({
      role_definition_name: "Storage Blob Data Contributor",
      scope: target.storageAccountId,
      principal_type: "ServicePrincipal",
    });
    expect(roles[0][1].principal_id).toContain("azurerm_user_assigned_identity");
  });

  test("returns the identity's client, tenant and principal references", () => {
    // The references are tokens: an output of each one shows where they resolve
    const synth = synthOf((scope) => {
      const provider = new AzurermProvider(scope, "azurerm", { features: [{}] });
      const outputs = createAzureGithubDeployIdentity(scope, provider, {
        id: "feweb",
        name: "id-feweb-deploy",
        resourceGroupName: "rg-fe",
        location: "japaneast",
        subject,
        target,
      });
      new TerraformOutput(scope, "client", { value: outputs.clientId });
      new TerraformOutput(scope, "tenant", { value: outputs.tenantId });
      new TerraformOutput(scope, "principal", { value: outputs.principalId });
    });
    const identity = "azurerm_user_assigned_identity.azure-gh-deploy-feweb-identity";
    expect(synth.output.client.value).toBe(`\${${identity}.client_id}`);
    expect(synth.output.tenant.value).toBe(`\${${identity}.tenant_id}`);
    expect(synth.output.principal.value).toBe(`\${${identity}.principal_id}`);
  });
});
