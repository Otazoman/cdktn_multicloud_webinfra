// ---------------------------------------------------------------------------
// Cross-cloud: the public name of a frontend site (FEAT-05 PR5,
// src/config/frontend/sites.ts). One name is served by every enabled cloud of a
// site through weighted records in one Route 53 public zone (the child AWS
// account of the frontend), with one Route 53 health check per cloud.
//
// Called from src/stacks/frontend/frontendstack.ts: the zone is created first (the
// certificates validate in it), the clouds' static sites are created with the
// zone, and the weighted records come last (they need the clouds' endpoints).
// ---------------------------------------------------------------------------

import { Route53HealthCheck } from "@cdktn/provider-aws/lib/route53-health-check";
import { Route53Record } from "@cdktn/provider-aws/lib/route53-record";
import { Route53Zone } from "@cdktn/provider-aws/lib/route53-zone";
import { Construct } from "constructs";

import { awsStaticSiteConfigs } from "../../config/frontend/aws/staticsites";
import { googleStaticSiteConfigs } from "../../config/frontend/google/staticsites";
import { azureStaticSiteConfigs } from "../../config/frontend/azure/staticsites";
import {
  FRONTEND_API_HEALTH_PATH,
  FRONTEND_DEFAULT_FAILURE_THRESHOLD,
  FRONTEND_DEFAULT_HEALTH_PATH,
  FRONTEND_DEFAULT_REQUEST_INTERVAL,
  FRONTEND_DEFAULT_WEIGHT,
  FrontendSiteSettings,
  frontendSiteConfigs,
} from "../../config/frontend/sites";
import { isFeatureEnabled } from "../../config/features";
import { PARENT_NS_TTL } from "../../config/base/parentdns";
import { parentDnsFile, parentDnsSettings } from "../../loaders/parentdns";
import { createAwsRoute53HealthCheck } from "../../constructs/observability/awshealthcheck";
import { createAwsNsDelegation } from "../../constructs/dns/delegation/awsnsdelegation";
import { Providers } from "../../providers/providers";
import { idPart } from "../../utils/naming";

const CONFIG_FILE = "src/config/frontend/sites.ts";
/** Route 53 record TTL of the weighted records (seconds) */
const PUBLIC_NAME_TTL = 60;

/** The frontend clouds of a site (order of the weighted records) */
const CLOUDS = ["aws", "google", "azure"] as const;
export type FrontendCloud = (typeof CLOUDS)[number];

/** What a cloud's part of the site provides to the public name */
export interface FrontendCloudEndpoint {
  cloud: FrontendCloud;
  /** Static site of the cloud (clouds.<cloud>.staticSite of the frontend site) */
  site: string;
  /** The cloud's own host name (health check target, certificate name) */
  hostName: string;
  /** Alias target (AWS: CloudFront domain) or the IP address (Google, Azure) */
  target: { kind: "alias"; dnsName: string; hostedZoneId: string } | { kind: "ip"; address: string };
}

/** A built site with a public name, checked and ready for the zone */
export interface FrontendPublicNameSpec {
  site: FrontendSiteSettings;
  name: string;
  /** Clouds that serve the name (their weights and health checks) */
  clouds: Array<{ cloud: FrontendCloud; weight: number }>;
  healthPath: string;
  requestInterval: number;
  failureThreshold: number;
  createZone: boolean;
  delegateFromParent: boolean;
}

/** The public zone created for a spec (AWS child account) */
export interface FrontendPublicZone {
  spec: FrontendPublicNameSpec;
  zone: Route53Zone;
}

/** The static site of a cloud part of a site (config arrays), if built */
function builtCloudSite(cloud: FrontendCloud, staticSite: string): boolean {
  const built = (cloud === "aws" ? awsStaticSiteConfigs : cloud === "google" ? googleStaticSiteConfigs : azureStaticSiteConfigs)
    .filter((s) => s.build);
  return built.some((s) => s.name === staticSite);
}

/**
 * The built sites with a publicName, checked at synthesis. Errors name the
 * site and the field to change.
 */
