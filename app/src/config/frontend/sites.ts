// ---------------------------------------------------------------------------
// Frontend sites (FEAT-05). One entry per public site; each cloud's part of
// the site refers to a static site of that cloud by name (`staticSite`):
// clouds.aws -> src/config/frontend/aws/staticsites.ts,
// clouds.google -> src/config/frontend/google/staticsites.ts.
// clouds.azure -> src/config/frontend/azure/staticsites.ts.
//
// publicName: one name served by every enabled cloud of the site (weighted
// records in the zone of the name, src/stacks/frontend/publicname.ts). Omit it
// for a site that is served under the cloud names only (the default).
// zone: createZone creates the public hosted zone of publicName in AWS (the
// child account of the frontend); delegateFromParent adds its NS records to
// the parent zone (state/<env>/parent-dns.json, see src/config/base/parentdns.ts).
// ---------------------------------------------------------------------------

import { byEnv } from "../environment";

/** Relative weight of a cloud in the public name (equal weights by default) */
export const FRONTEND_DEFAULT_WEIGHT = 1;
/** Health check of a cloud's name: request path */
export const FRONTEND_DEFAULT_HEALTH_PATH = "/";
/** Health check path of a site with the API route: the API's readiness through the entry */
export const FRONTEND_API_HEALTH_PATH = "/api/readyz";
/** Health check: seconds between requests */
export const FRONTEND_DEFAULT_REQUEST_INTERVAL = 30;
/** Health check: consecutive failures before the cloud is taken out */
export const FRONTEND_DEFAULT_FAILURE_THRESHOLD = 3;

export interface FrontendCloudSite {
  /** Name of the static site of this cloud (src/config/frontend/<cloud>/...) */
  staticSite: string;
  /** Relative weight (default: FRONTEND_DEFAULT_WEIGHT) */
  weight?: number;
}

export interface FrontendZoneSettings {
  /** Create the Route 53 public hosted zone of publicName (AWS child account) */
  createZone: boolean;
  /** Add the NS records of that zone to the parent zone (parent-dns.json) */
  delegateFromParent: boolean;
}

/**
 * The API route of a site (API-23, app/docs/ai/feat05_frontend_design.md §16):
 * each cloud's entry (CloudFront, global load balancer, Application Gateway)
 * forwards /api and /api/* to the API of the same cloud, without rewriting
 * the path, and adds the X-Origin-Verify header with ORIGIN_VERIFY_TOKEN
 * (.env.<env>; unset: no header, and the API does not check either).
 */
export interface FrontendApiRouteSettings {
  enabled: boolean;
  /** API host name per cloud (default: api.<PUBLIC_DOMAIN of the cloud>) */
  hostNames?: { aws?: string; google?: string; azure?: string };
}

export interface FrontendSiteSettings {
  /** false: the site is not synthesized and not checked */
  build: boolean;
  /** Logical name of the site */
  name: string;
  /** Terraform address key (default: name). Keeps addresses when renaming */
  key?: string;
  /**
   * Public name served by all enabled clouds of the site (per environment).
   * Requires a certificate on each of those clouds. Undefined: no public name.
   */
  publicName?: string;
  /** Public zone of publicName (required with publicName) */
  zone?: FrontendZoneSettings;
  /** Static sites per cloud. A cloud without an entry does not serve the site */
  clouds: {
    aws?: FrontendCloudSite;
    google?: FrontendCloudSite;
    azure?: FrontendCloudSite;
  };
  /** /api/* to the API of each cloud (default: off) */
  api?: FrontendApiRouteSettings;
  /**
   * Route 53 health check of each cloud's name (defaults above; the path is
   * FRONTEND_API_HEALTH_PATH with the API route, so that a cloud whose API
   * is down leaves the weighted records too)
   */
  healthCheck?: {
    path?: string;
    requestInterval?: number;
    failureThreshold?: number;
  };
}

export const frontendSiteConfigs: FrontendSiteSettings[] = [
  {
    // Example: built. Served by the dedicated static sites of all three clouds
    // (feweb in each src/config/frontend/<cloud>/staticsites.ts). Whether it is
    // created depends on clouds.<cloud> and features.frontend (src/config/commonsettings.ts).
    build: true,
    name: "feweb",
    publicName: byEnv({
      default: undefined,
      dev: "feweb.tohonokai.com",
    }),
    zone: { createZone: true, delegateFromParent: true },
    // /api/* to each cloud's API (api.<PUBLIC_DOMAIN>), health check /api/readyz
    api: { enabled: true },
    clouds: {
      aws: { staticSite: "feweb" },
      google: { staticSite: "feweb" },
      azure: { staticSite: "feweb" },
    },
  },
];
