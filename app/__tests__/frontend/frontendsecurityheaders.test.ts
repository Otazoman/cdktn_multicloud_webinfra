/**
 * Security response headers of the frontend entries (FEAT-09 §10,
 * src/config/frontend/securityheaders.ts, src/stacks/frontend/securityheaders.ts).
 * Uses the committed example site feweb (API route on) with every cloud on.
 * The config is changed in memory for each test and restored afterwards.
 */
import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { frontendSecurityHeaders } from "../../src/config/frontend/securityheaders";
import { awsStaticSiteConfigs } from "../../src/config/frontend/aws/staticsites";
import { AzureFrontendAppGwSettings, azureFrontendAppGwConfigs } from "../../src/config/frontend/azure/appgateways";
import { AzureStaticSiteSettings, azureStaticSiteConfigs } from "../../src/config/frontend/azure/staticsites";
import { googleFrontendLbConfigs } from "../../src/config/frontend/google/loadbalancers";
import { googleStaticSiteConfigs } from "../../src/config/frontend/google/staticsites";
import { frontendSiteConfigs } from "../../src/config/frontend/sites";
import { PUBLIC_DOMAIN as AZURE_DOMAIN } from "../../src/config/shared/azure/common";
import { PUBLIC_DOMAIN as GOOGLE_DOMAIN } from "../../src/config/shared/google/common";
import { apiResponseHeaders, staticResponseHeaders } from "../../src/stacks/frontend/securityheaders";
import { clouds } from "../../src/config/commonsettings";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";

const TOKEN = "t0ken-value";
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; " +
  "base-uri 'none'; form-action 'self'; object-src 'none'";
const HSTS = "max-age=31536000";
const PERMISSIONS = "camera=(), microphone=(), geolocation=()";
const STATIC_NAMES = [
  "Content-Security-Policy",
  "Strict-Transport-Security",
  "X-Content-Type-Options",
  "Referrer-Policy",
  "Permissions-Policy",
  "X-Frame-Options",
];

const savedOriginVerify = apiContainerConfig.originVerify;
const savedHeaders = { ...frontendSecurityHeaders };
const savedAwsFeweb = structuredClone(awsStaticSiteConfigs[0]);
const savedFrontends = structuredClone(frontendSiteConfigs);
const savedAzureSites = [...azureStaticSiteConfigs];
const savedAzureGateways = [...azureFrontendAppGwConfigs];
const savedGoogleSites = [...googleStaticSiteConfigs];
const savedGoogleLbs = [...googleFrontendLbConfigs];

afterEach(() => {
  apiContainerConfig.originVerify = savedOriginVerify;
  Object.assign(frontendSecurityHeaders, savedHeaders);
  awsStaticSiteConfigs[0] = structuredClone(savedAwsFeweb);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, ...structuredClone(savedFrontends));
  azureStaticSiteConfigs.splice(0, azureStaticSiteConfigs.length, ...savedAzureSites);
  azureFrontendAppGwConfigs.splice(0, azureFrontendAppGwConfigs.length, ...savedAzureGateways);
  googleStaticSiteConfigs.splice(0, googleStaticSiteConfigs.length, ...savedGoogleSites);
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, ...savedGoogleLbs);
});

/** Synthesizes the frontend with every cloud on, with or without the origin token */
const synthWith = (token: string | undefined, overrides: Record<string, unknown> = FEATURE_SETS.allOn) => {
  apiContainerConfig.originVerify = { ...savedOriginVerify, token };
  return synthCase({ name: "frontend-securityheaders", overrides }, "frontend");
};

/** The same overrides with the frontend CI/CD off (its config names the example site feweb) */
const withoutCicd = (base: Record<string, any>) => ({
  ...base,
  clouds: Object.fromEntries(
    Object.entries(base.clouds ?? clouds).map(([cloud, value]: [string, any]) => [
      cloud,
      { ...value, features: { ...value.features, frontendCicd: false } },
    ]),
  ),
});

const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};
/** Terraform JSON writes a nested block as an array */
const block = (value: any): any => (Array.isArray(value) ? value[0] : value);

