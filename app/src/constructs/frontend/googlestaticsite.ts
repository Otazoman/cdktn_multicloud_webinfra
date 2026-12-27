import { ComputeBackendBucket } from "@cdktn/provider-google/lib/compute-backend-bucket";
import { ComputeBackendService } from "@cdktn/provider-google/lib/compute-backend-service";
import { ComputeGlobalNetworkEndpoint } from "@cdktn/provider-google/lib/compute-global-network-endpoint";
import { ComputeGlobalNetworkEndpointGroup } from "@cdktn/provider-google/lib/compute-global-network-endpoint-group";
import { ComputeGlobalAddress } from "@cdktn/provider-google/lib/compute-global-address";
import { ComputeGlobalForwardingRule } from "@cdktn/provider-google/lib/compute-global-forwarding-rule";
import { ComputeSslPolicy } from "@cdktn/provider-google/lib/compute-ssl-policy";
import { ComputeTargetHttpProxy } from "@cdktn/provider-google/lib/compute-target-http-proxy";
import { ComputeTargetHttpsProxy } from "@cdktn/provider-google/lib/compute-target-https-proxy";
import { ComputeUrlMap } from "@cdktn/provider-google/lib/compute-url-map";
import { CertificateManagerCertificateMap } from "@cdktn/provider-google/lib/certificate-manager-certificate-map";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { StorageBucket } from "@cdktn/provider-google/lib/storage-bucket";
import { StorageBucketIamMember } from "@cdktn/provider-google/lib/storage-bucket-iam-member";
import { Construct } from "constructs";

import { addTerraformDependency } from "../../utils/terraformdependency";

/** Service agent of the external Application Load Balancer (reads private buckets) */
export const LB_SERVICE_AGENT_DOMAIN = "https-lb.iam.gserviceaccount.com";
/** Read-only role that the load balancer needs on a private bucket */
export const LB_BUCKET_ROLE = "roles/storage.objectViewer";

export interface GoogleStaticSiteBucketParams {
  /** Construct ID part (idPart(key ?? name)) */
  id: string;
  /** Bucket name (globally unique) */
  bucketName: string;
  location: string;
  forceDestroy: boolean;
  /** Project number: names the load balancer's service agent */
  projectNumber: string;
  /** Name of the backend bucket */
  backendBucketName: string;
  enableCdn: boolean;
  mainPageSuffix: string;
  notFoundPage?: string;
  labels?: Record<string, string>;
  /** Security response headers of the bucket's answers (customResponseHeaders); unset: none */
  responseHeaders?: { name: string; value: string }[];
}

/**
 * Private Cloud Storage bucket behind a backend bucket. Public access is
 * prevented (no allUsers grant); the load balancer reads the bucket with its
 * service agent service-<project number>@https-lb.iam.gserviceaccount.com,
 * which has the Storage Object Viewer role (read only). Source: Google Cloud
 * docs "External Application Load Balancer backend buckets" (private buckets).
 */
export function createGoogleStaticSiteBucket(
  scope: Construct,
  provider: GoogleProvider,
  params: GoogleStaticSiteBucketParams,
) {
  const prefix = `google-static-${params.id}`;

  const bucket = new StorageBucket(scope, `${prefix}-bucket`, {
    provider,
    name: params.bucketName,
    location: params.location,
    forceDestroy: params.forceDestroy,
    uniformBucketLevelAccess: true,
    publicAccessPrevention: "enforced",
    website: {
      mainPageSuffix: params.mainPageSuffix,
      notFoundPage: params.notFoundPage,
    },
    labels: { managed_by: "cdktn", ...params.labels },
  });

  const backendBucket = new ComputeBackendBucket(scope, `${prefix}-backend-bucket`, {
    provider,
    name: params.backendBucketName,
    bucketName: bucket.name,
    enableCdn: params.enableCdn,
    customResponseHeaders: customResponseHeadersOf(params.responseHeaders),
  });

  // The service agent exists only after a backend bucket is created: bind after it
  const readBinding = new StorageBucketIamMember(scope, `${prefix}-bucket-lb-read`, {
    provider,
    bucket: bucket.name,
    role: LB_BUCKET_ROLE,
    member: `serviceAccount:service-${params.projectNumber}@${LB_SERVICE_AGENT_DOMAIN}`,
  });
  addTerraformDependency(readBinding, backendBucket);

  return { bucket, backendBucket };
}

