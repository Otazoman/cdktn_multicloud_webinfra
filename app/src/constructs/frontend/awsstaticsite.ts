import { CloudfrontDistribution } from "@cdktn/provider-aws/lib/cloudfront-distribution";
import { CloudfrontOriginAccessControl } from "@cdktn/provider-aws/lib/cloudfront-origin-access-control";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { S3Bucket } from "@cdktn/provider-aws/lib/s3-bucket";
import { S3BucketOwnershipControls } from "@cdktn/provider-aws/lib/s3-bucket-ownership-controls";
import { S3BucketPolicy } from "@cdktn/provider-aws/lib/s3-bucket-policy";
import { S3BucketPublicAccessBlock } from "@cdktn/provider-aws/lib/s3-bucket-public-access-block";
import { S3BucketServerSideEncryptionConfigurationA } from "@cdktn/provider-aws/lib/s3-bucket-server-side-encryption-configuration";
import { Construct } from "constructs";

/** CloudFront managed cache policy "CachingOptimized" */
export const CACHING_OPTIMIZED_POLICY_ID = "658327ea-f89d-4fab-a63d-7e88639e58f6";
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
  tags?: Record<string, string>;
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

  const originId = `${prefix}-s3-origin`;
  const useCertificate = Boolean(params.certificateArn);
  const distribution = new CloudfrontDistribution(scope, `${prefix}-distribution`, {
    provider,
    enabled: true,
    isIpv6Enabled: true,
    comment: params.distributionName,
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
    ],
    defaultCacheBehavior: {
      targetOriginId: originId,
      viewerProtocolPolicy: "redirect-to-https",
      allowedMethods: ["GET", "HEAD"],
      cachedMethods: ["GET", "HEAD"],
      compress: true,
      cachePolicyId: CACHING_OPTIMIZED_POLICY_ID,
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
