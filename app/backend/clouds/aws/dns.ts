import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { DataAwsRoute53Zone } from "@cdktn/provider-aws/lib/data-aws-route53-zone";
import { Route53Zone } from "@cdktn/provider-aws/lib/route53-zone";
import { TerraformOutput } from "cdktn";
import { Construct } from "constructs";

import { albConfigs } from "../../../config/backend/aws/awssettings";
import { isFeatureEnabled } from "../../../config/features";
import { assertPublicZonesForLoadBalancers, publicZoneDomains } from "../../../shared/hostnames";

import { AwsBuildContext } from "./context";

/**
 * Public DNS zones (feature: dns). Called from the base stack only
 * (stacks/BaseStack.ts); the zones are listed in config/publiczones.ts.
 */
export function createAwsPublicZones(
  scope: Construct,
  awsProvider: AwsProvider,
): Record<string, Route53Zone> {
  const zones: Record<string, Route53Zone> = {};
  if (!isFeatureEnabled("aws", "dns")) return zones;

  publicZoneDomains("aws").forEach((domain) => {
    const zoneSafeName = domain.replace(/\./g, "-");
    const zone = new Route53Zone(scope, `p-zone-aws-${zoneSafeName}`, {
      provider: awsProvider,
      name: domain,
      tags: { Name: domain },
    });
    zones[domain] = zone;
    new TerraformOutput(scope, `aws-ns-${zoneSafeName}`, {
      value: zone.nameServers,
    });
  });
  return zones;
}

/**
 * Public DNS zones (feature: dns) of the backend stack: data sources that
 * look up the zones created by the base stack by name.
 */
export function lookupAwsPublicZones(ctx: AwsBuildContext): void {
  const { scope, awsProvider, publicZones } = ctx;
  if (!isFeatureEnabled("aws", "dns")) return;

  assertPublicZonesForLoadBalancers(
    "aws",
    "config/aws/alb.ts",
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
