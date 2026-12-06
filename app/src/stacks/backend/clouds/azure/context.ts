import { ContainerAppJob } from "@cdktn/provider-azurerm/lib/container-app-job";
import { KeyVault } from "@cdktn/provider-azurerm/lib/key-vault";
import { Providers } from "../../../../providers/providers";
import { ContainerApp } from "@cdktn/provider-azurerm/lib/container-app";
import { ContainerRegistry } from "@cdktn/provider-azurerm/lib/container-registry";
import { DataAzurermDnsZone } from "@cdktn/provider-azurerm/lib/data-azurerm-dns-zone";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { StorageAccount } from "@cdktn/provider-azurerm/lib/storage-account";
import { TerraformResource } from "cdktn";
import { Construct } from "constructs";
import { AzureMonitorResources } from "../../../../constructs/observability/azuremonitor";
import { AzureResourcesOutput, AzureVnetResources, AzureAppGwResourcesWithDns } from "./types";

/** Values shared between the Azure feature modules. */
export interface AzureBuildContext {
  scope: Construct;
  providers: Providers;
  azureProvider: AzurermProvider;
  output: AzureResourcesOutput;
  azureVnetResources: AzureVnetResources;
  publicZones: Record<string, DataAzurermDnsZone>;
  acrRegistryMap: Map<string, ContainerRegistry>;
  /** Container Apps by config name */
  containerApps: Map<string, ContainerApp>;
  /** Log Analytics Workspace and Action Groups (azureMonitorConfig.isEnabled) */
  azureMonitor?: AzureMonitorResources;
  /** Log archive storage account and archived environments (features.logArchive) */
  logArchive?: { storageAccount: StorageAccount; environments: string[] };
  /** Key Vault (src/config/backend/azure/secrets.ts) of the database secrets (dbs feature) and the Let's Encrypt certificates (containers feature) */
  keyVault?: KeyVault;
  /** Private endpoint and DNS link of the Key Vault: needed to reach it from the VNet */
  keyVaultPrivateAccess?: TerraformResource[];
  /** Journal pruning jobs by the Container App whose image they run, set by the containers feature */
  journalPruneJobs: Map<string, ContainerAppJob>;
  /** Replication check jobs by the Container App whose image they run, set by the containers feature */
  replicationCheckJobs: Map<string, ContainerAppJob>;
  /** Application Gateways by name (src/config/shared/azure/applicationgateway.ts), set by the containers feature */
  appGwsByName?: Record<string, AzureAppGwResourcesWithDns>;
}
