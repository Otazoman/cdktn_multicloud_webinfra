import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Route53Zone } from "@cdktn/provider-aws/lib/route53-zone";
import { TerraformOutput } from "cdktn";
import { Construct } from "constructs";

import { isFeatureEnabled } from "../../../config/features";
import { publicZoneDomains } from "../../../shared/hostnames";

/**
 * Public DNS zones (feature: dns). Called from the base stack only
 * (src/stacks/base/BaseStack.ts); the zones are listed in src/config/publiczones.ts.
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
