import { DataAzurermDnsZone } from "@cdktn/provider-azurerm/lib/data-azurerm-dns-zone";

import { azureAppGwConfigs } from "../../../../config/shared/azure/applicationgateways";
import { RESOURCE_GROUP } from "../../../../config/shared/azure/common";
import { isFeatureEnabled } from "../../../../config/features";
import { assertPublicZonesForLoadBalancers, publicZoneDomains } from "../../../../shared/hostnames";
import { AzureBuildContext } from "./context";

/**
 * Public DNS zones (feature: dns) of the backend stack: data sources that
 * look up the zones created by the base stack by name.
 */
export function lookupAzurePublicZones(ctx: AzureBuildContext): void {
  const { scope, azureProvider, publicZones } = ctx;
  if (!isFeatureEnabled("azure", "dns")) return;

  assertPublicZonesForLoadBalancers(
    "azure",
    "src/config/shared/azure/applicationgateways.ts",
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
