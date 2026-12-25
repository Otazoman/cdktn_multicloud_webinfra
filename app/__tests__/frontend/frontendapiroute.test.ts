/**
 * API route of the frontend sites (API-23, src/config/frontend/sites.ts api):
 * each cloud's entry forwards /api and /api/* to the API of the same cloud,
 * with the X-Origin-Verify header when ORIGIN_VERIFY_TOKEN is set. Uses the
 * committed example site feweb (api enabled) with every cloud on.
 */
import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { awsStaticSiteConfigs } from "../../src/config/frontend/aws/staticsites";
import { frontendSiteConfigs } from "../../src/config/frontend/sites";
import { PUBLIC_DOMAIN as AWS_DOMAIN } from "../../src/config/shared/aws/common";
import { PUBLIC_DOMAIN as GOOGLE_DOMAIN } from "../../src/config/shared/google/common";
import { PUBLIC_DOMAIN as AZURE_DOMAIN } from "../../src/config/shared/azure/common";
import { apiRoutesOf } from "../../src/stacks/frontend/apiroute";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";

const TOKEN = "t0ken-value";
const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};
const one = (synth: any, type: string): any => {
  const all = Object.values(resourcesOf(synth, type));
  expect(all).toHaveLength(1);
  return all[0];
};

const savedOriginVerify = apiContainerConfig.originVerify;
const savedFeweb = structuredClone(frontendSiteConfigs[0]);
const savedAwsFeweb = structuredClone(awsStaticSiteConfigs[0]);

/** Synthesizes the frontend with every cloud on and the given token */
const synthWith = (token: string | undefined) => {
  apiContainerConfig.originVerify = { ...savedOriginVerify, token };
  try {
    return synthCase({ name: "frontend-apiroute", overrides: FEATURE_SETS.allOn }, "frontend");
  } finally {
    apiContainerConfig.originVerify = savedOriginVerify;
  }
};

afterEach(() => {
  frontendSiteConfigs[0] = structuredClone(savedFeweb);
  awsStaticSiteConfigs[0] = structuredClone(savedAwsFeweb);
});

test("the example site feweb has the API route", () => {
  expect(savedFeweb.name).toBe("feweb");
  expect(savedFeweb.api?.enabled).toBe(true);
});

describe("with ORIGIN_VERIFY_TOKEN", () => {
  let synth: any;
  beforeAll(() => {
    synth = synthWith(TOKEN);
  });

  test("AWS: a custom origin with the header and uncached /api, /api/* behaviors", () => {
    const distribution = one(synth, "aws_cloudfront_distribution");
    const api = distribution.origin.find((o: any) => o.custom_origin_config);
    expect(api.domain_name).toBe(`api.${AWS_DOMAIN}`);
    expect(api.custom_origin_config.origin_protocol_policy).toBe("https-only");
    expect(api.custom_header).toEqual([{ name: "X-Origin-Verify", value: TOKEN }]);
    expect(distribution.ordered_cache_behavior.map((b: any) => b.path_pattern)).toEqual(["/api", "/api/*"]);
    for (const behavior of distribution.ordered_cache_behavior) {
      expect(behavior.target_origin_id).toBe(api.origin_id);
      expect(behavior.allowed_methods).toContain("POST");
      expect(behavior.cache_policy_id).toBe("4135ea2d-6df8-44a3-9df3-4b5a84be39ad");
      expect(behavior.origin_request_policy_id).toBe("b689b0a8-53d0-40ab-baf2-68738e2966ac");
    }
  });

  test("Google Cloud: an internet NEG backend service with Host and the header, routed by the URL map", () => {
    const neg = one(synth, "google_compute_global_network_endpoint_group");
    expect(neg.network_endpoint_type).toBe("INTERNET_FQDN_PORT");
    expect(one(synth, "google_compute_global_network_endpoint").fqdn).toBe(`api.${GOOGLE_DOMAIN}`);
    const backend = one(synth, "google_compute_backend_service");
    expect(backend.protocol).toBe("HTTPS");
    expect(backend.load_balancing_scheme).toBe("EXTERNAL_MANAGED");
    expect(backend.custom_request_headers).toEqual([
      `Host: api.${GOOGLE_DOMAIN}`,
      `X-Origin-Verify: ${TOKEN}`,
    ]);
    const urlMap = Object.values(resourcesOf(synth, "google_compute_url_map")).find((m) => !m.default_url_redirect);
    expect(urlMap.host_rule).toEqual([{ hosts: ["*"], path_matcher: "pm-feweb" }]);
    expect(urlMap.path_matcher[0].default_service).toContain("google_compute_backend_bucket");
    expect(urlMap.path_matcher[0].path_rule).toEqual([
      { paths: ["/api", "/api/*"], service: expect.stringContaining("google_compute_backend_service") },
    ]);
  });

  test("Azure: an API backend pool with a probe, a path rule and the header rewrite", () => {
    const gw = one(synth, "azurerm_application_gateway");
    const pool = gw.backend_address_pool.find((p: any) => p.fqdns[0] === `api.${AZURE_DOMAIN}`);
    expect(pool).toBeDefined();
    const setting = gw.backend_http_settings.find((s: any) => s.host_name === `api.${AZURE_DOMAIN}`);
    expect(setting.protocol).toBe("Https");
    expect(gw.probe.find((p: any) => p.name === setting.probe_name).path).toBe("/healthz");
    // The response headers of the sets: frontendsecurityheaders.test.ts
    expect(gw.rewrite_rule_set.map((s: any) => s.name).sort()).toEqual(["api-headers-feweb", "static-headers-feweb"]);
    const apiSet = gw.rewrite_rule_set.find((s: any) => s.name === "api-headers-feweb");
    expect(apiSet.rewrite_rule).toEqual([
      {
        name: "api-headers-feweb-headers",
        rule_sequence: 100,
        request_header_configuration: [{ header_name: "X-Origin-Verify", header_value: TOKEN }],
        response_header_configuration: expect.any(Array),
      },
    ]);
    // Only the HTTPS listener routes by path; the HTTP listener redirects
    expect(gw.url_path_map).toHaveLength(1);
    expect(gw.url_path_map[0].path_rule).toEqual([
      expect.objectContaining({
        paths: ["/api", "/api/*"],
        backend_address_pool_name: pool.name,
        rewrite_rule_set_name: "api-headers-feweb",
      }),
    ]);
    const https = gw.request_routing_rule.find((r: any) => r.url_path_map_name);
    expect(https.rule_type).toBe("PathBasedRouting");
    expect(https.url_path_map_name).toBe(gw.url_path_map[0].name);
  });

  test("the public name's health checks use /api/readyz", () => {
    const checks = Object.values(resourcesOf(synth, "aws_route53_health_check"));
    expect(checks).toHaveLength(3);
    for (const check of checks) expect(check.resource_path).toBe("/api/readyz");
  });
});

