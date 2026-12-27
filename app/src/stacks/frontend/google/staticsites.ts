/**
 * Google static sites (FEAT-05, feature: src/config/frontend/google/staticsites.ts).
 * Called from src/stacks/frontend/frontendstack.ts. Each built site gets a private Cloud
 * Storage bucket behind a backend bucket (src/constructs/frontend/googlestaticsite.ts).
 * A dedicated site has its own global load balancer; a shared site is served by
 * a shared load balancer (src/config/frontend/google/loadbalancers.ts) with the
 * other sites of that LB. Certificates are Certificate Manager global
 * certificates in a certificate map (src/constructs/certificates/googlemanagedssl.ts).
 * The A records of each host name point to the LB's static IP in the Google
 * public zone that contains it.
 */
import { CertificateManagerCertificateMap } from "@cdktn/provider-google/lib/certificate-manager-certificate-map";
import { DataGoogleDnsManagedZone } from "@cdktn/provider-google/lib/data-google-dns-managed-zone";
import { DataGoogleProject } from "@cdktn/provider-google/lib/data-google-project";
import { DnsRecordSet } from "@cdktn/provider-google/lib/dns-record-set";
import { TerraformOutput } from "cdktn";
import { Construct } from "constructs";

import { googlePublicZoneName } from "../../../shared/publiczonenames";
import { publicZoneDomains } from "../../../shared/hostnames";
import { PROJECT_NAME, PUBLIC_DOMAIN } from "../../../config/shared/google/common";
import {
  GoogleFrontendCertificateSettings,
  GoogleFrontendLbSettings,
  googleFrontendLbConfigs,
} from "../../../config/frontend/google/loadbalancers";
import {
  GoogleStaticSiteSettings,
  googleStaticSiteConfigs,
} from "../../../config/frontend/google/staticsites";
import { frontendSiteConfigs } from "../../../config/frontend/sites";
import { isCloudEnabled, isFeatureEnabled } from "../../../config/features";
import { FrontendDeliveryTargets } from "../../../constructs/frontend/deliverytypes";
import { enabledBuiltSites } from "../enabledsites";
import { API_ROUTE_PATHS, apiRoutesOf } from "../apiroute";
import { createGoogleFrontendArmor } from "./waf";
import { apiResponseHeaders, staticResponseHeaders } from "../securityheaders";
import { createGoogleCertificateMap, createGoogleGlobalCertificate } from "../../../constructs/certificates/googlemanagedssl";
import {
  createGoogleStaticLb,
  createGoogleStaticSiteBucket,
  GoogleStaticLbSite,
  createGoogleApiBackend,
} from "../../../constructs/frontend/googlestaticsite";
import { Providers } from "../../../providers/providers";
import { defaultResourceName, idPart, resourceName } from "../../../utils/naming";

/** Cloud Storage bucket names: at most 63 characters, and no "google" */
const BUCKET_NAME_MAX_LENGTH = 63;

const CONFIG_FILE = "src/config/frontend/google/staticsites.ts";
const LB_CONFIG_FILE = "src/config/frontend/google/loadbalancers.ts";

/** Host name of a site: hostName, or `${name}.${PUBLIC_DOMAIN}` */
const hostNameOf = (site: GoogleStaticSiteSettings): string =>
  (site.hostName ?? `${site.name}.${PUBLIC_DOMAIN}`).toLowerCase();

/** Construct ID part of a site: key ?? name (never a list position) */
const idOf = (site: GoogleStaticSiteSettings): string => idPart(site.key ?? site.name);

/** Lowercase letters, digits and hyphens (URL map path matcher and certificate names) */
const slugOf = (value: string): string => value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");

/** Default bucket name: <PROJECT_NAME>-frontend-<key> (the project ID keeps it unique) */
const defaultBucketName = (key: string): string =>
  `${PROJECT_NAME}-frontend-${slugOf(key)}`.slice(0, BUCKET_NAME_MAX_LENGTH).replace(/-+$/, "");

