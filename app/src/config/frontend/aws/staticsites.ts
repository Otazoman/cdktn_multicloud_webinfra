// ---------------------------------------------------------------------------
// AWS static sites (FEAT-05): one entry per site = one private S3 bucket
// served by one CloudFront distribution (OAC). Referenced by name from
// src/config/frontend/sites.ts (clouds.aws.staticSite).
// ---------------------------------------------------------------------------

import { byEnv } from "../../environment";

export interface AwsStaticSiteSettings {
  /** false: the site is not synthesized and not checked */
  build: boolean;
  /** Logical name; referenced from src/config/frontend/sites.ts */
  name: string;
  /** Terraform address key (default: name). Keeps addresses when renaming */
  key?: string;
  /** Resource names (default: <PROJECT_NAME>-aws-<type>[-<key>]). S3 bucket names are globally unique */
  names?: {
    bucket?: string;
    distribution?: string;
    originAccessControl?: string;
  };
  /** Name the site is served under (default: `${name}.${PUBLIC_DOMAIN}`, PUBLIC_DOMAIN of src/config/shared/aws/common.ts) */
  hostName?: string;
  /** Certificate for hostName (us-east-1, the CloudFront certificate region) */
  certificateConfig: {
    enabled: boolean;
    /** AWS_MANAGED: ACM requests it (DNS validation). IMPORT: files below */
    mode: "AWS_MANAGED" | "IMPORT";
    /** IMPORT: certificate file paths */
    certificatePath?: string;
    privateKeyPath?: string;
    certificateChainPath?: string;
  };
  cloudfront?: {
    /** Edge locations (default: PriceClass_200) */
    priceClass?: "PriceClass_All" | "PriceClass_200" | "PriceClass_100";
    /** Default: index.html */
    defaultRootObject?: string;
    /** true: 403 and 404 answers are replaced with /index.html (200), for single page apps */
    spaFallback?: boolean;
  };
  /** true: the bucket's objects are deleted with it on destroy (default: false) */
  forceDestroy: boolean;
  tags?: Record<string, string>;
}

export const awsStaticSiteConfigs: AwsStaticSiteSettings[] = [
  {
    // Example: built. Requires a built AWS public zone that contains the host
    // name (src/config/publiczones.ts), clouds.aws enabled and features.dns (the
    // certificate). See docs/configuration/frontend.md.
    build: true,
    name: "feweb",
    names: {},
    certificateConfig: {
      enabled: true,
      mode: "AWS_MANAGED",
    },
    cloudfront: {
      priceClass: "PriceClass_200",
      defaultRootObject: "index.html",
      spaFallback: false,
    },
    // Destroy with objects in dev only; other environments keep the bucket
    // contents (the destroy then fails until the bucket is emptied)
    forceDestroy: byEnv({ dev: true, stg: false, prod: false }),
  },
];