describe("the headers", () => {
  test("the values of design §10.1 and §10.2", () => {
    expect(frontendSecurityHeaders.enabled).toBe(true);
    expect(frontendSecurityHeaders.contentSecurityPolicy).toBe(CSP);
    expect(frontendSecurityHeaders.strictTransportSecurity).toBe(HSTS);
    expect(frontendSecurityHeaders.contentTypeOptions).toBe("nosniff");
    expect(frontendSecurityHeaders.referrerPolicy).toBe("strict-origin-when-cross-origin");
    expect(frontendSecurityHeaders.permissionsPolicy).toBe(PERMISSIONS);
    expect(frontendSecurityHeaders.frameOptions).toBe("DENY");
    expect(frontendSecurityHeaders.apiCacheControl).toBe("no-store");
  });

  test("static files: HSTS only with a certificate; no Cache-Control", () => {
    const withCert = staticResponseHeaders({ certificate: true });
    expect(withCert.map((h) => h.name)).toEqual(STATIC_NAMES);
    const withoutCert = staticResponseHeaders({ certificate: false });
    expect(withoutCert.map((h) => h.name)).toEqual(STATIC_NAMES.filter((n) => n !== "Strict-Transport-Security"));
    expect(withCert.find((h) => h.name === "Strict-Transport-Security")?.value).toBe(HSTS);
  });

  test("/api/*: the static headers and Cache-Control: no-store", () => {
    const api = apiResponseHeaders({ certificate: false });
    expect(api).toEqual([
      ...staticResponseHeaders({ certificate: false }),
      { name: "Cache-Control", value: "no-store" },
    ]);
  });

  test("enabled false: no headers at all", () => {
    frontendSecurityHeaders.enabled = false;
    expect(staticResponseHeaders({ certificate: true })).toEqual([]);
    expect(apiResponseHeaders({ certificate: true })).toEqual([]);
  });
});

describe("AWS (CloudFront response headers policies)", () => {
  test("with a certificate: the static policy and the API policy, HSTS in both", () => {
    const synth = synthWith(TOKEN);
    const policies = Object.entries(resourcesOf(synth, "aws_cloudfront_response_headers_policy"));
    expect(policies.map(([, p]) => p.name).filter((n) => n.endsWith("-security-headers"))).toHaveLength(1);
    expect(policies.map(([, p]) => p.name).filter((n) => n.endsWith("-api-headers"))).toHaveLength(1);
    expect(policies).toHaveLength(2);
    const staticPolicy = policies.find(([, p]) => p.name.endsWith("-security-headers"))![1];
    const security = block(staticPolicy.security_headers_config);
    expect(block(security.content_security_policy)).toEqual({ content_security_policy: CSP, override: true });
    expect(block(security.strict_transport_security)).toEqual({ access_control_max_age_sec: 31536000, override: true });
    expect(block(security.content_type_options)).toEqual({ override: true });
    expect(block(security.referrer_policy)).toEqual({ referrer_policy: "strict-origin-when-cross-origin", override: true });
    expect(block(security.frame_options)).toEqual({ frame_option: "DENY", override: true });
    expect(block(staticPolicy.custom_headers_config).items).toEqual([
      { header: "Permissions-Policy", value: PERMISSIONS, override: true },
    ]);
    const apiPolicy = policies.find(([, p]) => p.name.endsWith("-api-headers"))![1];
    expect(block(apiPolicy.custom_headers_config).items).toEqual([
      { header: "Permissions-Policy", value: PERMISSIONS, override: true },
      { header: "Cache-Control", value: "no-store", override: true },
    ]);
    expect(block(apiPolicy.security_headers_config).strict_transport_security).toBeDefined();

    const distribution = Object.values(resourcesOf(synth, "aws_cloudfront_distribution"))[0] as any;
    expect(distribution.default_cache_behavior.response_headers_policy_id).toEqual(
      expect.stringContaining("aws_cloudfront_response_headers_policy"),
    );
    for (const behavior of distribution.ordered_cache_behavior) {
      expect(behavior.response_headers_policy_id).toEqual(
        expect.stringContaining("aws_cloudfront_response_headers_policy"),
      );
      expect(behavior.response_headers_policy_id).not.toBe(distribution.default_cache_behavior.response_headers_policy_id);
    }
  });

  test("HSTS follows the configured value: includeSubDomains and preload", () => {
    const saved = frontendSecurityHeaders.strictTransportSecurity;
    try {
      frontendSecurityHeaders.strictTransportSecurity = "max-age=600; includeSubDomains; preload";
      const policies = Object.values(resourcesOf(synthWith(TOKEN), "aws_cloudfront_response_headers_policy"));
      expect(policies).toHaveLength(2);
      for (const policy of policies as any[]) {
        expect(block(block(policy.security_headers_config).strict_transport_security)).toEqual({
          access_control_max_age_sec: 600,
          include_subdomains: true,
          preload: true,
          override: true,
        });
      }
    } finally {
      frontendSecurityHeaders.strictTransportSecurity = saved;
    }
  });

  test("without a certificate: no HSTS in either policy", () => {
    // The public name needs a certificate: the example site has none without it
    awsStaticSiteConfigs[0].certificateConfig.enabled = false;
    delete frontendSiteConfigs[0].publicName;
    const synth = synthWith(TOKEN);
    for (const [, policy] of Object.entries(resourcesOf(synth, "aws_cloudfront_response_headers_policy"))) {
      expect(block((policy as any).security_headers_config).strict_transport_security).toBeUndefined();
    }
  });

  test("the API policy exists without ORIGIN_VERIFY_TOKEN", () => {
    const synth = synthWith(undefined);
    const names = Object.values(resourcesOf(synth, "aws_cloudfront_response_headers_policy")).map((p: any) => p.name);
    expect(names.filter((n: string) => n.endsWith("-api-headers"))).toHaveLength(1);
  });

  test("enabled false: no response headers policy and no policy reference", () => {
    frontendSecurityHeaders.enabled = false;
    const synth = synthWith(TOKEN);
    expect(resourcesOf(synth, "aws_cloudfront_response_headers_policy")).toEqual({});
    const distribution = Object.values(resourcesOf(synth, "aws_cloudfront_distribution"))[0] as any;
    expect(distribution.default_cache_behavior.response_headers_policy_id).toBeUndefined();
  });
});

