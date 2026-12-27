import { CloudfrontDistribution } from "@cdktn/provider-aws/lib/cloudfront-distribution";
import { CloudfrontOriginAccessControl } from "@cdktn/provider-aws/lib/cloudfront-origin-access-control";
import { CloudfrontResponseHeadersPolicy } from "@cdktn/provider-aws/lib/cloudfront-response-headers-policy";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { S3Bucket } from "@cdktn/provider-aws/lib/s3-bucket";
import { S3BucketOwnershipControls } from "@cdktn/provider-aws/lib/s3-bucket-ownership-controls";
import { S3BucketPolicy } from "@cdktn/provider-aws/lib/s3-bucket-policy";
import { S3BucketPublicAccessBlock } from "@cdktn/provider-aws/lib/s3-bucket-public-access-block";
import { S3BucketServerSideEncryptionConfigurationA } from "@cdktn/provider-aws/lib/s3-bucket-server-side-encryption-configuration";
import { Construct } from "constructs";

/** CloudFront managed cache policy "CachingOptimized" */
export const CACHING_OPTIMIZED_POLICY_ID = "658327ea-f89d-4fab-a63d-7e88639e58f6";
/** Managed cache policy "CachingDisabled" (the API route) */
export const CACHING_DISABLED_POLICY_ID = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
/**
 * Managed origin request policy "AllViewerExceptHostHeader" (the API route):
 * headers, cookies and query strings go to the API; Host is the origin's name
 */
export const ALL_VIEWER_EXCEPT_HOST_POLICY_ID = "b689b0a8-53d0-40ab-baf2-68738e2966ac";

/** Response headers of one CloudFront policy (src/stacks/frontend/securityheaders.ts) */
export interface AwsResponseHeadersPolicySettings {
  /** Name of the policy (unique per AWS account) */
  name: string;
  headers: { name: string; value: string }[];
}

export const DEFAULT_PRICE_CLASS = "PriceClass_200";
export const DEFAULT_ROOT_OBJECT = "index.html";

export interface AwsStaticSiteParams {
  /** Construct ID part (idPart(key ?? name)) */
  id: string;
  /** Exact bucket name (names.bucket). Set this or bucketPrefix */
  bucketName?: string;
  /** Prefix of a generated bucket name (AWS appends a unique suffix). Set this or bucketName */
  bucketPrefix?: string;
  forceDestroy: boolean;
  /** Name of the OAC and the distribution's Name tag */
  distributionName: string;
  originAccessControlName: string;
  /** ACM certificate (us-east-1). Without it the CloudFront default certificate is used */
  certificateArn?: string;
  /** Alternate domain name; used only with certificateArn */
  hostName?: string;
  /** More alternate domain names (the public name); used only with certificateArn */
  extraAliases?: string[];
  priceClass?: string;
  defaultRootObject?: string;
  /** 403 and 404 answers are served as /index.html with status 200 */
  spaFallback?: boolean;
  /**
   * Security response headers of the static files (default cache behavior);
   * unset: no policy
   */
  securityHeaders?: AwsResponseHeadersPolicySettings;
  /**
   * API route: `paths` go to the custom origin `hostName` (HTTPS), uncached,
   * with `headers` added (origin custom headers). `responseHeaders`: the
   * response headers policy of these paths; unset: no policy
   */
  api?: {
    hostName: string;
    paths: string[];
    headers: { name: string; value: string }[];
    responseHeaders?: AwsResponseHeadersPolicySettings;
    /** Viewer-request function of the paths (FEAT-11 X-Client-Ip); unset: none */
    viewerRequestFunctionArn?: string;
  };
  /** WAF web ACL of the distribution (CLOUDFRONT scope, us-east-1, ARN); unset: none (FEAT-11 §5) */
  webAclArn?: string;
  tags?: Record<string, string>;
}

/**
 * Response headers policy (CloudFront) of a set of headers. CloudFront takes
 * the security headers in securityHeadersConfig (it refuses them as custom
 * headers); the others (Permissions-Policy, Cache-Control) go to
 * customHeadersConfig. Every header overrides the origin's value.
 */
