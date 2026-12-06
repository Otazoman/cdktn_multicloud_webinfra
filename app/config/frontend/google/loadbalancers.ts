// ---------------------------------------------------------------------------
// Google shared global load balancers (FEAT-05). One entry = one global
// external Application Load Balancer that several static sites (Cloud
// Storage buckets, config/frontend/google/staticsites.ts) can share with
// `entry: { type: "shared", lbName }`. Its static IP and URL map host the
// sites by host name. Global LBs are separate from the backend's regional LBs
// (config/shared/google/cloudloadbalancing.ts), which are never shared.
// ---------------------------------------------------------------------------

/**
 * Certificate of a load balancer (HTTPS on 443) or of a dedicated static site.
 * enabled: false serves HTTP on 80 only (no certificate, no DNS authorization).
 */
export interface GoogleFrontendCertificateSettings {
  enabled: boolean;
  /**
   * CERTIFICATE_MANAGER: Google issues and renews a Google-managed certificate
   * (Certificate Manager, DNS authorization; needs features.dns of google).
   * IMPORT: uploads certificatePath / privateKeyPath (not renewed by Google).
   */
  mode: "CERTIFICATE_MANAGER" | "IMPORT";
  /** IMPORT: PEM certificate file (the chain included) */
  certificatePath?: string;
  /** IMPORT: PEM private key file */
  privateKeyPath?: string;
}

export interface GoogleFrontendLbSettings {
  /** false: the load balancer is not synthesized and not checked */
  build: boolean;
  /** Logical name; referenced from config/frontend/google/staticsites.ts (lbName) */
  name: string;
  /** Terraform address key (default: name). Keeps addresses when renaming */
  key?: string;
  /**
   * Resource names (default: <PROJECT_NAME>-google-<type>-<key>). The
   * certificate and its DNS authorizations are named from the key.
   */
  names?: {
    staticIp?: string;
    urlMap?: string;
    httpsProxy?: string;
    httpProxy?: string;
    forwardingRule?: string;
    certificateMap?: string;
  };
  /**
   * Certificate for the host names of the sites that share this load balancer.
   * CERTIFICATE_MANAGER: one managed certificate with every site host name.
   * IMPORT: one certificate file pair that must cover every site host name.
   */
  certificateConfig: GoogleFrontendCertificateSettings;
  /** Labels of the static IP */
  labels?: Record<string, string>;
}

export const googleFrontendLbConfigs: GoogleFrontendLbSettings[] = [
  {
    // Example only: not built. A built shared load balancer needs a built site
    // with entry: { type: "shared", lbName: "frontend-shared" } (none in the examples)
    build: false,
    name: "frontend-shared",
    names: {},
    certificateConfig: {
      enabled: true,
      mode: "CERTIFICATE_MANAGER",
    },
  },
];
