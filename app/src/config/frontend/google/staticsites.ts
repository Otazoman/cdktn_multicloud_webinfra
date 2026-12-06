// ---------------------------------------------------------------------------
// Google static sites (FEAT-05): one entry per site = one private Cloud
// Storage bucket served through a backend bucket of a global external
// Application Load Balancer. Referenced by name from src/config/frontend/sites.ts
// (clouds.google.staticSite).
// ---------------------------------------------------------------------------

import { byEnv } from "../../environment";
import { GoogleFrontendCertificateSettings } from "./loadbalancers";

export interface GoogleStaticSiteSettings {
  /** false: the site is not synthesized and not checked */
  build: boolean;
  /** Logical name; referenced from src/config/frontend/sites.ts */
  name: string;
  /** Terraform address key (default: name). Keeps addresses when renaming */
  key?: string;
  /**
   * Resource names. Default bucket name: <PROJECT_NAME>-frontend-<key>
   * (GCS bucket names are global, so the project ID is the prefix; a name
   * must not contain "google"). Set names.bucket when the default is taken.
   */
  names?: {
    bucket?: string;
    backendBucket?: string;
  };
  /** Name the site is served under (default: `${name}.${PUBLIC_DOMAIN}`, PUBLIC_DOMAIN of src/config/shared/google/common.ts) */
  hostName?: string;
  /** Bucket location, e.g. "ASIA-NORTHEAST1" */
  location: string;
  /**
   * dedicated: the site has its own load balancer (certificateConfig applies to
   * hostName). shared: the site is served by the shared load balancer lbName
   * (src/config/frontend/google/loadbalancers.ts) with its certificate.
   */
  entry:
    | { type: "dedicated"; certificateConfig: GoogleFrontendCertificateSettings }
    | { type: "shared"; lbName: string };
  /** Bucket website settings (defaults: mainPageSuffix "index.html") */
  website?: {
    mainPageSuffix?: string;
    notFoundPage?: string;
  };
  /**
   * true: the bucket's notFoundPage is index.html (single page apps). Whether the
   * load balancer returns it for backend buckets is not confirmed by the docs
   * yet (src/constructs/frontend/googlestaticsite.ts).
   */
  spaFallback?: boolean;
  /** Cloud CDN on the backend bucket (default: false) */
  enableCdn?: boolean;
  /** true: the bucket's objects are deleted with it on destroy (default: false) */
  forceDestroy: boolean;
  /** Labels of the bucket */
  labels?: Record<string, string>;
}

export const googleStaticSiteConfigs: GoogleStaticSiteSettings[] = [
  {
    // Example: built. Requires a built Google public zone that contains the
    // host name (src/config/publiczones.ts), clouds.google enabled with
    // features.dns (the certificate). See docs/configuration/frontend.md.
    build: true,
    name: "feweb",
    names: {},
    location: "ASIA-NORTHEAST1",
    entry: {
      type: "dedicated",
      certificateConfig: {
        enabled: true,
        mode: "CERTIFICATE_MANAGER",
      },
    },
    spaFallback: false,
    enableCdn: false,
    // Destroy with objects in dev only; other environments keep the bucket
    // contents (the destroy then fails until the bucket is emptied)
    forceDestroy: byEnv({ dev: true, stg: false, prod: false }),
  },
];