/** The Google public zone (built, src/config/publiczones.ts) that contains the host name */
function publicZoneOf(siteName: string, hostName: string, configFile: string): string {
  const zone = publicZoneDomains("google")
    .filter((domain) => hostName === domain || hostName.endsWith(`.${domain}`))
    .sort((a, b) => b.length - a.length)[0];
  if (!zone) {
    throw new Error(
      `Google static site "${siteName}" (${configFile}): the host name "${hostName}" is not in a ` +
        `built Google public zone (src/config/publiczones.ts, build: true, cloud: "google"). Add the zone ` +
        `there, or change hostName in ${configFile}.`,
    );
  }
  return zone;
}

/**
 * Stops the synthesis on references and duplicates among the built sites and
 * load balancers: a frontend site (src/config/frontend/sites.ts) must refer to a
 * built Google static site, a dedicated or shared site must refer to a built
 * load balancer, and names, keys and host names must be unique.
 */
function assertGoogleStaticSites(): void {
  const builtLbs = googleFrontendLbConfigs.filter((lb) => lb.build);
  const lbNames = new Set<string>();
  const lbIds = new Set<string>();
  for (const lb of builtLbs) {
    if (lbNames.has(lb.name)) {
      throw new Error(`Google frontend load balancer name "${lb.name}" is used twice (${LB_CONFIG_FILE}).`);
    }
    lbNames.add(lb.name);
    const id = idPart(lb.key ?? lb.name);
    if (lbIds.has(id)) {
      throw new Error(`Google frontend load balancer key "${id}" is used twice (${LB_CONFIG_FILE}).`);
    }
    lbIds.add(id);
  }

  const built = googleStaticSiteConfigs.filter((site) => site.build);
  const names = new Set<string>();
  const ids = new Set<string>();
  const hostNames = new Set<string>();
  const usedLbs = new Set<string>();
  for (const site of built) {
    if (names.has(site.name)) {
      throw new Error(`Google static site name "${site.name}" is used twice (${CONFIG_FILE}).`);
    }
    names.add(site.name);
    const id = idOf(site);
    if (ids.has(id)) {
      throw new Error(`Google static site key "${id}" is used twice (${CONFIG_FILE}).`);
    }
    ids.add(id);

    const host = hostNameOf(site);
    if (hostNames.has(host)) {
      throw new Error(
        `Google static host name "${host}" is used by two built sites (${CONFIG_FILE}).`,
      );
    }
    hostNames.add(host);

    const bucketName = site.names?.bucket ?? defaultBucketName(site.key ?? site.name);
    if (bucketName.length > BUCKET_NAME_MAX_LENGTH || bucketName.includes("google")) {
      throw new Error(
        `Google static site "${site.name}" (${CONFIG_FILE}): bucket name "${bucketName}" is not valid ` +
          `(at most ${BUCKET_NAME_MAX_LENGTH} characters, and it must not contain "google"). Set names.bucket.`,
      );
    }

    if (site.entry.type === "shared") {
      const lbName = site.entry.lbName;
      if (!lbNames.has(lbName)) {
        throw new Error(
          `Google static site "${site.name}" (${CONFIG_FILE}): entry.lbName "${lbName}" is not a built ` +
            `Google frontend load balancer (build: true in ${LB_CONFIG_FILE}).`,
        );
      }
      usedLbs.add(lbName);
    }
  }

  for (const lb of builtLbs) {
    if (!usedLbs.has(lb.name)) {
      console.warn(
        `⚠️  Warning: Google frontend load balancer "${lb.name}" (${LB_CONFIG_FILE}) is built but no built static ` +
          `site uses it (entry: { type: "shared", lbName } in ${CONFIG_FILE}). It is not created.`,
      );
    }
  }

  for (const site of frontendSiteConfigs.filter((s) => s.build)) {
    const ref = site.clouds.google?.staticSite;
    if (ref !== undefined && !names.has(ref)) {
      throw new Error(
        `Frontend site "${site.name}" (src/config/frontend/sites.ts): clouds.google.staticSite "${ref}" ` +
          `is not a built Google static site (build: true in ${CONFIG_FILE}).`,
      );
    }
  }
}

/** A built site with its construct ID part and host name */
interface PlannedSite {
  site: GoogleStaticSiteSettings;
  id: string;
  hostName: string;
}

