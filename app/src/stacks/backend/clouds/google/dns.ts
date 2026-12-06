import { DataGoogleDnsManagedZone } from "@cdktn/provider-google/lib/data-google-dns-managed-zone";

import { isFeatureEnabled } from "../../../../config/features";
import { gcpLbConfigs } from "../../../../config/shared/google/cloudloadbalancing";
import { PROJECT_NAME } from "../../../../config/shared/google/common";
import { assertPublicZonesForLoadBalancers, publicZoneDomains } from "../../../../shared/hostnames";
import { googlePublicZoneName } from "../../../../shared/publicZoneNames";
import { GoogleBuildContext } from "./context";

/**
 * Public DNS zones (feature: dns) of the backend stack: data sources that
 * look up the zones created by the base stack by name.
 */
export function lookupGooglePublicZones(ctx: GoogleBuildContext): void {
  const { scope, googleProvider, publicZones } = ctx;
  if (!isFeatureEnabled("google", "dns")) return;

  assertPublicZonesForLoadBalancers(
    "google",
    "src/config/shared/google/cloudloadbalancing.ts",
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
