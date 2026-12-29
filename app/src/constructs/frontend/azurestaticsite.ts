import { ContainerAppEnvironment } from "@cdktn/provider-azurerm/lib/container-app-environment";
import { StorageAccount } from "@cdktn/provider-azurerm/lib/storage-account";
import { StorageAccountStaticWebsite } from "@cdktn/provider-azurerm/lib/storage-account-static-website";
import { Subnet } from "@cdktn/provider-azurerm/lib/subnet";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { VirtualNetwork } from "@cdktn/provider-azurerm/lib/virtual-network";
import { Construct } from "constructs";

/**
 * Azure static site (FEAT-05): a StorageV2 account with the static website
 * ($web). The Application Gateway reads it through the web endpoint
 * (primaryWebHost), which is the gateway's backend.
 */
export interface AzureStaticSiteStorageParams {
  /** Construct ID part (idPart(key ?? name)) */
  id: string;
  /** Storage account name: 3-24 lowercase letters and digits, globally unique */
  name: string;
  resourceGroupName: string;
  location: string;
  indexDocument: string;
  error404Document?: string;
  tags?: { [key: string]: string };
}

export function createAzureStaticSiteStorage(
  scope: Construct,
  provider: AzurermProvider,
  params: AzureStaticSiteStorageParams
) {
  const account = new StorageAccount(
    scope,
    `azure-static-${params.id}-storage`,
    {
      provider,
      name: params.name,
      resourceGroupName: params.resourceGroupName,
      location: params.location,
      accountTier: "Standard",
      accountReplicationType: "LRS",
      accountKind: "StorageV2",
      httpsTrafficOnlyEnabled: true,
      minTlsVersion: "TLS1_2",
      allowNestedItemsToBePublic: false,
      tags: params.tags,
    }
  );

  const website = new StorageAccountStaticWebsite(
    scope,
    `azure-static-${params.id}-website`,
    {
      provider,
      storageAccountId: account.id,
      indexDocument: params.indexDocument,
      error404Document: params.error404Document,
    }
  );

  return { account, website };
}

export interface AzureFrontendNetworkParams {
  resourceGroupName: string;
  location: string;
  vnetName: string;
  vnetAddressSpace: string;
  subnetName: string;
  subnetCidr: string;
  tags?: { [key: string]: string };
}

/** Frontend VNet with the Application Gateway subnet (no NAT: gateways have their own public IP) */
export function createAzureFrontendNetwork(
  scope: Construct,
  provider: AzurermProvider,
  params: AzureFrontendNetworkParams
): { vnet: VirtualNetwork; appGwSubnet: Subnet } {
  const vnet = new VirtualNetwork(scope, "azure-frontend-vnet", {
    provider,
    name: params.vnetName,
    addressSpace: [params.vnetAddressSpace],
    location: params.location,
    resourceGroupName: params.resourceGroupName,
    tags: params.tags,
  });

  const appGwSubnet = new Subnet(scope, "azure-frontend-appgw-subnet", {
    provider,
    name: params.subnetName,
    resourceGroupName: params.resourceGroupName,
    virtualNetworkName: vnet.name,
    addressPrefixes: [params.subnetCidr],
  });

  return { vnet, appGwSubnet };
}

/**
 * Container Apps environment of the certificate renewal job. Without a VNet
 * (consumption): the job reaches the frontend Key Vault over its public
 * endpoint (src/config/frontend/azure/keyvault.ts).
 */
export function createAzureCertEnvironment(
  scope: Construct,
  provider: AzurermProvider,
  params: {
    name: string;
    resourceGroupName: string;
    location: string;
    /** Log Analytics workspace of the renewal job's logs (FEAT-05 PR5) */
    logAnalyticsWorkspaceId?: string;
  }
): ContainerAppEnvironment {
  return new ContainerAppEnvironment(scope, "azure-frontend-cert-env", {
    provider,
    name: params.name,
    location: params.location,
    resourceGroupName: params.resourceGroupName,
    // The provider rejects log_analytics_workspace_id unless logs_destination
    // is "log-analytics" (azurerm 5.14.0), so set both or neither.
    logsDestination: params.logAnalyticsWorkspaceId ? "log-analytics" : undefined,
    logAnalyticsWorkspaceId: params.logAnalyticsWorkspaceId,
    // Azure adds this profile by itself; writing it avoids an in-place change in every plan
    workloadProfile: [{ name: "Consumption", workloadProfileType: "Consumption" }],
  });
}
