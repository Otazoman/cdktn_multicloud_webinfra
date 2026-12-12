/**
 * Azure cloud module (registered in src/stacks/backend/clouds/registry.ts).
 *
 * Resource creation order:
 *
 *   1. VNet / Subnets / NSGs / NAT                                index.ts
 *   1.5. Azure Monitor (Log Analytics Workspace,
 *        Action Groups with features.alerting)                    index.ts
 *   2. Public DNS Zone          (features.dns)                    dns.ts
 *   3. Azure Files              (features.storage)                storage.ts
 *   4. Azure Database           (features.dbs)                    database.ts
 *   4.5. Key Vault              (features.dbs)                    secrets.ts
 *   5. Azure VM                 (features.vms)                    compute.ts
 *   5.5. Container Registry     (features.cicd)                   cicd.ts
 *   5.8. Log archive storage    (features.logArchive)             logarchive.ts
 *   6. Container Apps + Application Gateway, 7. DNS A-records
 *                               (features.containers [+ dns])     container.ts
 *   8. Log / Metric Alerts      (features.alerting)               monitoring.ts
 *
 * Values shared between the modules are passed as AzureBuildContext
 * (context.ts).
 */

import { ContainerApp } from "@cdktn/provider-azurerm/lib/container-app";
import { ContainerRegistry } from "@cdktn/provider-azurerm/lib/container-registry";
import { LogAnalyticsWorkspace } from "@cdktn/provider-azurerm/lib/log-analytics-workspace";
import { DataAzurermDnsZone } from "@cdktn/provider-azurerm/lib/data-azurerm-dns-zone";
import { Providers } from "../../../../providers/providers";
import { Construct } from "constructs";

import { azureMonitorConfig } from "../../../../config/backend/azure/azuremonitor";
import { azureVnetResourcesparams } from "../../../../config/backend/azure/vnet/vnet";
import { azureVpnparams } from "../../../../config/backend/azure/vpn";
import * as commonSettings from "../../../../config/commonsettings";
import { buildStage } from "../../../../loaders/buildstage";
import { isCloudConnected } from "../../../../config/connections";
import { isCloudEnabled, isFeatureEnabled } from "../../../../config/features";
import { AzureMonitorResources } from "../../../../constructs/observability/azuremonitor";
import { createAzureVnetResources } from "../../../../constructs/vpcnetwork/azurevnet";
import { AzureResourcesOutput, AzureVnetResources } from "./types";
import { AzureBuildContext } from "./context";
import { lookupAzurePublicZones } from "./dns";
import { createAzureStorage } from "./storage";
import { createAzureDatabaseResources } from "./database";
import { createAzureSecretResources } from "./secrets";
import { createAzureVmResources } from "./compute";
import { createAzureCicd, createAzurePipelines } from "./cicd";
import { createAzureContainers } from "./container";
import { createAzureMonitoring } from "./monitoring";
import { createAzureLogArchiveResources } from "./logarchive";

export const createAzureResources = (
  scope: Construct,
  providers: Providers,
): AzureResourcesOutput => {
  const azureProvider = providers.azure;
  const output: AzureResourcesOutput = {};

  // ──────────────────────────────────────────────
  // 1. VNet
  // ──────────────────────────────────────────────
  if (!isCloudEnabled("azure")) {
    return output;
  }

  const vnetRaw = createAzureVnetResources(
    scope,
    azureProvider,
    azureVnetResourcesparams,
  );

  const azureVnetResources: AzureVnetResources = {
    vnet: vnetRaw.vnet,
    nsgs: vnetRaw.nsgs,
    nsgRules: vnetRaw.nsgRules,
    subnets: vnetRaw.subnets,
    subnetAssociations: vnetRaw.subnetAssociations,
    natAssociations: vnetRaw.natAssociations,
    params: vnetRaw.params,
    lastSubnet: vnetRaw.lastSubnet,
  };

  output.vpc = azureVnetResources;

  // ──────────────────────────────────────────────
  // 1.5. Azure Monitor (Log Analytics Workspace, Action Groups)
  // ──────────────────────────────────────────────
  // Created up-front so that cross-cloud orchestrators (e.g., vpn/orchestrator.ts)
  // can reuse the Log Analytics Workspace ID instead of creating their own.
  // Action Groups are created only with features.alerting; the alerts that
  // use them are created last (monitoring.ts).
  let monitorResources:
    | { logAnalyticsWorkspace?: LogAnalyticsWorkspace }
    | undefined;
  let azureMonitor: AzureMonitorResources | undefined;
  if (azureMonitorConfig.isEnabled) {
    azureMonitor = new AzureMonitorResources(
      scope,
      "AzureMonitorResources",
      azureProvider,
      {
        ...azureMonitorConfig,
        // AzureDiagnostics exists only after the VPN gateway's first log
        // (deferredTableRetention in src/config/backend/azure/azuremonitor.ts)
        tableRetention: {
          ...azureMonitorConfig.tableRetention,
          ...(commonSettings.useVpn &&
          isCloudConnected("azure") &&
          azureVpnparams.logs &&
          buildStage() >= 3
            ? azureMonitorConfig.deferredTableRetention
            : {}),
        },
        actionGroups: isFeatureEnabled("azure", "alerting")
          ? azureMonitorConfig.actionGroups
          : undefined,
      },
    );
    monitorResources = {
      logAnalyticsWorkspace: azureMonitor.logAnalyticsWorkspace,
    };
    output.monitorResources = monitorResources;
  }


  // Populated by lookupAzurePublicZones (zones of the base stack), used by createAzureContainers
  const publicZones: Record<string, DataAzurermDnsZone> = {};
  output.publicZones = publicZones;
  // Populated by createAzureCicd, used by createAzureContainers
  const acrRegistryMap = new Map<string, ContainerRegistry>();
  // Populated by createAzureContainers, used by createAzureMonitoring
  const containerApps = new Map<string, ContainerApp>();

  const ctx: AzureBuildContext = {
    scope,
    providers,
    azureProvider,
    output,
    azureVnetResources,
    publicZones,
    acrRegistryMap,
    containerApps,
    journalPruneJobs: new Map(),
    replicationCheckJobs: new Map(),
    azureMonitor,
  };

  lookupAzurePublicZones(ctx);
  createAzureStorage(ctx);
  createAzureDatabaseResources(ctx);
  createAzureSecretResources(ctx);
  createAzureVmResources(ctx);
  createAzureCicd(ctx);
  createAzureLogArchiveResources(ctx);
  createAzureContainers(ctx);
  createAzurePipelines(ctx);
  createAzureMonitoring(ctx);

  return output;
};
