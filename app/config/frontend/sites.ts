// ---------------------------------------------------------------------------
// Frontend sites (FEAT-05). One entry per public site; each cloud's part of
// the site refers to a static site of that cloud by name (`staticSite`):
// clouds.aws -> config/frontend/aws/staticsites.ts,
// clouds.google -> config/frontend/google/staticsites.ts.
// clouds.azure -> config/frontend/azure/staticsites.ts.
//
// Public name and zone (publicName, zone) are not part of this file yet: they
// are added with the public name (FEAT-05 PR5).
// ---------------------------------------------------------------------------

/** Relative weight of a cloud in the public name (equal weights by default) */
export const FRONTEND_DEFAULT_WEIGHT = 1;
/** Health check of a cloud's name: request path */
export const FRONTEND_DEFAULT_HEALTH_PATH = "/";
/** Health check: seconds between requests */
export const FRONTEND_DEFAULT_REQUEST_INTERVAL = 30;
/** Health check: consecutive failures before the cloud is taken out */
export const FRONTEND_DEFAULT_FAILURE_THRESHOLD = 3;

export interface FrontendCloudSite {
  /** Name of the static site of this cloud (config/frontend/<cloud>/...) */
  staticSite: string;
  /** Relative weight (default: FRONTEND_DEFAULT_WEIGHT) */
  weight?: number;
}

export interface FrontendSiteSettings {
  /** false: the site is not synthesized and not checked */
  build: boolean;
  /** Logical name of the site */
  name: string;
  /** Terraform address key (default: name). Keeps addresses when renaming */
  key?: string;
  /** Static sites per cloud. A cloud without an entry does not serve the site */
  clouds: {
    aws?: FrontendCloudSite;
    google?: FrontendCloudSite;
    azure?: FrontendCloudSite;
  };
  /** Route 53 health check of each cloud's name (defaults above) */
  healthCheck?: {
    path?: string;
    requestInterval?: number;
    failureThreshold?: number;
  };
}

export const frontendSiteConfigs: FrontendSiteSettings[] = [
  {
    // Example only: not built. Set build: true together with
    // config/frontend/aws/staticsites.ts (feweb, build: true).
    build: false,
    name: "feweb",
    clouds: {
      aws: { staticSite: "feweb" },
    },
  },
];