export function frontendPublicNameSpecs(): FrontendPublicNameSpec[] {
  const specs: FrontendPublicNameSpec[] = [];
  for (const site of frontendSiteConfigs.filter((s) => s.build && s.publicName !== undefined)) {
    const label = `Frontend site "${site.name}" (${CONFIG_FILE})`;
    const name = (site.publicName ?? "").toLowerCase();
    if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(name)) {
      throw new Error(`${label}: publicName "${site.publicName}" is not a valid DNS name.`);
    }
    if (!site.zone) {
      throw new Error(`${label}: publicName needs zone: { createZone, delegateFromParent }.`);
    }
    if (!site.zone.createZone) {
      throw new Error(
        `${label}: zone.createZone must be true. A public zone that already exists is not supported yet ` +
          `(FEAT-05 §12).`,
      );
    }
    if (!CLOUDS.some((cloud) => site.clouds[cloud])) {
      throw new Error(`${label}: publicName needs at least one cloud in clouds.`);
    }
    const clouds = CLOUDS.flatMap((cloud) => {
      const part = site.clouds[cloud];
      if (!part) return [];
      // A cloud that is disabled, or whose frontend feature is off, serves no
      // part of the name: a warning, not an error (src/config/commonsettings.ts)
      if (!isFeatureEnabled(cloud, "frontend")) {
        console.warn(
          `⚠️  Warning: ${label}: clouds.${cloud} is off or its features.frontend is off ` +
            `(src/config/commonsettings.ts), so publicName "${name}" is not served by ${cloud}.`,
        );
        return [];
      }
      if (!builtCloudSite(cloud, part.staticSite)) {
        throw new Error(
          `${label}: clouds.${cloud}.staticSite "${part.staticSite}" is not a built ${cloud} static site.`,
        );
      }
      return [{ cloud, weight: part.weight ?? FRONTEND_DEFAULT_WEIGHT }];
    });
    if (clouds.length === 0) {
      // Not an error: the name is not created (no zone, records or monitoring),
      // like a frontend site of a cloud whose frontend feature is off
      console.warn(
        `⚠️  Warning: ${label}: no enabled cloud serves publicName "${name}" (enable a cloud and its ` +
          `features.frontend in src/config/commonsettings.ts). The name is not created.`,
      );
      continue;
    }
    for (const { weight } of clouds) {
      if (!Number.isInteger(weight) || weight < 0 || weight > 255) {
        throw new Error(`${label}: weight must be an integer from 0 to 255 (Route 53).`);
      }
    }
    specs.push({
      site,
      name,
      clouds,
      healthPath:
        site.healthCheck?.path ??
        (site.api?.enabled ? FRONTEND_API_HEALTH_PATH : FRONTEND_DEFAULT_HEALTH_PATH),
      requestInterval: site.healthCheck?.requestInterval ?? FRONTEND_DEFAULT_REQUEST_INTERVAL,
      failureThreshold: site.healthCheck?.failureThreshold ?? FRONTEND_DEFAULT_FAILURE_THRESHOLD,
      createZone: site.zone.createZone,
      delegateFromParent: site.zone.delegateFromParent,
    });
  }

  const names = new Set<string>();
  for (const spec of specs) {
    if (names.has(spec.name)) {
      throw new Error(`Frontend publicName "${spec.name}" is used by two sites (${CONFIG_FILE}).`);
    }
    names.add(spec.name);
  }
  return specs;
}

/**
 * Creates the public zone of each spec in the AWS child account and, with
 * delegateFromParent, its NS records in the parent zone. Without
 * state/<env>/parent-dns.json the NS records are registered by hand (as for
 * the base stack) and a warning is printed.
 */
export function createFrontendPublicZones(
  scope: Construct,
  providers: Providers,
  specs: FrontendPublicNameSpec[],
): FrontendPublicZone[] {
  if (specs.length === 0) return [];
  const zones = specs.map((spec) => {
    const zone = new Route53Zone(scope, `frontend-public-zone-${idPart(spec.name)}`, {
      provider: providers.aws,
      name: spec.name,
      comment: `Frontend public name of ${spec.site.name} (ManagedBy: CDKTN)`,
    });
    return { spec, zone };
  });

  const parent = parentDnsSettings();
  const parentProvider = providers.awsParentDns();
  for (const { spec, zone } of zones) {
    if (!spec.delegateFromParent) continue;
    if (!parent || !parentProvider) {
      console.warn(
        `⚠️  ${parentDnsFile()} not found: register the NS records of ${spec.name} in the parent zone by hand.`,
      );
      continue;
    }
    createAwsNsDelegation(scope, parentProvider, {
      domain: spec.name,
      parentZoneId: parent.hostedZoneId,
      nameServers: zone.nameServers,
      ttl: PARENT_NS_TTL,
    });
  }
  return zones;
}

/**
 * The clouds' static sites as endpoints of the weighted records: AWS by its
 * CloudFront alias, Google and Azure by their public IP address.
 */
