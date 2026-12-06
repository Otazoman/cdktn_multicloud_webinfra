/**
 * AWS static sites (FEAT-05 PR2): src/config/frontend/aws/staticsites.ts, built
 * by src/stacks/frontend/aws/staticsites.ts into the frontend stack. The config arrays
 * are changed in memory for each test and restored afterwards.
 */
import * as fs from "fs";
// IMPORT mode reads the certificate files at synthesis: the reads are
// delegated to the real fs unless a test changes the return value
jest.mock("fs", () => {
  const actual = jest.requireActual("fs");
  return { ...actual, readFileSync: jest.fn((...args: any[]) => (actual.readFileSync as any)(...args)) };
});
import { PUBLIC_DOMAIN } from "../../src/config/shared/aws/common";
import { clouds } from "../../src/config/commonsettings";
import {
  AwsStaticSiteSettings,
  awsStaticSiteConfigs,
} from "../../src/config/frontend/aws/staticsites";
import { FrontendSiteSettings, frontendSiteConfigs } from "../../src/config/frontend/sites";
import { synthCase } from "../../scripts/dev/synthMatrix";
import { Testing } from "cdktn";

const savedSites = [...awsStaticSiteConfigs];
const savedFrontends = [...frontendSiteConfigs];

// The committed examples are built (src/config/frontend/**): each test declares its own sites
beforeEach(() => {
  awsStaticSiteConfigs.splice(0, awsStaticSiteConfigs.length);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length);
});

afterEach(() => {
  awsStaticSiteConfigs.splice(0, awsStaticSiteConfigs.length, ...savedSites);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, ...savedFrontends);
});

// AWS switched on for the synthesis (the committed config has it off), with
// the AWS public zones (features.dns: the base stack creates them)
const awsOn = {
  clouds: {
    ...clouds,
    aws: { ...clouds.aws, enabled: true, features: { ...clouds.aws.features, dns: true } },
  },
};
const awsOnWithoutDns = {
  clouds: {
    ...clouds,
    aws: { ...clouds.aws, enabled: true, features: { ...clouds.aws.features, dns: false } },
  },
};

const site = (over: Partial<AwsStaticSiteSettings> = {}): AwsStaticSiteSettings => ({
  build: true,
  name: "feweb",
  certificateConfig: { enabled: true, mode: "AWS_MANAGED" },
  forceDestroy: false,
  ...over,
});

const frontendFor = (aws: string): FrontendSiteSettings => ({
  build: true,
  name: "feweb",
  clouds: { aws: { staticSite: aws } },
});

const synthFrontend = (overrides: Record<string, unknown> = awsOn) =>
  synthCase({ name: "frontend-aws", overrides }, "frontend");

const resourcesOf = (synth: any, type: string): [string, any][] =>
  Object.entries(synth.resource?.[type] ?? {});
const one = (synth: any, type: string): any => {
  const found = resourcesOf(synth, type);
  expect(found).toHaveLength(1);
  return found[0][1];
};
const hostName = `feweb.${PUBLIC_DOMAIN}`;

test("no AWS sites declared: the frontend stack has no AWS static site resources", () => {
  const synth = synthFrontend();
  for (const type of [
    "aws_s3_bucket",
    "aws_cloudfront_distribution",
    "aws_cloudfront_origin_access_control",
    "aws_route53_record",
    "aws_acm_certificate",
  ]) {
    expect(resourcesOf(synth, type)).toHaveLength(0);
  }
  expect(synth.provider?.aws?.some((p: any) => p.alias === "us-east-1")).toBe(true);
});

test("AWS off: no AWS static site resources even when built", () => {
  awsStaticSiteConfigs.push(site());
  const awsOff = {
    clouds: { ...clouds, aws: { ...clouds.aws, enabled: false } },
  };
  const synth = synthFrontend(awsOff);
  expect(resourcesOf(synth, "aws_s3_bucket")).toHaveLength(0);
});

test("with a certificate, features.dns must be on (the AWS public zone is created by base)", () => {
  awsStaticSiteConfigs.push(site());
  expect(() => synthFrontend(awsOnWithoutDns)).toThrow(
    /features\.dns.*config\/commonsettings\.ts.*config\/frontend\/aws\/staticsites\.ts/s,
  );
});

