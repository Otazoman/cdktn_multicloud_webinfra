import { CloudId } from "../config/commonsettings";
import { isFeatureEnabled } from "../config/features";
import { publicZoneConfigs } from "../config/publiczones";

/** A built load balancer and its public DNS settings (dnsConfig) */
export interface LoadBalancerHostName {
  name: string;
  dnsConfig?: { subdomain: string; fqdn?: string };
}

const normalize = (name: string): string => name.toLowerCase().replace(/\.$/, "");

/**
 * Stops the synthesis when two built load balancers of a cloud use the same
 * host name: both would get the same A record (the synthesis would
 * otherwise fail with an unclear duplicate construct error). Checked only
 * with the cloud's public DNS (dns feature), which creates the records.
 */
export function assertUniqueLoadBalancerHostNames(
  cloud: CloudId,
  configFile: string,
  loadBalancers: LoadBalancerHostName[],
): void {
  if (!isFeatureEnabled(cloud, "dns")) return;
  const owners = new Map<string, string>();
  for (const lb of loadBalancers) {
    const host = lb.dnsConfig?.fqdn || lb.dnsConfig?.subdomain;
    if (!host) continue;
    const key = normalize(host);
    const owner = owners.get(key);
    if (owner) {
      throw new Error(
        `${cloud}: load balancers "${owner}" and "${lb.name}" both use the host name "${key}" ` +
          `(the same A record). Build only one of them (build: false in ${configFile}).`,
      );
    }
    owners.set(key, lb.name);
  }
}

/** Domains of the public zones built for a cloud (src/config/publiczones.ts) */
export function publicZoneDomains(cloud: CloudId): string[] {
  return publicZoneConfigs
    .filter((zone) => zone.build && zone.cloud === cloud)
    .map((zone) => zone.domain);
}

/**
 * Stops the synthesis when a built load balancer uses a public DNS subdomain
 * that has no built public zone of its cloud (src/config/publiczones.ts): the
 * backend stack looks the zone up by name, and the zone is created only by
 * the base stack. Checked only with the cloud's public DNS (dns feature).
 */
export function assertPublicZonesForLoadBalancers(
  cloud: CloudId,
  configFile: string,
  loadBalancers: LoadBalancerHostName[],
  zoneDomains: string[],
): void {
  if (!isFeatureEnabled(cloud, "dns")) return;
  const zones = new Set(zoneDomains.map(normalize));
  for (const lb of loadBalancers) {
    const subdomain = lb.dnsConfig?.subdomain;
    if (!subdomain || zones.has(normalize(subdomain))) continue;
    throw new Error(
      `${cloud}: load balancer "${lb.name}" uses the public zone "${normalize(subdomain)}", which is not ` +
        `built in src/config/publiczones.ts (build: true, cloud: "${cloud}"). Add the zone there, or change ` +
        `dnsConfig.subdomain in ${configFile}.`,
    );
  }
}

/**
 * Stops the synthesis when two clouds have a public zone of the same name:
 * both would get the same NS record in the parent zone.
 */
export function assertUniquePublicZoneNames(
  zones: Array<{ cloud: CloudId; domain: string }>,
): void {
  const owners = new Map<string, CloudId>();
  for (const { cloud, domain } of zones) {
    const key = normalize(domain);
    const owner = owners.get(key);
    if (owner) {
      throw new Error(
        `The public zone "${key}" is used by both ${owner} and ${cloud} (the same NS record in ` +
          `the parent zone). Give each cloud its own PUBLIC_DOMAIN (src/config/shared/<cloud>/common.ts).`,
      );
    }
    owners.set(key, cloud);
  }
}