/** Parameters of one load balancer (dedicated site or shared LB) */
interface LoadBalancerPlan {
  /** Construct ID part of the load balancer (site-<id> or lb-<key>) */
  id: string;
  /** Key for the default resource names */
  key: string;
  names?: GoogleFrontendLbSettings["names"];
  certificate: GoogleFrontendCertificateSettings;
  /** Host names served by the load balancer (certificate entries and DNS authorizations) */
  hostNames: string[];
  /** Cloud DNS zone of a host name (only used with a certificate) */
  zoneOfHost: (hostName: string) => { name: string; project: string };
  /**
   * Public name of the site (in hostNames): its DNS authorization goes to the
   * Route 53 zone with the AWS provider, not to Cloud DNS
   */
  publicName?: { name: string; zoneId: string; provider: Providers["aws"] };
  sites: GoogleStaticLbSite[];
  /** true (shared): host rules route each host name to its site */
  hostRules: boolean;
  labels?: Record<string, string>;
}

/** Certificate map (when enabled) and the global load balancer of a plan */
function createLoadBalancer(
  scope: Construct,
  provider: Providers["google"],
  plan: LoadBalancerPlan,
): { ip: StaticIp } {
  const { id, key, names } = plan;
  let certificateMap: CertificateManagerCertificateMap | undefined;
  if (plan.certificate.enabled) {
    const dnsAuthorizationNames = Object.fromEntries(
      plan.hostNames.map((host) => [
        host,
        defaultResourceName("google", "frontend-dnsauth", `${key}-${slugOf(host)}`),
      ]),
    );
    const dnsZones = Object.fromEntries(
      plan.hostNames
        .filter((host) => host !== plan.publicName?.name)
        .map((host) => [host, plan.zoneOfHost(host)]),
    );
    const certificate = createGoogleGlobalCertificate(scope, provider, {
      name: defaultResourceName("google", "frontend-cert", key),
      id,
      mode: plan.certificate.mode,
      domains: plan.hostNames,
      dnsAuthorizationNames,
      dnsZones,
      route53Zones: plan.publicName
        ? { [plan.publicName.name]: plan.publicName.zoneId }
        : undefined,
      route53Provider: plan.publicName?.provider,
      certificatePath: plan.certificate.certificatePath,
      privateKeyPath: plan.certificate.privateKeyPath,
    });
    certificateMap = createGoogleCertificateMap(scope, provider, {
      id,
      name: resourceName(names?.certificateMap, "google", "frontend-cert-map", key),
      entries: plan.hostNames.map((hostname) => ({
        hostname,
        certificateId: certificate.certificateId,
      })),
    }).map;
  }

  const lb = createGoogleStaticLb(scope, provider, {
    id,
    staticIpName: resourceName(names?.staticIp, "google", "frontend-lb-ip", key),
    urlMapName: resourceName(names?.urlMap, "google", "frontend-urlmap", key),
    httpsProxyName: resourceName(names?.httpsProxy, "google", "frontend-https-proxy", key),
    sslPolicyName: resourceName(names?.sslPolicy, "google", "frontend-ssl-policy", key),
    httpProxyName: resourceName(names?.httpProxy, "google", "frontend-http-proxy", key),
    httpsForwardingRuleName: resourceName(names?.forwardingRule, "google", "frontend-https-fw", key),
    httpForwardingRuleName: resourceName(undefined, "google", "frontend-http-fw", key),
    labels: plan.labels,
    hostRules: plan.hostRules,
    sites: plan.sites,
    certificateMap,
  });
  return { ip: lb.ip };
}

/** Static IP of a load balancer (the only attribute the records and outputs need) */
type StaticIp = { address: string };

/**
 * Creates the built Google static sites. Only with Google enabled; the
 * references and duplicates are checked in every case.
 */