function createAwsResponseHeadersPolicy(
  scope: Construct,
  provider: AwsProvider,
  id: string,
  settings: AwsResponseHeadersPolicySettings,
) {
  const valueOf = (name: string) => settings.headers.find((h) => h.name === name)?.value;
  const securityNames = [
    "Content-Security-Policy",
    "Strict-Transport-Security",
    "X-Content-Type-Options",
    "Referrer-Policy",
    "X-Frame-Options",
  ];
  const hsts = valueOf("Strict-Transport-Security");
  const hstsMaxAge = hsts === undefined ? undefined : /max-age=(\d+)/.exec(hsts)?.[1];
  if (hsts !== undefined && hstsMaxAge === undefined) {
    throw new Error(`AWS response headers policy "${settings.name}": Strict-Transport-Security needs max-age.`);
  }
  const csp = valueOf("Content-Security-Policy");
  const referrer = valueOf("Referrer-Policy");
  const frameOptions = valueOf("X-Frame-Options");
  const customHeaders = settings.headers.filter((h) => !securityNames.includes(h.name));
  return new CloudfrontResponseHeadersPolicy(scope, `${id}-response-headers`, {
    provider,
    name: settings.name,
    comment: `Security response headers (${settings.name})`,
    securityHeadersConfig: {
      contentSecurityPolicy:
        csp === undefined ? undefined : { contentSecurityPolicy: csp, override: true },
      strictTransportSecurity:
        hstsMaxAge === undefined
          ? undefined
          : {
              accessControlMaxAgeSec: Number(hstsMaxAge),
              includeSubdomains: /includeSubDomains/i.test(hsts!) || undefined,
              preload: /preload/i.test(hsts!) || undefined,
              override: true,
            },
      contentTypeOptions:
        valueOf("X-Content-Type-Options") === undefined ? undefined : { override: true },
      referrerPolicy:
        referrer === undefined ? undefined : { referrerPolicy: referrer, override: true },
      frameOptions:
        frameOptions === undefined ? undefined : { frameOption: frameOptions, override: true },
    },
    customHeadersConfig:
      customHeaders.length > 0
        ? {
            items: customHeaders.map((h) => ({ header: h.name, value: h.value, override: true })),
          }
        : undefined,
  });
}