export interface GoogleApiBackendParams {
  /** Construct ID part (the site's) */
  id: string;
  /** Names of the internet NEG and the backend service */
  negName: string;
  backendServiceName: string;
  /** API host name (HTTPS on 443); also sent as the Host header */
  hostName: string;
  /** Headers added to the forwarded requests */
  headers: { name: string; value: string }[];
  /** Headers added to the API's answers (customResponseHeaders); unset: none */
  responseHeaders?: { name: string; value: string }[];
  /** Cloud Armor policy (global, FEAT-11 §5) and its request logs; unset: none */
  securityPolicy?: string;
}

/** "Name: value" strings of customResponseHeaders; undefined when there are none */
function customResponseHeadersOf(
  headers: { name: string; value: string }[] | undefined,
): string[] | undefined {
  return headers && headers.length > 0 ? headers.map((h) => `${h.name}: ${h.value}`) : undefined;
}

/**
 * Backend service of the API route: a global internet NEG with the API's
 * host name (HTTPS, 443). The Host header is replaced with the API's host
 * name, and `headers` are added (custom request headers of the backend
 * service). Global internet NEGs take no load balancer health check.
 */
export function createGoogleApiBackend(
  scope: Construct,
  provider: GoogleProvider,
  params: GoogleApiBackendParams,
): ComputeBackendService {
  const prefix = `google-static-${params.id}-api`;
  const neg = new ComputeGlobalNetworkEndpointGroup(scope, `${prefix}-neg`, {
    provider,
    name: params.negName,
    networkEndpointType: "INTERNET_FQDN_PORT",
    defaultPort: 443,
  });
  new ComputeGlobalNetworkEndpoint(scope, `${prefix}-endpoint`, {
    provider,
    globalNetworkEndpointGroup: neg.name,
    fqdn: params.hostName,
    port: 443,
  });
  return new ComputeBackendService(scope, `${prefix}-backend-service`, {
    provider,
    name: params.backendServiceName,
    protocol: "HTTPS",
    loadBalancingScheme: "EXTERNAL_MANAGED",
    backend: [{ group: neg.id }],
    customRequestHeaders: [
      `Host: ${params.hostName}`,
      ...params.headers.map((h) => `${h.name}: ${h.value}`),
    ],
    customResponseHeaders: customResponseHeadersOf(params.responseHeaders),
    securityPolicy: params.securityPolicy,
    // The request logs show the matches of the policy (FEAT-11 §5)
    logConfig: params.securityPolicy ? { enable: true, sampleRate: 1 } : undefined,
  });
}

/** One site served by the load balancer: its host name and backend bucket */
export interface GoogleStaticLbSite {
  /** Construct ID part and path matcher name (lowercase letters, digits, hyphens) */
  key: string;
  hostName: string;
  backendBucket: ComputeBackendBucket;
  /** API route: these paths go to this backend service (createGoogleApiBackend) */
  api?: { backendService: ComputeBackendService; paths: string[] };
}

export interface GoogleStaticLbParams {
  /** Construct ID part of the load balancer */
  id: string;
  staticIpName: string;
  urlMapName: string;
  httpsProxyName: string;
  /** SSL policy of the HTTPS proxy (TLS 1.2 minimum) */
  sslPolicyName: string;
  httpProxyName: string;
  /** Forwarding rule of 443 (HTTPS) and of 80 (redirect or HTTP) */
  httpsForwardingRuleName: string;
  httpForwardingRuleName: string;
  labels?: Record<string, string>;
  /**
   * true (shared load balancer): the URL map routes each host name to its
   * site's backend bucket. false (dedicated): the default backend bucket serves all.
   */
  hostRules: boolean;
  /** Sites of the load balancer; the first one is the URL map default */
  sites: GoogleStaticLbSite[];
  /**
   * Certificate map with the host names (HTTPS on 443). Undefined: HTTP only on
   * 80, serving the backend buckets directly (no certificate, no redirect).
   */
  certificateMap?: CertificateManagerCertificateMap;
}

