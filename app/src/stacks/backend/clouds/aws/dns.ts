import { DataAwsRoute53Zone } from "@cdktn/provider-aws/lib/data-aws-route53-zone";

import { albConfigs } from "../../../../config/shared/aws/albs";
import { isFeatureEnabled } from "../../../../config/features";
import { assertPublicZonesForLoadBalancers, publicZoneDomains } from "../../../../shared/hostnames";

import { AwsBuildContext } from "./context";

/**
 * Public DNS zones (feature: dns) of the backend stack: data sources that
 * look up the zones created by the base stack by name.
 */
export function lookupAwsPublicZones(ctx: AwsBuildContext): void {
  const { scope, awsProvider, publicZones } = ctx;
  if (!isFeatureEnabled("aws", "dns")) return;

  assertPublicZonesForLoadBalancers(
    "aws",
    "src/config/shared/aws/albs.ts",
    albConfigs.filter((c) => c.build),
    publicZoneDomains("aws"),
  );
  publicZoneDomains("aws").forEach((domain) => {
    const zoneSafeName = domain.replace(/\./g, "-");
    publicZones[domain] = new DataAwsRoute53Zone(scope, `p-zone-data-aws-${zoneSafeName}`, {
      provider: awsProvider,
      name: domain,
      privateZone: false,
    });
  });
}