export function createGoogleStaticSites(
  scope: Construct,
  providers: Providers,
  publicNames: Record<string, { name: string; zoneId: string }> = {},
  /** Filled with each site's bucket (frontend delivery) */
  targets?: FrontendDeliveryTargets,
): GoogleSiteEndpoint[] {
  assertGoogleStaticSites();
  const endpoints: GoogleSiteEndpoint[] = [];
  const built = enabledBuiltSites("google", CONFIG_FILE, googleStaticSiteConfigs);
  if (!isCloudEnabled("google")) return endpoints;
  if (built.length === 0) return endpoints;

  const provider = providers.google;
  const dnsEnabled = isFeatureEnabled("google", "dns");
  const projectNumber = new DataGoogleProject(scope, "frontend-google-project", {
    provider,
    projectId: PROJECT_NAME,
  }).number;

  // Public zones of google (features.dns): looked up by name, created by base
  const zones: Record<string, DataGoogleDnsManagedZone> = {};
  const zoneOfDomain = (domain: string) => {
    zones[domain] ??= new DataGoogleDnsManagedZone(scope, `frontend-google-zone-${idPart(domain)}`, {
      provider,
      project: PROJECT_NAME,
      name: googlePublicZoneName(domain),
    });
    return { name: zones[domain].name, project: PROJECT_NAME };
  };

  const plannedOf = (site: GoogleStaticSiteSettings): PlannedSite => {
    const hostName = hostNameOf(site);
    // Records and certificates need the public zone of the host name
    if (dnsEnabled) publicZoneOf(site.name, hostName, CONFIG_FILE);
    return { site, id: idOf(site), hostName };
  };

  // The API route of each site (src/config/frontend/sites.ts api)
  const apiRoutes = apiRoutesOf("google");
  // FEAT-11 §5: one Cloud Armor policy for the /api backend services (the static files take none)
  const armor = createGoogleFrontendArmor(
    scope,
    provider,
    built.some((s) => apiRoutes[s.name] !== undefined),
  );
  // certificate: the site's load balancer has a certificate (HSTS)
  const apiOf = (p: PlannedSite, certificate: boolean): GoogleStaticLbSite["api"] => {
    const route = apiRoutes[p.site.name];
    if (!route) return undefined;
    const key = p.site.key ?? p.site.name;
    const backendService = createGoogleApiBackend(scope, provider, {
      id: p.id,
      negName: defaultResourceName("google", "frontend-api-neg", key),
      backendServiceName: defaultResourceName("google", "frontend-api-backend", key),
      hostName: route.hostName,
      headers: route.headers,
      responseHeaders: apiResponseHeaders({ certificate }),
      securityPolicy: armor?.id,
    });
    return { backendService, paths: API_ROUTE_PATHS };
  };

  /** Bucket and backend bucket of a site (certificate: see apiOf) */
  const createSiteBucket = (p: PlannedSite, certificate: boolean) => {
    const key = p.site.key ?? p.site.name;
    return createGoogleStaticSiteBucket(scope, provider, {
      id: p.id,
      bucketName: p.site.names?.bucket ?? defaultBucketName(key),
      location: p.site.location,
      forceDestroy: p.site.forceDestroy,
      projectNumber,
      backendBucketName: resourceName(p.site.names?.backendBucket, "google", "frontend-backend-bucket", key),
      enableCdn: p.site.enableCdn ?? false,
      mainPageSuffix: p.site.website?.mainPageSuffix ?? "index.html",
      notFoundPage: p.site.website?.notFoundPage ?? (p.site.spaFallback ? "index.html" : undefined),
      labels: p.site.labels,
      responseHeaders: staticResponseHeaders({ certificate }),
    });
  };

  /** Records (features.dns) and outputs of a site, once its load balancer exists */
  const siteOutputs = (
    p: PlannedSite,
    bucket: { name: string },
    backendBucket: { name: string },
    ip: StaticIp,
  ) => {
    if (dnsEnabled) {
      const zone = zoneOfDomain(publicZoneOf(p.site.name, p.hostName, CONFIG_FILE));
      new DnsRecordSet(scope, `google-static-${p.id}-record-a`, {
        provider,
        project: zone.project,
        managedZone: zone.name,
        name: `${p.hostName}.`,
        type: "A",
        ttl: 300,
        rrdatas: [ip.address],
      });
    }
    if (targets) targets.google[p.site.name] = { bucketName: bucket.name };
    new TerraformOutput(scope, `google-static-${p.id}-bucket-name`, { value: bucket.name });
    new TerraformOutput(scope, `google-static-${p.id}-backend-bucket-name`, {
      value: backendBucket.name,
    });
    new TerraformOutput(scope, `google-static-${p.id}-lb-ip`, { value: ip.address });
  };

  // Dedicated: one load balancer per site
  for (const site of built) {
    if (site.entry.type !== "dedicated") continue;
    const p = plannedOf(site);
    const certificate = site.entry.certificateConfig;
    if (certificate.enabled && !dnsEnabled) {
      throw new Error(
        `Google static site "${site.name}" (${CONFIG_FILE}) has a certificate, which needs the Google ` +
          `public zone of hostName "${p.hostName}". The base stack creates that zone only when ` +
          `clouds.google.features.dns is enabled (src/config/commonsettings.ts). Enable features.dns for google, ` +
          `or set certificateConfig.enabled to false in ${CONFIG_FILE}.`,
      );
    }
    // Public name: a dedicated load balancer serves it by its default route,
    // and its certificate entry (certificate map) selects the certificate
    const publicName = publicNames[site.name];
    if (publicName && !certificate.enabled) {
      throw new Error(
        `Google static site "${site.name}" (${CONFIG_FILE}) has a public name, which needs a certificate ` +
          `(certificateConfig.enabled: true).`,
      );
    }
    const bucket = createSiteBucket(p, certificate.enabled);
    const key = site.key ?? site.name;
    const lb = createLoadBalancer(scope, provider, {
      id: `site-${p.id}`,
      key,
      certificate,
      hostNames: publicName ? [p.hostName, publicName.name] : [p.hostName],
      zoneOfHost: (host) => zoneOfDomain(publicZoneOf(site.name, host, CONFIG_FILE)),
      publicName: publicName ? { ...publicName, provider: providers.aws } : undefined,
      sites: [
        {
          key: slugOf(key),
          hostName: p.hostName,
          backendBucket: bucket.backendBucket,
          api: apiOf(p, certificate.enabled),
        },
      ],
      hostRules: false,
    });
    siteOutputs(p, bucket.bucket, bucket.backendBucket, lb.ip);
    endpoints.push({
      site: site.name,
      hostName: p.hostName,
      address: lb.ip.address,
      certificate: certificate.enabled,
    });
  }

  // Shared: one load balancer for all the sites that refer to it
  for (const lbSettings of googleFrontendLbConfigs.filter((lb) => lb.build)) {
    const sites = built
      .filter((s) => s.entry.type === "shared" && s.entry.lbName === lbSettings.name)
      .map(plannedOf)
      .sort((a, b) => a.site.name.localeCompare(b.site.name));
    // No built site uses it: nothing is created (warned at validation)
    if (sites.length === 0) continue;
    const certificate = lbSettings.certificateConfig;
    if (certificate.enabled && !dnsEnabled) {
      throw new Error(
        `Google frontend load balancer "${lbSettings.name}" (${LB_CONFIG_FILE}) has a certificate, which needs ` +
          `the Google public zones (clouds.google.features.dns in src/config/commonsettings.ts). Enable features.dns ` +
          `for google, or set certificateConfig.enabled to false in ${LB_CONFIG_FILE}.`,
      );
    }
    if (sites.some((p) => publicNames[p.site.name])) {
      throw new Error(
        `Google frontend load balancer "${lbSettings.name}" (${LB_CONFIG_FILE}) serves a site with a public name, ` +
          `which is supported only on a dedicated load balancer (entry: { type: "dedicated" } in ${CONFIG_FILE}).`,
      );
    }
    const buckets = sites.map((p) => createSiteBucket(p, certificate.enabled));
    const lbKey = lbSettings.key ?? lbSettings.name;
    const lb = createLoadBalancer(scope, provider, {
      id: `lb-${idPart(lbKey)}`,
      key: lbKey,
      names: lbSettings.names,
      certificate,
      hostNames: sites.map((p) => p.hostName),
      zoneOfHost: (host) => zoneOfDomain(publicZoneOf(lbSettings.name, host, LB_CONFIG_FILE)),
      sites: sites.map((p, i) => ({
        key: slugOf(p.site.key ?? p.site.name),
        hostName: p.hostName,
        backendBucket: buckets[i].backendBucket,
        api: apiOf(p, certificate.enabled),
      })),
      hostRules: true,
      labels: lbSettings.labels,
    });
    sites.forEach((p, i) => siteOutputs(p, buckets[i].bucket, buckets[i].backendBucket, lb.ip));
  }
  return endpoints;
}

/** Endpoint of a dedicated Google static site (global LB IP), for the weighted records of its public name */
export interface GoogleSiteEndpoint {
  site: string;
  hostName: string;
  address: string;
  /** The load balancer has a certificate (SSL expiry monitoring) */
  certificate: boolean;
}