describe("Google Cloud (customResponseHeaders)", () => {
  test("the static bucket and the API backend service get the headers; the URL maps do not", () => {
    const synth = synthWith(TOKEN);
    const buckets = Object.values(resourcesOf(synth, "google_compute_backend_bucket")) as any[];
    const bucket = buckets.find((b) => b.bucket_name?.includes("feweb"))!;
    expect(bucket.custom_response_headers).toEqual([
      `Content-Security-Policy: ${CSP}`,
      `Strict-Transport-Security: ${HSTS}`,
      "X-Content-Type-Options: nosniff",
      "Referrer-Policy: strict-origin-when-cross-origin",
      `Permissions-Policy: ${PERMISSIONS}`,
      "X-Frame-Options: DENY",
    ]);
    const api = Object.values(resourcesOf(synth, "google_compute_backend_service")).find(
      (s: any) => s.custom_request_headers?.includes(`X-Origin-Verify: ${TOKEN}`),
    ) as any;
    expect(api.custom_response_headers).toEqual([...bucket.custom_response_headers, "Cache-Control: no-store"]);
    for (const urlMap of Object.values(resourcesOf(synth, "google_compute_url_map")) as any[]) {
      expect(JSON.stringify(urlMap)).not.toContain("custom_response_headers");
      expect(JSON.stringify(urlMap)).not.toContain("header_action");
    }
  });

  test("enabled false: no customResponseHeaders", () => {
    frontendSecurityHeaders.enabled = false;
    const synth = synthWith(TOKEN);
    for (const type of ["google_compute_backend_bucket", "google_compute_backend_service"]) {
      for (const resource of Object.values(resourcesOf(synth, type)) as any[]) {
        expect(resource.custom_response_headers).toBeUndefined();
      }
    }
  });
});

describe("Azure (rewrite rule sets)", () => {
  test("the static set is on the listener's default route; the redirect listener has none", () => {
    const gw = Object.values(resourcesOf(synthWith(TOKEN), "azurerm_application_gateway"))[0] as any;
    const staticSet = gw.rewrite_rule_set.find((s: any) => s.name === "static-headers-feweb");
    expect(staticSet.rewrite_rule[0].response_header_configuration).toEqual(
      staticResponseHeaders({ certificate: true }).map((h) => ({ header_name: h.name, header_value: h.value })),
    );
    expect(staticSet.rewrite_rule[0].request_header_configuration).toBeUndefined();
    const rules = gw.request_routing_rule as any[];
    const redirect = rules.find((r) => r.redirect_configuration_name);
    expect(redirect.rewrite_rule_set_name).toBeUndefined();
    const pathRule = gw.url_path_map[0];
    expect(pathRule.default_rewrite_rule_set_name).toBe("static-headers-feweb");
    expect(pathRule.path_rule[0].rewrite_rule_set_name).toBe("api-headers-feweb");
  });

  test("the API set has the request header and the API response headers", () => {
    const gw = Object.values(resourcesOf(synthWith(TOKEN), "azurerm_application_gateway"))[0] as any;
    const apiSet = gw.rewrite_rule_set.find((s: any) => s.name === "api-headers-feweb");
    expect(apiSet.rewrite_rule[0].request_header_configuration).toEqual([
      { header_name: "X-Origin-Verify", header_value: TOKEN },
    ]);
    expect(apiSet.rewrite_rule[0].response_header_configuration).toEqual([
      ...staticResponseHeaders({ certificate: true }),
      { name: "Cache-Control", value: "no-store" },
    ].map((h) => ({ header_name: h.name, header_value: h.value })));
  });

  test("without ORIGIN_VERIFY_TOKEN the API set exists with the response headers only", () => {
    const gw = Object.values(resourcesOf(synthWith(undefined), "azurerm_application_gateway"))[0] as any;
    const apiSet = gw.rewrite_rule_set.find((s: any) => s.name === "api-headers-feweb");
    expect(apiSet.rewrite_rule[0].request_header_configuration).toBeUndefined();
    expect(apiSet.rewrite_rule[0].response_header_configuration).toHaveLength(7);
  });

  test("enabled false without a token: no rewrite rule set", () => {
    frontendSecurityHeaders.enabled = false;
    const gw = Object.values(resourcesOf(synthWith(undefined), "azurerm_application_gateway"))[0] as any;
    expect(gw.rewrite_rule_set).toBeUndefined();
    expect(gw.url_path_map[0].default_rewrite_rule_set_name).toBeUndefined();
  });
});