test("without a certificate, features.dns is not needed", () => {
  awsStaticSiteConfigs.push(site({ certificateConfig: { enabled: false, mode: "AWS_MANAGED" } }));
  expect(resourcesOf(synthFrontend(awsOnWithoutDns), "aws_s3_bucket")).toHaveLength(1);
});

test("bucket name: without names.bucket a generated name (bucket_prefix, <= 37 characters)", () => {
  awsStaticSiteConfigs.push(site());
  const synth = synthFrontend();
  const bucket = one(synth, "aws_s3_bucket");
  expect(bucket.bucket).toBeUndefined();
  expect(bucket.bucket_prefix).toMatch(/^[a-z0-9-]+-$/);
  expect(bucket.bucket_prefix.length).toBeLessThanOrEqual(37);
  // Everything that needs the bucket name uses the created bucket's attribute
  const [bucketKey] = resourcesOf(synth, "aws_s3_bucket")[0];
  const attr = `\${aws_s3_bucket.${bucketKey}.bucket}`;
  expect(synth.output["aws-static-feweb-bucket-name"].value).toBe(attr);
  const policy = JSON.parse(one(synth, "aws_s3_bucket_policy").policy);
  expect(policy.Statement[0].Resource).toBe(`\${aws_s3_bucket.${bucketKey}.arn}/*`);
});

test("bucket name: a long site name still gives a prefix within the 37 characters", () => {
  awsStaticSiteConfigs.push(site({ name: "w".repeat(60) }));
  const bucket = one(synthFrontend(), "aws_s3_bucket");
  expect(bucket.bucket_prefix.length).toBeLessThanOrEqual(37);
  expect(bucket.bucket_prefix.endsWith("-")).toBe(true);
  expect(bucket.bucket_prefix.endsWith("--")).toBe(false);
});

test("bucket name: names.bucket is used as the exact bucket name", () => {
  awsStaticSiteConfigs.push(site({ names: { bucket: "feweb-static-example" } }));
  const synth = synthFrontend();
  const bucket = one(synth, "aws_s3_bucket");
  expect(bucket.bucket).toBe("feweb-static-example");
  expect(bucket.bucket_prefix).toBeUndefined();
});

test("bucket is private: all public access blocked, owner enforced, encrypted", () => {
  awsStaticSiteConfigs.push(site());
  const synth = synthFrontend();

  const bucket = one(synth, "aws_s3_bucket");
  const pab = one(synth, "aws_s3_bucket_public_access_block");
  expect(pab.bucket).toBe(`\${aws_s3_bucket.${resourcesOf(synth, "aws_s3_bucket")[0][0]}.id}`);
  expect(pab).toMatchObject({
    block_public_acls: true,
    block_public_policy: true,
    ignore_public_acls: true,
    restrict_public_buckets: true,
  });
  expect(one(synth, "aws_s3_bucket_ownership_controls").rule).toEqual({
    object_ownership: "BucketOwnerEnforced",
  });
  expect(
    one(synth, "aws_s3_bucket_server_side_encryption_configuration").rule[0]
      .apply_server_side_encryption_by_default.sse_algorithm,
  ).toBe("AES256");
  expect(bucket.bucket_prefix).toBeDefined();
});

