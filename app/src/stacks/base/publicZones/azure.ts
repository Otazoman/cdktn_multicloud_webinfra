import { DnsZone } from "@cdktn/provider-azurerm/lib/dns-zone";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { TerraformOutput } from "cdktn";
import { Construct } from "constructs";

import { RESOURCE_GROUP } from "../../../config/shared/azure/common";
import { isFeatureEnabled } from "../../../config/features";
import { publicZoneDomains } from "../../../shared/hostnames";

/**
 * Public DNS zones (feature: dns). Called from the base stack only
 * (src/stacks/base/BaseStack.ts); the zones are listed in src/config/publiczones.ts.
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