test("without ORIGIN_VERIFY_TOKEN: the routes without the header", () => {
  const synth = synthWith(undefined);
  const api = one(synth, "aws_cloudfront_distribution").origin.find((o: any) => o.custom_origin_config);
  expect(api.custom_header).toBeUndefined();
  expect(one(synth, "google_compute_backend_service").custom_request_headers).toEqual([
    `Host: api.${GOOGLE_DOMAIN}`,
  ]);
  const gw = one(synth, "azurerm_application_gateway");
  // The sets exist for the security response headers only (frontendsecurityheaders.test.ts)
  for (const set of gw.rewrite_rule_set) {
    expect(set.rewrite_rule[0].request_header_configuration).toBeUndefined();
  }
  expect(JSON.stringify(synth)).not.toContain("X-Origin-Verify");
});

test("api off: no route, and the health checks use /", () => {
  frontendSiteConfigs[0] = { ...structuredClone(savedFeweb), api: undefined };
  const synth = synthWith(TOKEN);
  expect(one(synth, "aws_cloudfront_distribution").ordered_cache_behavior).toBeUndefined();
  expect(resourcesOf(synth, "google_compute_backend_service")).toEqual({});
  const urlMap = Object.values(resourcesOf(synth, "google_compute_url_map")).find((m) => !m.default_url_redirect);
  expect(urlMap.path_matcher).toBeUndefined();
  const gw = one(synth, "azurerm_application_gateway");
  expect(gw.url_path_map).toEqual([]);
  expect(gw.backend_address_pool).toHaveLength(1);
  for (const check of Object.values(resourcesOf(synth, "aws_route53_health_check"))) {
    expect(check.resource_path).toBe("/");
  }
  expect(JSON.stringify(synth)).not.toContain(TOKEN);
});

test("AWS: spaFallback cannot be combined with the API route", () => {
  awsStaticSiteConfigs[0] = {
    ...structuredClone(savedAwsFeweb),
    cloudfront: { ...savedAwsFeweb.cloudfront, spaFallback: true },
  };
  expect(() => synthWith(undefined)).toThrow("spaFallback cannot be combined with the API route");
});

describe("apiRoutesOf", () => {
  test("hostNames override the default api.<PUBLIC_DOMAIN>", () => {
    frontendSiteConfigs[0] = {
      ...structuredClone(savedFeweb),
      api: { enabled: true, hostNames: { google: "graphql.example.com" } },
    };
    expect(apiRoutesOf("google").feweb.hostName).toBe("graphql.example.com");
    expect(apiRoutesOf("aws").feweb.hostName).toBe(`api.${AWS_DOMAIN}`);
  });

  test("a static site used by two sites with different API host names stops the synthesis", () => {
    frontendSiteConfigs.push({
      ...structuredClone(savedFeweb),
      name: "feweb2",
      publicName: undefined,
      api: { enabled: true, hostNames: { aws: "other.example.com" } },
    });
    try {
      expect(() => apiRoutesOf("aws")).toThrow("different API host name");
    } finally {
      frontendSiteConfigs.pop();
    }
  });
});
