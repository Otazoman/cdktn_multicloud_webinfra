import { DnsManagedZone } from "@cdktn/provider-google/lib/dns-managed-zone";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { TerraformOutput } from "cdktn";
import { Construct } from "constructs";

import { isFeatureEnabled } from "../../../config/features";
import { PROJECT_NAME } from "../../../config/shared/google/common";
import { publicZoneDomains } from "../../../shared/hostnames";
import { googlePublicZoneName } from "../../../shared/publicZoneNames";

/**
 * Public DNS zones (feature: dns). Called from the base stack only
 * (src/stacks/base/BaseStack.ts); the zones are listed in src/config/publiczones.ts.
 */
export function createGooglePublicZones(
  scope: Construct,
  googleProvider: GoogleProvider,
): Record<string, DnsManagedZone> {
  const zones: Record<string, DnsManagedZone> = {};
  if (!isFeatureEnabled("google", "dns")) return zones;

  publicZoneDomains("google").forEach((domain) => {
    const zoneSafeName = domain.replace(/\./g, "-");
    const zone = new DnsManagedZone(scope, `p-zone-gcp-${zoneSafeName}`, {
      provider: googleProvider,
      project: PROJECT_NAME,
      name: googlePublicZoneName(domain),
      dnsName: domain.endsWith(".") ? domain : `${domain}.`,
      visibility: "public",
    });
    zones[domain] = zone;
    new TerraformOutput(scope, `gcp-ns-${zoneSafeName}`, {
      value: zone.nameServers,
    });
  });
  return zones;
}