test("origin access control signs every request (sigv4), and the distribution uses it", () => {
  awsStaticSiteConfigs.push(site());
  const synth = synthFrontend();

  const oac = one(synth, "aws_cloudfront_origin_access_control");
  expect(oac).toMatchObject({
    origin_access_control_origin_type: "s3",
    signing_behavior: "always",
    signing_protocol: "sigv4",
  });

  const distribution = one(synth, "aws_cloudfront_distribution");
  expect(distribution.origin[0].origin_access_control_id).toMatch(
    /^\$\{aws_cloudfront_origin_access_control\./,
  );
  expect(distribution.origin[0].domain_name).toMatch(/^\$\{aws_s3_bucket\..*bucket_regional_domain_name\}$/);
  expect(distribution.default_cache_behavior).toMatchObject({
    viewer_protocol_policy: "redirect-to-https",
    allowed_methods: ["GET", "HEAD"],
    cached_methods: ["GET", "HEAD"],
    compress: true,
    cache_policy_id: "658327ea-f89d-4fab-a63d-7e88639e58f6",
  });
  expect(distribution.restrictions).toEqual({ geo_restriction: { restriction_type: "none" } });
});

test("with the certificate: aliases are the host name, the us-east-1 certificate is used", () => {
  awsStaticSiteConfigs.push(site());
  const synth = synthFrontend();

  const [certKey, cert] = resourcesOf(synth, "aws_acm_certificate")[0];
  expect(cert.domain_name).toBe(hostName);
  expect(cert.provider).toBe("aws.us-east-1");
  expect(one(synth, "aws_acm_certificate_validation").provider).toBe("aws.us-east-1");

  const distribution = one(synth, "aws_cloudfront_distribution");
  expect(distribution.aliases).toEqual([hostName]);
  expect(distribution.viewer_certificate).toEqual({
    acm_certificate_arn: expect.stringContaining("aws_acm_certificate_validation."),
    ssl_support_method: "sni-only",
    minimum_protocol_version: "TLSv1.2_2021",
  });
  expect(distribution.is_ipv6_enabled).toBe(true);
  expect(distribution.default_root_object).toBe("index.html");
  expect(distribution.price_class).toBe("PriceClass_200");
  expect(certKey).toBeDefined();
});

test("bucket policy: only this distribution (AWS:SourceArn) may read the objects", () => {
  awsStaticSiteConfigs.push(site());
  const synth = synthFrontend();

  const policy = JSON.parse(one(synth, "aws_s3_bucket_policy").policy);
  const [statement] = policy.Statement;
  expect(statement.Principal).toEqual({ Service: "cloudfront.amazonaws.com" });
  expect(statement.Action).toBe("s3:GetObject");
  expect(statement.Condition.StringEquals["AWS:SourceArn"]).toMatch(
    /^\$\{aws_cloudfront_distribution\..*\.arn\}$/,
  );
});

test("the DNS alias records (A and AAAA) of the host name point to the distribution", () => {
  awsStaticSiteConfigs.push(site());
  const synth = synthFrontend();

  const records = resourcesOf(synth, "aws_route53_record").map(([, r]) => r);
  const aliases = records.filter((r) => r.name === hostName);
  expect(aliases.map((r) => r.type).sort()).toEqual(["A", "AAAA"]);
  for (const record of aliases) {
    expect(record.alias).toEqual({
      name: expect.stringMatching(/^\$\{aws_cloudfront_distribution\..*\.domain_name\}$/),
      zone_id: expect.stringMatching(/^\$\{aws_cloudfront_distribution\..*\.hosted_zone_id\}$/),
      evaluate_target_health: false,
    });
    expect(record.zone_id).toMatch(/^\$\{data\.aws_route53_zone\./);
  }
  const zones = (synth.data?.aws_route53_zone ?? {}) as Record<string, any>;
  expect(Object.values(zones).map((z) => z.name)).toContain(PUBLIC_DOMAIN);
});

test("priceClass and the root object follow the config", () => {
  awsStaticSiteConfigs.push(
    site({ cloudfront: { priceClass: "PriceClass_All", defaultRootObject: "home.html" } }),
  );
  const distribution = one(synthFrontend(), "aws_cloudfront_distribution");
  expect(distribution.price_class).toBe("PriceClass_All");
  expect(distribution.default_root_object).toBe("home.html");
});

test("spaFallback adds the 403 and 404 answers served as /index.html with 200", () => {
  awsStaticSiteConfigs.push(site({ cloudfront: { spaFallback: true } }));
  const distribution = one(synthFrontend(), "aws_cloudfront_distribution");
  expect(distribution.custom_error_response).toHaveLength(2);
  const byCode = Object.fromEntries(
    distribution.custom_error_response.map((r: any) => [r.error_code, r]),
  );
  for (const code of [403, 404]) {
    expect(byCode[code]).toMatchObject({
      response_page_path: "/index.html",
    });
    expect(String(byCode[code].response_code)).toBe("200");
  }
});

test("without spaFallback there are no custom error responses", () => {
  awsStaticSiteConfigs.push(site({ cloudfront: { spaFallback: false } }));
  const distribution = one(synthFrontend(), "aws_cloudfront_distribution");
  expect(distribution.custom_error_response).toBeUndefined();
});

test.each([true, false])("forceDestroy follows the config (%s)", (forceDestroy) => {
  awsStaticSiteConfigs.push(site({ forceDestroy }));
  expect(one(synthFrontend(), "aws_s3_bucket").force_destroy).toBe(forceDestroy);
});

test("certificate disabled: CloudFront default certificate, no aliases, no DNS record", () => {
  awsStaticSiteConfigs.push(site({ certificateConfig: { enabled: false, mode: "AWS_MANAGED" } }));
  const synth = synthFrontend();

  const distribution = one(synth, "aws_cloudfront_distribution");
  expect(distribution.aliases).toBeUndefined();
  expect(distribution.viewer_certificate).toEqual({ cloudfront_default_certificate: true });
  expect(resourcesOf(synth, "aws_acm_certificate")).toHaveLength(0);
  expect(resourcesOf(synth, "aws_route53_record")).toHaveLength(0);
  expect(resourcesOf(synth, "aws_s3_bucket")).toHaveLength(1);
  expect(synth.output).toEqual(
    expect.objectContaining({
      "aws-static-feweb-distribution-domain": expect.any(Object),
      "aws-static-feweb-distribution-id": expect.any(Object),
      "aws-static-feweb-bucket-name": expect.any(Object),
    }),
  );
});

test("IMPORT mode: the certificate is imported into us-east-1 and used for the aliases", () => {
  awsStaticSiteConfigs.push(
    site({
      certificateConfig: {
        enabled: true,
        mode: "IMPORT",
        certificatePath: "unused-cert.pem",
        privateKeyPath: "unused-key.pem",
      },
    }),
  );
  // The import reads the files at synthesis: return dummy contents
  const read = fs.readFileSync as unknown as jest.Mock;
  read.mockReturnValue("DUMMY");
  try {
    const synth = synthFrontend();
    const [, imported] = resourcesOf(synth, "aws_acm_certificate")[0];
    expect(imported.provider).toBe("aws.us-east-1");
    expect(one(synth, "aws_cloudfront_distribution").aliases).toEqual([hostName]);
    expect(resourcesOf(synth, "aws_route53_record").length).toBe(2);
  } finally {
    read.mockReset();
    read.mockImplementation((...args: any[]) => (jest.requireActual("fs") as any).readFileSync(...args));
  }
});

test("a frontend site that refers to an unknown AWS static site stops the synthesis", () => {
  awsStaticSiteConfigs.push(site({ name: "other" }));
  frontendSiteConfigs.push(frontendFor("missing"));
  expect(() => synthFrontend()).toThrow(
    /Frontend site "feweb" \(src\/config\/frontend\/sites\.ts\).*clouds\.aws\.staticSite "missing"/,
  );
});

test("a frontend site that refers to a build: false AWS static site stops the synthesis", () => {
  awsStaticSiteConfigs.push(site({ name: "feweb", build: false }));
  frontendSiteConfigs.push(frontendFor("feweb"));
  expect(() => synthFrontend()).toThrow(/clouds\.aws\.staticSite "feweb"/);
});

test("a host name outside the built AWS public zones stops the synthesis", () => {
  awsStaticSiteConfigs.push(site({ hostName: "feweb.example.org" }));
  expect(() => synthFrontend()).toThrow(
    /feweb\.example\.org.*not in a built AWS public zone.*config\/frontend\/aws\/staticsites\.ts/,
  );
});

test("two built sites with the same host name stop the synthesis", () => {
  awsStaticSiteConfigs.push(
    site({ name: "a", hostName }),
    site({ name: "b", hostName }),
  );
  expect(() => synthFrontend()).toThrow(/host name ".*" is used by two built sites/);
});

test("the frontend stack depends on base only (app.ts)", () => {
  const { BaseStack } = require("../../src/stacks/base/BaseStack");
  const { FrontendStack } = require("../../src/stacks/frontend/FrontendStack");
  const { MultiCloudBackendStack } = require("../../src/stacks/backend/MultiCloudBackendStack");
  const app = Testing.app();
  const base = new BaseStack(app, "base");
  const backend = new MultiCloudBackendStack(app, "backend");
  backend.addDependency(base);
  const frontend = new FrontendStack(app, "frontend");
  frontend.addDependency(base);
  expect(frontend.dependencies.map((s: any) => s.node.id)).toEqual(["base"]);
});