/**
 * Global external Application Load Balancer for static sites: a static IP, a
 * URL map (default backend bucket, host rules for shared load balancers), and
 *  - with certificateMap: HTTPS proxy (443) with the certificate map, and an
 *    HTTP proxy on 80 whose URL map redirects to HTTPS;
 *  - without: HTTP proxy on 80 only.
 * Backend buckets need the EXTERNAL_MANAGED scheme (global, Application LB).
 * Does not change src/constructs/loadbalancer/googlelb.ts (backend services only).
 */
export function createGoogleStaticLb(
  scope: Construct,
  provider: GoogleProvider,
  params: GoogleStaticLbParams,
) {
  if (params.sites.length === 0) {
    throw new Error(`Google static load balancer "${params.id}" has no site.`);
  }
  const prefix = `google-lb-${params.id}`;
  const scheme = "EXTERNAL_MANAGED";

  const ip = new ComputeGlobalAddress(scope, `${prefix}-ip`, {
    provider,
    name: params.staticIpName,
    labels: params.labels,
  });

  // A dedicated load balancer with the API route gets one path matcher for
  // every host; a shared one has a path matcher per host name anyway
  const matchers = params.hostRules || params.sites[0].api !== undefined;
  const urlMap = new ComputeUrlMap(scope, `${prefix}-urlmap`, {
    provider,
    name: params.urlMapName,
    defaultService: params.sites[0].backendBucket.id,
    hostRule: matchers
      ? params.sites.map((site) => ({
          hosts: params.hostRules ? [site.hostName] : ["*"],
          pathMatcher: `pm-${site.key}`,
        }))
      : undefined,
    pathMatcher: matchers
      ? params.sites.map((site) => ({
          name: `pm-${site.key}`,
          defaultService: site.backendBucket.id,
          pathRule: site.api
            ? [{ paths: site.api.paths, service: site.api.backendService.id }]
            : undefined,
        }))
      : undefined,
  });

  if (!params.certificateMap) {
    const httpProxy = new ComputeTargetHttpProxy(scope, `${prefix}-http-proxy`, {
      provider,
      name: params.httpProxyName,
      urlMap: urlMap.id,
    });
    new ComputeGlobalForwardingRule(scope, `${prefix}-http-fw`, {
      provider,
      name: params.httpForwardingRuleName,
      target: httpProxy.id,
      portRange: "80",
      ipAddress: ip.address,
      loadBalancingScheme: scheme,
    });
    return { ip, urlMap };
  }

  // TLS 1.2 minimum (MODERN profile), attached to the HTTPS proxy
  const sslPolicy = new ComputeSslPolicy(scope, `${prefix}-ssl-policy`, {
    provider,
    name: params.sslPolicyName,
    profile: "MODERN",
    minTlsVersion: "TLS_1_2",
  });

  const httpsProxy = new ComputeTargetHttpsProxy(scope, `${prefix}-https-proxy`, {
    provider,
    name: params.httpsProxyName,
    urlMap: urlMap.id,
    // Certificate Manager certificate map (global): resource path form of the API
    certificateMap: `//certificatemanager.googleapis.com/${params.certificateMap.id}`,
    sslPolicy: sslPolicy.id,
  });
  new ComputeGlobalForwardingRule(scope, `${prefix}-https-fw`, {
    provider,
    name: params.httpsForwardingRuleName,
    target: httpsProxy.id,
    portRange: "443",
    ipAddress: ip.address,
    loadBalancingScheme: scheme,
  });

  // HTTP (80) only redirects to HTTPS
  const redirectMap = new ComputeUrlMap(scope, `${prefix}-redirect-urlmap`, {
    provider,
    name: `${params.urlMapName}-redirect`,
    defaultUrlRedirect: {
      httpsRedirect: true,
      redirectResponseCode: "MOVED_PERMANENTLY_DEFAULT",
      stripQuery: false,
    },
  });
  const httpProxy = new ComputeTargetHttpProxy(scope, `${prefix}-http-proxy`, {
    provider,
    name: params.httpProxyName,
    urlMap: redirectMap.id,
  });
  new ComputeGlobalForwardingRule(scope, `${prefix}-http-fw`, {
    provider,
    name: params.httpForwardingRuleName,
    target: httpProxy.id,
    portRange: "80",
    ipAddress: ip.address,
    loadBalancingScheme: scheme,
  });

  return { ip, urlMap };
}
