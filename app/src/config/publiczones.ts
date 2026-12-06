// ---------------------------------------------------------------------------
// Public DNS zones (features.dns)
//
// The public zones are created by the base stack (src/stacks/base/BaseStack.ts), not
// by the backend stack, so they are independent of the load balancers: a
// zone exists whether or not a load balancer uses it. The backend stack
// looks each zone up by name (data sources) and creates the A records.
//
// Every load balancer whose dnsConfig.subdomain is used (build: true, with
// features.dns) needs a build: true zone of the same cloud here; the
// synthesis stops otherwise (src/shared/hostnames.ts).
// ---------------------------------------------------------------------------

import type { CloudId } from "./commonsettings";
import { PUBLIC_DOMAIN as AWS_PUBLIC_DOMAIN } from "./shared/aws/common";
import { PUBLIC_DOMAIN as AZURE_PUBLIC_DOMAIN } from "./shared/azure/common";
import { PUBLIC_DOMAIN as GOOGLE_PUBLIC_DOMAIN } from "./shared/google/common";

export interface PublicZoneSettings {
  /** false: the zone is not created */
  build: boolean;
  /** Cloud that hosts the zone */
  cloud: CloudId;
  /** DNS name of the zone (PUBLIC_DOMAIN of the cloud by default) */
  domain: string;
}

export const publicZoneConfigs: PublicZoneSettings[] = [
  { build: true, cloud: "aws", domain: AWS_PUBLIC_DOMAIN },
  { build: true, cloud: "google", domain: GOOGLE_PUBLIC_DOMAIN },
  { build: true, cloud: "azure", domain: AZURE_PUBLIC_DOMAIN },
];

// Google public zone resource name per domain
// (omitted: <project>-google-public-zone-<domain>)
export const gcpPublicZoneNames: Record<string, string> = {
  [GOOGLE_PUBLIC_DOMAIN]: `zone-${GOOGLE_PUBLIC_DOMAIN.replace(/\./g, "-")}`,
};
