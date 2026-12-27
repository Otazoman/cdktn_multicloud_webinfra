/**
 * AWS static sites (FEAT-05, feature: src/config/frontend/aws/staticsites.ts).
 * Called from src/stacks/frontend/frontendstack.ts. Each built site gets a private S3
 * bucket behind a CloudFront distribution (src/constructs/frontend/awsstaticsite.ts),
 * an ACM certificate in us-east-1 (optional) and the alias records of its
 * host name in the AWS public zone that contains it.
 */
import { DataAwsRoute53Zone } from "@cdktn/provider-aws/lib/data-aws-route53-zone";
import { Route53Record } from "@cdktn/provider-aws/lib/route53-record";
import { TerraformOutput } from "cdktn";
import { Construct } from "constructs";

import { publicZoneDomains } from "../../../shared/hostnames";
import { PUBLIC_DOMAIN } from "../../../config/shared/aws/common";
import { AwsStaticSiteSettings, awsStaticSiteConfigs } from "../../../config/frontend/aws/staticsites";
import { frontendSiteConfigs } from "../../../config/frontend/sites";
import { isCloudEnabled, isFeatureEnabled } from "../../../config/features";
import { createAwsCertificate } from "../../../constructs/certificates/awsacm";
import { createAwsStaticSite } from "../../../constructs/frontend/awsstaticsite";
import { FrontendDeliveryTargets } from "../../../constructs/frontend/deliverytypes";
import { enabledBuiltSites } from "../enabledsites";
import { API_ROUTE_PATHS, apiRoutesOf } from "../apiroute";
import { createAwsClientIpFunction } from "../../../constructs/waf/awswafv2";
import { apiRateLimitOn } from "../../../shared/waf";
import { createAwsFrontendWaf } from "./waf";
import { apiResponseHeaders, staticResponseHeaders } from "../securityheaders";
import { Providers } from "../../../providers/providers";
import { defaultResourceName, idPart, resourceName } from "../../../utils/naming";

/** S3 bucket_prefix limit (AWS provider): 37 characters, including the trailing "-" */
const BUCKET_PREFIX_MAX_LENGTH = 37;

const CONFIG_FILE = "src/config/frontend/aws/staticsites.ts";

/** Host name of a site: hostName, or `${name}.${PUBLIC_DOMAIN}` */
const hostNameOf = (site: AwsStaticSiteSettings): string =>
  site.hostName ?? `${site.name}.${PUBLIC_DOMAIN}`;

/** Construct ID part of a site: key ?? name (never a list position) */
const idOf = (site: AwsStaticSiteSettings): string => idPart(site.key ?? site.name);

/** The AWS public zone (built, src/config/publiczones.ts) that contains the host name */
function publicZoneOf(site: AwsStaticSiteSettings, hostName: string): string {
  const zone = publicZoneDomains("aws")
    .filter((domain) => hostName === domain || hostName.endsWith(`.${domain}`))
    .sort((a, b) => b.length - a.length)[0];
  if (!zone) {
    throw new Error(
      `AWS static site "${site.name}" (${CONFIG_FILE}): the host name "${hostName}" is not in a ` +
        `built AWS public zone (src/config/publiczones.ts, build: true, cloud: "aws"). Add the zone ` +
        `there, or change hostName in ${CONFIG_FILE}.`,
    );
  }
  return zone;
}

/**
 * Stops the synthesis on references and duplicates among the built sites:
 * a frontend site (src/config/frontend/sites.ts) must refer to a built AWS static
 * site, and site names, keys and host names must be unique.
 */