describe("shared load balancer and gateway, API route off", () => {
  test("API route off: no API policy, no /api behaviors, no API rewrite set (AWS, Google, Azure)", () => {
    frontendSiteConfigs[0].api = { enabled: false };
    const synth = synthWith(TOKEN);
    const names = Object.values(resourcesOf(synth, "aws_cloudfront_response_headers_policy")).map((p: any) => p.name);
    expect(names).toEqual([expect.stringMatching(/-security-headers$/)]);
    const distribution = Object.values(resourcesOf(synth, "aws_cloudfront_distribution"))[0] as any;
    expect(distribution.ordered_cache_behavior).toBeUndefined();
    expect(Object.keys(resourcesOf(synth, "google_compute_backend_service"))).toEqual([]);
    const gw = Object.values(resourcesOf(synth, "azurerm_application_gateway"))[0] as any;
    expect(gw.rewrite_rule_set.map((s: any) => s.name)).toEqual(["static-headers-feweb"]);
  });

  test("Google: a shared load balancer with two sites gives each bucket the headers", () => {
    googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, {
      build: true,
      name: "frontend-shared",
      certificateConfig: { enabled: true, mode: "CERTIFICATE_MANAGER" },
    });
    googleStaticSiteConfigs.splice(0, googleStaticSiteConfigs.length,
      { build: true, name: "site-a", location: "ASIA-NORTHEAST1", entry: { type: "shared", lbName: "frontend-shared" }, forceDestroy: false, hostName: `a.${GOOGLE_DOMAIN}` },
      { build: true, name: "site-b", location: "ASIA-NORTHEAST1", entry: { type: "shared", lbName: "frontend-shared" }, forceDestroy: false, hostName: `b.${GOOGLE_DOMAIN}` },
    );
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length);
    const synth = synthWith(undefined, withoutCicd(FEATURE_SETS.allOn));
    const buckets = Object.values(resourcesOf(synth, "google_compute_backend_bucket")) as any[];
    expect(buckets).toHaveLength(2);
    for (const bucket of buckets) {
      expect(bucket.custom_response_headers).toContain(`Strict-Transport-Security: ${HSTS}`);
      expect(bucket.custom_response_headers).toHaveLength(6);
    }
  });

  test("Azure: a shared gateway without a certificate: one set per site, no HSTS, each routing rule its own", () => {
    azureFrontendAppGwConfigs.splice(0, azureFrontendAppGwConfigs.length, {
      build: true,
      name: "frontend-appgw",
      sku: "Basic",
      capacity: 1,
      certificateConfig: { enabled: false, mode: "LETS_ENCRYPT" },
    } as AzureFrontendAppGwSettings);
    const shared = (name: string): AzureStaticSiteSettings => ({
      build: true,
      name,
      entry: { type: "shared", lbName: "frontend-appgw" },
      hostName: `${name}.${AZURE_DOMAIN}`,
    });
    azureStaticSiteConfigs.splice(0, azureStaticSiteConfigs.length, shared("site-a"), shared("site-b"));
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length,
      { build: true, name: "site-a", clouds: { azure: { staticSite: "site-a" } } },
      { build: true, name: "site-b", clouds: { azure: { staticSite: "site-b" } } },
    );
    const synth = synthWith(undefined, withoutCicd(FEATURE_SETS.allOn));
    const gw = Object.values(resourcesOf(synth, "azurerm_application_gateway"))[0] as any;
    const sets = gw.rewrite_rule_set.filter((s: any) => s.name.startsWith("static-headers-"));
    expect(sets.map((s: any) => s.name).sort()).toEqual(["static-headers-site-a", "static-headers-site-b"]);
    for (const set of sets) {
      const names = set.rewrite_rule[0].response_header_configuration.map((h: any) => h.header_name);
      expect(names).not.toContain("Strict-Transport-Security");
      expect(names).toHaveLength(5);
    }
    const attached = (gw.request_routing_rule as any[])
      .map((r) => r.rewrite_rule_set_name)
      .filter((n) => n !== undefined);
    expect(attached.sort()).toEqual(["static-headers-site-a", "static-headers-site-b"]);
  });
});

