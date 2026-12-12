import { Construct } from "constructs";
import { assertUniquePublicZoneNames } from "./hostnames";
import { PublicZones } from "./types";
import { CloudId } from "../config/commonsettings";
import { Providers } from "../providers/providers";
import { PARENT_NS_TTL } from "../config/base/parentdns";
import { parentDnsFile, parentDnsSettings } from "../loaders/parentdns";
import { createAwsNsDelegation } from "../constructs/dns/delegation/awsnsdelegation";

// ---------------------------------------------------------------------------
// Cross-cloud: delegation of every cloud's public DNS zone from the parent
// zone (Route 53 of another AWS account, src/config/base/parentdns.ts). Without
// state/<env>/parent-dns.json nothing is created and the NS records are
// registered by hand, as before. Called from the base stack only.
// ---------------------------------------------------------------------------

export const createPublicDnsDelegation = (
  scope: Construct,
  providers: Providers,
  publicZones: PublicZones,
): void => {
  // Name servers are attribute references (known after the zones exist)
  const zones: Array<{ cloud: CloudId; domain: string; nameServers: string[] }> = [
    ...Object.entries(publicZones.aws).map(([d, z]) => ({ cloud: "aws" as const, d, z })),
    ...Object.entries(publicZones.google).map(([d, z]) => ({ cloud: "google" as const, d, z })),
    ...Object.entries(publicZones.azure).map(([d, z]) => ({ cloud: "azure" as const, d, z })),
  ].map(({ cloud, d, z }) => ({ cloud, domain: d, nameServers: z.nameServers }));
  if (zones.length === 0) return;

  const parent = parentDnsSettings();
  const provider = providers.awsParentDns();
  if (!parent || !provider) {
    console.warn(
      `⚠️  ${parentDnsFile()} not found: register the NS records of ` +
        `${zones.map((z) => z.domain).join(", ")} in the parent zone by hand.`,
    );
    return;
  }
  // Each zone gets one NS record in the parent zone
  assertUniquePublicZoneNames(zones);

  zones.forEach(({ domain, nameServers }) =>
    createAwsNsDelegation(scope, provider, {
      domain,
      parentZoneId: parent.hostedZoneId,
      nameServers,
      ttl: PARENT_NS_TTL,
    }),
  );
};