/** Private S3 bucket served through CloudFront with an origin access control. */
export function createAwsStaticSite(
  scope: Construct,
  provider: AwsProvider,
  params: AwsStaticSiteParams,
) {
  if (Boolean(params.bucketName) === Boolean(params.bucketPrefix)) {
    throw new Error(`AWS static site "${params.id}": set exactly one of bucketName or bucketPrefix.`);
  }
  const prefix = `aws-static-${params.id}`;
  const policyDocument = (statements: object[]) =>
    JSON.stringify({ Version: "2012-10-17", Statement: statements });

  const bucket = new S3Bucket(scope, `${prefix}-bucket`, {
    provider,
    bucket: params.bucketName,
    bucketPrefix: params.bucketPrefix,
    forceDestroy: params.forceDestroy,
    tags: { Name: params.bucketName ?? params.bucketPrefix ?? params.id, ManagedBy: "CDKTN", ...params.tags },
  });
  new S3BucketPublicAccessBlock(scope, `${prefix}-bucket-public-access`, {
    provider,
    bucket: bucket.id,
    blockPublicAcls: true,
    blockPublicPolicy: true,
    ignorePublicAcls: true,
    restrictPublicBuckets: true,
  });
  new S3BucketOwnershipControls(scope, `${prefix}-bucket-ownership`, {
    provider,
    bucket: bucket.id,
    rule: { objectOwnership: "BucketOwnerEnforced" },
  });
  new S3BucketServerSideEncryptionConfigurationA(scope, `${prefix}-bucket-encryption`, {
    provider,
    bucket: bucket.id,
    rule: [
      { applyServerSideEncryptionByDefault: { sseAlgorithm: "AES256" } },
    ],
  });

  const oac = new CloudfrontOriginAccessControl(scope, `${prefix}-oac`, {
    provider,
    name: params.originAccessControlName,
    description: `Origin access control of ${params.distributionName}`,
    originAccessControlOriginType: "s3",
    signingBehavior: "always",
    signingProtocol: "sigv4",
  });

  if (params.api && params.spaFallback) {
    // The custom error responses would replace the API's 403 / 404 answers too
    throw new Error(
      `AWS static site "${params.id}": spaFallback cannot be combined with the API route ` +
        `(CloudFront's error responses apply to every origin).`,
    );
  }
  const originId = `${prefix}-s3-origin`;
  const apiOriginId = `${prefix}-api-origin`;
  const useCertificate = Boolean(params.certificateArn);
  const securityPolicy = params.securityHeaders
    ? createAwsResponseHeadersPolicy(scope, provider, `${prefix}-security`, params.securityHeaders)
    : undefined;
  const apiPolicy = params.api?.responseHeaders
    ? createAwsResponseHeadersPolicy(scope, provider, `${prefix}-api`, params.api.responseHeaders)
    : undefined;
  const distribution = new CloudfrontDistribution(scope, `${prefix}-distribution`, {
    provider,
    enabled: true,
    isIpv6Enabled: true,
    comment: params.distributionName,
    webAclId: params.webAclArn,
    defaultRootObject: params.defaultRootObject ?? DEFAULT_ROOT_OBJECT,
    priceClass: params.priceClass ?? DEFAULT_PRICE_CLASS,
    aliases:
      useCertificate && params.hostName
        ? [params.hostName, ...(params.extraAliases ?? [])]
        : undefined,
    origin: [
      {
        domainName: bucket.bucketRegionalDomainName,
        originId,
        originAccessControlId: oac.id,
      },
      ...(params.api
        ? [
            {
              domainName: params.api.hostName,
              originId: apiOriginId,
              customOriginConfig: {
                httpPort: 80,
                httpsPort: 443,
                originProtocolPolicy: "https-only",
                originSslProtocols: ["TLSv1.2"],
              },
              customHeader: params.api.headers.length > 0 ? params.api.headers : undefined,
            },
          ]
        : []),
    ],
    orderedCacheBehavior: params.api?.paths.map((pathPattern) => ({
      pathPattern,
      targetOriginId: apiOriginId,
      viewerProtocolPolicy: "https-only",
      allowedMethods: ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"],
      cachedMethods: ["GET", "HEAD"],
      compress: true,
      cachePolicyId: CACHING_DISABLED_POLICY_ID,
      originRequestPolicyId: ALL_VIEWER_EXCEPT_HOST_POLICY_ID,
      responseHeadersPolicyId: apiPolicy?.id,
      functionAssociation: params.api?.viewerRequestFunctionArn
        ? [{ eventType: "viewer-request", functionArn: params.api.viewerRequestFunctionArn }]
        : undefined,
    })),
    defaultCacheBehavior: {
      targetOriginId: originId,
      viewerProtocolPolicy: "redirect-to-https",
      allowedMethods: ["GET", "HEAD"],
      cachedMethods: ["GET", "HEAD"],
      compress: true,
      cachePolicyId: CACHING_OPTIMIZED_POLICY_ID,
      responseHeadersPolicyId: securityPolicy?.id,
    },
    restrictions: {
      geoRestriction: { restrictionType: "none" },
    },
    viewerCertificate: useCertificate
      ? {
          acmCertificateArn: params.certificateArn,
          sslSupportMethod: "sni-only",
          minimumProtocolVersion: "TLSv1.2_2021",
        }
      : { cloudfrontDefaultCertificate: true },
    customErrorResponse: params.spaFallback
      ? [403, 404].map((errorCode) => ({
          errorCode,
          responseCode: 200,
          responsePagePath: `/${params.defaultRootObject ?? DEFAULT_ROOT_OBJECT}`,
        }))
      : undefined,
    tags: { Name: params.distributionName, ManagedBy: "CDKTN", ...params.tags },
  });

  // Only this distribution may read the bucket
  new S3BucketPolicy(scope, `${prefix}-bucket-policy`, {
    provider,
    bucket: bucket.id,
    policy: policyDocument([
      {
        Effect: "Allow",
        Principal: { Service: "cloudfront.amazonaws.com" },
        Action: "s3:GetObject",
        Resource: `${bucket.arn}/*`,
        Condition: { StringEquals: { "AWS:SourceArn": distribution.arn } },
      },
    ]),
  });

  return { bucket, originAccessControl: oac, distribution };
}
