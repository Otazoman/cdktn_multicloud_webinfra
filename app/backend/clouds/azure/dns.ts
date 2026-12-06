import { DnsZone } from "@cdktn/provider-azurerm/lib/dns-zone";
import { DataAzurermDnsZone } from "@cdktn/provider-azurerm/lib/data-azurerm-dns-zone";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { TerraformOutput } from "cdktn";
import { Construct } from "constructs";

import { azureAppGwConfigs } from "../../../config/backend/azure/azuresettings";
import { RESOURCE_GROUP } from "../../../config/shared/azure/common";
import { isFeatureEnabled } from "../../../config/features";
import { assertPublicZonesForLoadBalancers, publicZoneDomains } from "../../../shared/hostnames";
import { AzureBuildContext } from "./context";

/**
 * Public DNS zones (feature: dns). Called from the base stack only
 * (stacks/BaseStack.ts); the zones are listed in config/publiczones.ts.
 */
export function createAzurePublicZones(
  scope: Construct,
  azureProvider: AzurermProvider,
): Record<string, DnsZone> {
  const zones: Record<string, DnsZone> = {};
  if (!isFeatureEnabled("azure", "dns")) return zones;

  publicZoneDomains("azure").forEach((domain) => {
    const zoneSafeName = domain.replace(/\./g, "-");
    const zone = new DnsZone(scope, `p-zone-azure-${zoneSafeName}`, {
      provider: azureProvider,
      name: domain,
      resourceGroupName: RESOURCE_GROUP,
    });
    zones[domain] = zone;
    new TerraformOutput(scope, `azure-ns-${zoneSafeName}`, {
      value: zone.nameServers,
    });
  });
  return zones;
}

/**
 * Public DNS zones (feature: dns) of the backend stack: data sources that
 * look up the zones created by the base stack by name.
 */
export function lookupAzurePublicZones(ctx: AzureBuildContext): void {
  const { scope, azureProvider, publicZones } = ctx;
  if (!isFeatureEnabled("azure", "dns")) return;

  assertPublicZonesForLoadBalancers(
    "azure",
    "config/azure/applicationgateway.ts",
    azureAppGwConfigs.filter((c) => c.build),
    publicZoneDomains("azure"),
  );
  publicZoneDomains("azure").forEach((domain) => {
    const zoneSafeName = domain.replace(/\./g, "-");
    publicZones[domain] = new DataAzurermDnsZone(scope, `p-zone-data-azure-${zoneSafeName}`, {
      provider: azureProvider,
      name: domain,
      resourceGroupName: RESOURCE_GROUP,
    });
  });
}
