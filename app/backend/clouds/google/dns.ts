import { DnsManagedZone } from "@cdktn/provider-google/lib/dns-managed-zone";
import { DataGoogleDnsManagedZone } from "@cdktn/provider-google/lib/data-google-dns-managed-zone";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { resourceName } from "../../../utils/naming";
import { TerraformOutput } from "cdktn";
import { Construct } from "constructs";

import { isFeatureEnabled } from "../../../config/features";
import { gcpLbConfigs } from "../../../config/backend/google/googlesettings";
import { PROJECT_NAME } from "../../../config/shared/google/common";
import { gcpPublicZoneNames } from "../../../config/publiczones";
import { assertPublicZonesForLoadBalancers, publicZoneDomains } from "../../../shared/hostnames";
import { GoogleBuildContext } from "./context";

/**
 * Resource name of the public zone of a domain. Shared by the base stack
 * (creates the zone) and the backend stack (looks it up).
 */
export function googlePublicZoneName(domain: string): string {
  return resourceName(
    gcpPublicZoneNames[domain],
    "google",
    "public-zone",
    domain.replace(/\./g, "-"),
  );
}

/**
 * Public DNS zones (feature: dns). Called from the base stack only
 * (stacks/BaseStack.ts); the zones are listed in config/publiczones.ts.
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

/**
 * Public DNS zones (feature: dns) of the backend stack: data sources that
 * look up the zones created by the base stack by name.
 */
export function lookupGooglePublicZones(ctx: GoogleBuildContext): void {
  const { scope, googleProvider, publicZones } = ctx;
  if (!isFeatureEnabled("google", "dns")) return;

  assertPublicZonesForLoadBalancers(
    "google",
    "config/google/cloudloadbalancing.ts",
    gcpLbConfigs.filter((c) => c.build),
    publicZoneDomains("google"),
  );
  publicZoneDomains("google").forEach((domain) => {
    const zoneSafeName = domain.replace(/\./g, "-");
    publicZones[domain] = new DataGoogleDnsManagedZone(scope, `p-zone-data-gcp-${zoneSafeName}`, {
      provider: googleProvider,
      project: PROJECT_NAME,
      name: googlePublicZoneName(domain),
    });
  });
}