function assertAwsStaticSites(): void {
  const built = awsStaticSiteConfigs.filter((site) => site.build);

  const names = new Set<string>();
  const ids = new Set<string>();
  const hostNames = new Set<string>();
  for (const site of built) {
    if (names.has(site.name)) {
      throw new Error(`AWS static site name "${site.name}" is used twice (${CONFIG_FILE}).`);
    }
    names.add(site.name);
    const id = idOf(site);
    if (ids.has(id)) {
      throw new Error(`AWS static site key "${id}" is used twice (${CONFIG_FILE}).`);
    }
    ids.add(id);
    const host = hostNameOf(site).toLowerCase();
    if (hostNames.has(host)) {
      throw new Error(
        `AWS static host name "${host}" is used by two built sites (${CONFIG_FILE}). ` +
          `Each host name needs its own CloudFront distribution.`,
      );
    }
    hostNames.add(host);
  }

  for (const site of frontendSiteConfigs.filter((s) => s.build)) {
    const ref = site.clouds.aws?.staticSite;
    if (ref !== undefined && !names.has(ref)) {
      throw new Error(
        `Frontend site "${site.name}" (src/config/frontend/sites.ts): clouds.aws.staticSite "${ref}" ` +
          `is not a built AWS static site (build: true in ${CONFIG_FILE}).`,
      );
    }
  }
}

/**
 * Creates the built AWS static sites. Only with AWS enabled; the references
 * and duplicates are checked in every case.
 */