export function frontendCloudEndpoints(outputs: {
  aws: Array<{ site: string; hostName: string; dnsName: string; hostedZoneId: string }>;
  google: Array<{ site: string; hostName: string; address: string }>;
  azure: Array<{ site: string; hostName: string; address: string }>;
}): FrontendCloudEndpoint[] {
  return [
    ...outputs.aws.map((e) => ({
      cloud: "aws" as const,
      site: e.site,
      hostName: e.hostName,
      target: { kind: "alias" as const, dnsName: e.dnsName, hostedZoneId: e.hostedZoneId },
    })),
    ...outputs.google.map((e) => ({
      cloud: "google" as const,
      site: e.site,
      hostName: e.hostName,
      target: { kind: "ip" as const, address: e.address },
    })),
    ...outputs.azure.map((e) => ({
      cloud: "azure" as const,
      site: e.site,
      hostName: e.hostName,
      target: { kind: "ip" as const, address: e.address },
    })),
  ];
}

/**
 * The public zones' inputs per cloud: the public name and its zone ID, keyed
 * by the cloud's static site name (clouds.<cloud>.staticSite). The frontends
 * add the name to the certificate and the CloudFront / load balancer.
 */
export function publicNamesByCloud(
  zones: FrontendPublicZone[],
): Record<FrontendCloud, Record<string, { name: string; zoneId: string }>> {
  const result: Record<FrontendCloud, Record<string, { name: string; zoneId: string }>> = {
    aws: {},
    google: {},
    azure: {},
  };
  for (const { spec, zone } of zones) {
    for (const { cloud } of spec.clouds) {
      const staticSite = spec.site.clouds[cloud]?.staticSite;
      if (staticSite !== undefined) {
        result[cloud][staticSite] = { name: spec.name, zoneId: zone.zoneId };
      }
    }
  }
  return result;
}

/**
 * Health check and weighted A (or alias) record per cloud of a public name.
 * Each record has its own set identifier (the cloud), weight and health check.
 * Returns the health checks by cloud (monitoring of the API through the entry).
 */
export function createFrontendPublicRecords(
  scope: Construct,
  providers: Providers,
  zone: FrontendPublicZone,
  endpoints: FrontendCloudEndpoint[],
): Partial<Record<FrontendCloud, Route53HealthCheck>> {
  const { spec } = zone;
  const healthChecks: Partial<Record<FrontendCloud, Route53HealthCheck>> = {};
  // A cloud without an endpoint is disabled (src/config/commonsettings.ts): it is
  // not in the weighted set. The built static sites were checked at synthesis.
  const served = spec.clouds.filter(({ cloud }) =>
    endpoints.some((e) => e.cloud === cloud && e.site === spec.site.clouds[cloud]?.staticSite),
  );
  if (served.length === 0) {
    throw new Error(
      `Frontend publicName "${spec.name}": no enabled cloud serves it (enable a cloud of ${CONFIG_FILE}).`,
    );
  }
  for (const { cloud, weight } of served) {
    const staticSite = spec.site.clouds[cloud]?.staticSite;
    const endpoint = endpoints.find((e) => e.cloud === cloud && e.site === staticSite);
    if (!endpoint) continue;
    const healthCheck = createAwsRoute53HealthCheck(scope, providers.aws, {
      key: `frontend-${idPart(spec.name)}-${cloud}`,
      name: `${spec.name} ${cloud}`,
      fqdn: endpoint.hostName,
      https: true,
      resourcePath: spec.healthPath,
      requestInterval: spec.requestInterval,
      failureThreshold: spec.failureThreshold,
    });
    healthChecks[cloud] = healthCheck;
    const id = `frontend-public-${idPart(spec.name)}-${cloud}`;
    const common = {
      provider: providers.aws,
      zoneId: zone.zone.zoneId,
      name: spec.name,
      setIdentifier: cloud,
      healthCheckId: healthCheck.id,
    };
    if (endpoint.target.kind === "alias") {
      new Route53Record(scope, id, {
        ...common,
        type: "A",
        weightedRoutingPolicy: { weight },
        alias: {
          name: endpoint.target.dnsName,
          zoneId: endpoint.target.hostedZoneId,
          evaluateTargetHealth: false,
        },
      });
    } else {
      new Route53Record(scope, id, {
        ...common,
        type: "A",
        ttl: PUBLIC_NAME_TTL,
        weightedRoutingPolicy: { weight },
        records: [endpoint.target.address],
      });
    }
  }
  return healthChecks;
}