export function createAwsStaticSites(
  scope: Construct,
  providers: Providers,
  publicNames: Record<string, { name: string; zoneId: string }> = {},
  /** Filled with each site's bucket and distribution (frontend delivery) */
  targets?: FrontendDeliveryTargets,
): AwsSiteEndpoint[] {
  assertAwsStaticSites();
  const endpoints: AwsSiteEndpoint[] = [];
  const built = enabledBuiltSites("aws", CONFIG_FILE, awsStaticSiteConfigs);
  if (!isCloudEnabled("aws")) return endpoints;

  // Declared whenever AWS is built (same as src/stacks/backend/clouds/aws/index.ts), so that
  // the certificates' provider exists for the destroy as well
  const usEast1 = providers.awsUsEast1();
  // The API route of each site (src/config/frontend/sites.ts api)
  const apiRoutes = apiRoutesOf("aws");
  // FEAT-11 §5: one CloudFront web ACL for the built distributions (us-east-1, CLOUDFRONT scope)
  const webAclArn = built.length > 0 ? createAwsFrontendWaf(scope, usEast1) : undefined;
  // FEAT-11 §3: X-Client-Ip from the viewer's address, on the /api behaviors (only with the AWS rate limits)
  const clientIpFunction = apiRateLimitOn("aws")
    ? createAwsClientIpFunction(scope, providers.aws, resourceName(undefined, "aws", "api-client-ip-function"))
    : undefined;

  for (const site of built) {
    const id = idOf(site);
    const hostName = hostNameOf(site);
    const cert = site.certificateConfig;
    const cloudfront = site.cloudfront;
    // The public name of this site (src/config/frontend/sites.ts), if any
    const publicName = publicNames[site.name];

    // With the certificate the site is served under hostName: the zone of
    // hostName gets the ACM validation (AWS_MANAGED) and the alias records
    let certificateArn: string | undefined;
    let zone: DataAwsRoute53Zone | undefined;
    if (publicName && !cert.enabled) {
      throw new Error(
        `AWS static site "${site.name}" (${CONFIG_FILE}) has a public name, which needs a certificate ` +
          `(certificateConfig.enabled: true).`,
      );
    }
    if (cert.enabled) {
      // The AWS public zone is created by the base stack only with features.dns
      if (!isFeatureEnabled("aws", "dns")) {
        throw new Error(
          `AWS static site "${site.name}" (${CONFIG_FILE}) has a certificate, which needs the AWS ` +
            `public zone of hostName "${hostName}". The base stack creates that zone only when ` +
            `clouds.aws.features.dns is enabled (src/config/commonsettings.ts). Enable features.dns for aws, ` +
            `or set certificateConfig.enabled to false in ${CONFIG_FILE}.`,
        );
      }
      const zoneName = publicZoneOf(site, hostName);
      zone = new DataAwsRoute53Zone(scope, `aws-static-${id}-zone`, {
        provider: providers.aws,
        name: zoneName,
        privateZone: false,
      });
      // The certificate of CloudFront is requested in us-east-1. With a public
      // name, it covers the name too; its validation record goes to the zone
      // of the public name (created by the frontend stack)
      certificateArn = createAwsCertificate(scope, usEast1, {
        name: site.name,
        key: `static-${id}`,
        mode: cert.mode,
        domainName: hostName,
        zoneName,
        subjectAlternativeNames: publicName ? [publicName.name] : undefined,
        zoneIdOfName: publicName ? { [publicName.name]: publicName.zoneId } : undefined,
        certificatePath: cert.certificatePath,
        privateKeyPath: cert.privateKeyPath,
        certificateChainPath: cert.certificateChainPath,
      }).certificateArn;
    }

    // names.bucket: the exact bucket name. Otherwise a prefix of the default
    // name, and AWS appends a unique suffix (S3 names are globally unique)
    const bucketNames = site.names?.bucket
      ? { bucketName: site.names.bucket }
      : {
          bucketPrefix: `${defaultResourceName("aws", "frontend-bucket", site.key ?? site.name)
            .slice(0, BUCKET_PREFIX_MAX_LENGTH - 1)
            .replace(/-+$/, "")}-`,
        };
    const distributionName = resourceName(
      site.names?.distribution,
      "aws",
      "frontend-distribution",
      site.key ?? site.name,
    );
    const originAccessControlName = resourceName(
      site.names?.originAccessControl,
      "aws",
      "frontend-oac",
      site.key ?? site.name,
    );

    // Security response headers (src/stacks/frontend/securityheaders.ts); HSTS with the certificate
    const securityHeaders = staticResponseHeaders({ certificate: cert.enabled });
    const apiHeaders = apiResponseHeaders({ certificate: cert.enabled });
    const apiRoute = apiRoutes[site.name];

    const staticSite = createAwsStaticSite(scope, providers.aws, {
      id,
      ...bucketNames,
      forceDestroy: site.forceDestroy,
      distributionName,
      originAccessControlName,
      certificateArn,
      hostName,
      extraAliases: publicName && certificateArn ? [publicName.name] : undefined,
      priceClass: cloudfront?.priceClass,
      defaultRootObject: cloudfront?.defaultRootObject,
      spaFallback: cloudfront?.spaFallback,
      securityHeaders:
        securityHeaders.length > 0
          ? { name: `${distributionName}-security-headers`, headers: securityHeaders }
          : undefined,
      api: apiRoute && {
        ...apiRoute,
        paths: API_ROUTE_PATHS,
        viewerRequestFunctionArn: clientIpFunction?.arn,
        responseHeaders:
          apiHeaders.length > 0
            ? { name: `${distributionName}-api-headers`, headers: apiHeaders }
            : undefined,
      },
      webAclArn,
      tags: site.tags,
    });

    // Alias records only with the certificate: without it the site is served
    // on the CloudFront domain name (xxxx.cloudfront.net) alone
    if (zone) {
      for (const type of ["A", "AAAA"] as const) {
        new Route53Record(scope, `aws-static-${id}-record-${type.toLowerCase()}`, {
          provider: providers.aws,
          zoneId: zone.zoneId,
          name: hostName,
          type,
          alias: {
            name: staticSite.distribution.domainName,
            zoneId: staticSite.distribution.hostedZoneId,
            evaluateTargetHealth: false,
          },
        });
      }
    }

    if (targets) {
      targets.aws[site.name] = {
        bucketName: staticSite.bucket.bucket,
        bucketArn: staticSite.bucket.arn,
        distributionId: staticSite.distribution.id,
        distributionArn: staticSite.distribution.arn,
      };
    }
    new TerraformOutput(scope, `aws-static-${id}-bucket-name`, {
      value: staticSite.bucket.bucket,
    });
    new TerraformOutput(scope, `aws-static-${id}-distribution-id`, {
      value: staticSite.distribution.id,
    });
    new TerraformOutput(scope, `aws-static-${id}-distribution-domain`, {
      value: staticSite.distribution.domainName,
    });

    endpoints.push({
      site: site.name,
      hostName,
      dnsName: staticSite.distribution.domainName,
      hostedZoneId: staticSite.distribution.hostedZoneId,
      certificateArn,
    });
  }
  return endpoints;
}

/** Endpoint of an AWS static site (CloudFront), for the weighted records of its public name */
export interface AwsSiteEndpoint {
  site: string;
  hostName: string;
  dnsName: string;
  hostedZoneId: string;
  /** ACM certificate (us-east-1) of the site, if any (expiry alarm) */
  certificateArn?: string;
}
