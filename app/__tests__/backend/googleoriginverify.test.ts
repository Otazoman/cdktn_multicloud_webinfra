/**
 * Origin check at the Google Cloud regional load balancer (FEAT-09 §2, §4, §6):
 * with ORIGIN_VERIFY_TOKEN, the URL map of a REGIONAL load balancer whose
 * cloudloadbalancing.ts entry has verifyOrigin answers 403 without the
 * X-Origin-Verify header, except the exempt paths (apicontainer.ts originVerify).
 * The uptime check of /readyz is an exempt path, so it stays.
 */
import { Testing } from "cdktn";
import { ComputeNetwork } from "@cdktn/provider-google/lib/compute-network";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { createGoogleLbResources, GcpLbConfig } from "../../src/constructs/loadbalancer/googlelb";
import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { gcpLbConfigs } from "../../src/config/shared/google/cloudloadbalancing";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";

const TOKEN = "0123456789abcdef".repeat(4);
const HEADER = "X-Origin-Verify";
const EXEMPT_PATHS = ["/", "/healthz", "/readyz", "/api", "/api/", "/api/healthz", "/api/readyz"];
// As synthesized (Terraform argument names)
const DEFAULT_SERVICE = "${google_compute_region_backend_service.be-run-backend.id}";
const EXPECTED_PATH_MATCHER = {
  name: "origin-verify",
  default_service: DEFAULT_SERVICE,
  route_rules: [
    {
      priority: 1,
      service: DEFAULT_SERVICE,
      match_rules: [{ prefix_match: "/", header_matches: [{ header_name: HEADER, exact_match: TOKEN }] }],
    },
    {
      priority: 2,
      service: DEFAULT_SERVICE,
      match_rules: EXEMPT_PATHS.map((path) => ({ full_path_match: path })),
    },
    {
      priority: 3,
      match_rules: [{ prefix_match: "/" }],
      route_action: {
        weighted_backend_services: [{ backend_service: DEFAULT_SERVICE, weight: 100 }],
        fault_injection_policy: { abort: { http_status: 403, percentage: 100 } },
      },
    },
  ],
};

const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};

const savedOriginVerify = apiContainerConfig.originVerify;
const snapshots = gcpLbConfigs.map((c) => structuredClone(c));
const stageOriginal = process.env.BUILD_STAGE;

afterEach(() => {
  gcpLbConfigs.forEach((c, i) => {
    Object.keys(c).forEach((k) => delete (c as any)[k]);
    Object.assign(c, structuredClone(snapshots[i]));
  });
  apiContainerConfig.originVerify = savedOriginVerify;
  process.env.BUILD_STAGE = stageOriginal;
});

/** The construct alone: one regional LB with a serverless NEG backend */
function synthLb(config: Partial<GcpLbConfig> = {}) {
  return JSON.parse(Testing.synthScope((scope) => {
    const provider = new GoogleProvider(scope, "google", { project: "unit-project", region: "asia-northeast1" });
    const vpc = new ComputeNetwork(scope, "vpc", { provider, name: "unit-vpc" });
    const base: GcpLbConfig = {
      name: "unit-lb",
      project: "unit-project",
      loadBalancerType: "REGIONAL",
      region: "asia-northeast1",
      backends: [
        {
          name: "run-backend",
          protocol: "HTTP",
          loadBalancingScheme: "EXTERNAL_MANAGED",
          cloudRunServiceName: "unit-service",
        },
      ],
      defaultBackendName: "run-backend",
      reserveStaticIp: false,
      protocol: "HTTP",
      port: 80,
      networkTier: "PREMIUM",
      loadBalancingScheme: "EXTERNAL_MANAGED",
      ...config,
    };
    createGoogleLbResources(scope, provider, base, vpc);
  }));
}

const urlMapOf = (synth: any) => resourcesOf(synth, "google_compute_region_url_map")["urlmap-unit-lb"];

describe("regional URL map with requiredHeader (FEAT-09 §2, §6)", () => {
  const requiredHeader = { name: HEADER, value: TOKEN, exemptPaths: EXEMPT_PATHS };

  test("the host rule sends every host to the origin-verify path matcher", () => {
    const urlMap = urlMapOf(synthLb({ requiredHeader }));
    expect(urlMap.host_rule).toEqual([{ hosts: ["*"], path_matcher: "origin-verify" }]);
  });

  test("the path matcher: header rule, exempt paths, then 403 by fault injection", () => {
    const urlMap = urlMapOf(synthLb({ requiredHeader }));
    expect(urlMap.path_matcher).toEqual([EXPECTED_PATH_MATCHER]);
  });

  test("the URL map keeps its name, its construct ID and its default service", () => {
    const synth = synthLb({ requiredHeader });
    const urlMap = urlMapOf(synth);
    expect(Object.keys(resourcesOf(synth, "google_compute_region_url_map"))).toEqual(["urlmap-unit-lb"]);
    expect(urlMap.name).toBe("unit-lb");
    expect(urlMap.default_service).toBe(DEFAULT_SERVICE);
  });

  test("the token is in the URL map only, and the 403 has no other rule", () => {
    const synth = synthLb({ requiredHeader });
    const text = JSON.stringify(synth);
    expect(text.split(TOKEN)).toHaveLength(2);
    expect(Object.keys(resourcesOf(synth, "google_compute_region_url_map"))).toHaveLength(1);
  });
});

describe("regional URL map without requiredHeader: as before", () => {
  test("only the default service, no host rule and no path matcher", () => {
    const synth = synthLb();
    const urlMap = urlMapOf(synth);
    expect(urlMap).toMatchObject({ name: "unit-lb", region: "asia-northeast1", default_service: DEFAULT_SERVICE });
    expect(urlMap.host_rule).toBeUndefined();
    expect(urlMap.path_matcher).toBeUndefined();
    expect(JSON.stringify(synth)).not.toContain(HEADER);
  });
});

describe("regional URL map: configuration errors", () => {
  const requiredHeader = { name: HEADER, value: TOKEN, exemptPaths: EXEMPT_PATHS };

  test("a GLOBAL load balancer cannot require the header", () => {
    expect(() =>
      synthLb({ loadBalancerType: "GLOBAL", region: undefined, requiredHeader }),
    ).toThrow(/verifyOrigin is supported on REGIONAL load balancers only \(src\/config\/shared\/google\/cloudloadbalancing\.ts\)/);
  });

  test("hostRules or pathMatchers cannot be combined with requiredHeader", () => {
    expect(() =>
      synthLb({ requiredHeader, hostRules: [{ hosts: ["example.com"], pathMatcher: "other" }] }),
    ).toThrow(/cannot be set/);
    expect(() =>
      synthLb({
        requiredHeader,
        pathMatchers: [{ name: "other", defaultBackendName: "run-backend", pathRules: [] }],
      }),
    ).toThrow(/cannot be set/);
  });
});

describe("stack: origin check on the Google API (verifyOrigin)", () => {
  /** The HTTPS regional LB is built (its certificate is the test certificate of the repo) */
  const synthStack = (token: string | undefined, stage: string, overrides: Record<string, unknown> = {}) => {
    apiContainerConfig.originVerify = { ...savedOriginVerify, token };
    process.env.BUILD_STAGE = stage;
    return synthCase({ name: `googleoriginverify-${stage}`, overrides: { ...FEATURE_SETS.allOn, ...overrides } }, "backend");
  };
  const httpsUrlMap = (synth: any) =>
    Object.values(resourcesOf(synth, "google_compute_region_url_map")).find((m: any) => m.name === "run-regional-https-lb") as any;

  test("with the token: the URL map of the HTTPS regional LB checks the header", () => {
    const synth = synthStack(TOKEN, "1");
    const urlMap = httpsUrlMap(synth);
    expect(urlMap.host_rule).toEqual([{ hosts: ["*"], path_matcher: "origin-verify" }]);
    expect(urlMap.path_matcher).toHaveLength(1);
    // The HTTPS LB's backend service (run-https-backend), otherwise the same rules
    expect(urlMap.path_matcher[0].route_rules).toEqual(
      JSON.parse(JSON.stringify(EXPECTED_PATH_MATCHER.route_rules).split("be-run-backend").join("be-run-https-backend")),
    );
    // verifyOrigin itself is not a Terraform argument
    expect(JSON.stringify(synth)).not.toContain("verify_origin");
  }, 120000);

  test("without the token: no origin check, the URL map has no host rule", () => {
    const synth = synthStack(undefined, "1");
    const urlMap = httpsUrlMap(synth);
    expect(urlMap.host_rule).toBeUndefined();
    expect(urlMap.path_matcher).toBeUndefined();
    expect(urlMap.default_service).toBe("${google_compute_region_backend_service.be-run-https-backend.id}");
    expect(JSON.stringify(synth)).not.toContain(HEADER);
  }, 120000);

  test("verifyOrigin off: no origin check even with the token", () => {
    const httpsLb = gcpLbConfigs.find((c) => c.name === "run-regional-https-lb")!;
    httpsLb.verifyOrigin = false;
    const synth = synthStack(TOKEN, "1");
    const urlMap = httpsUrlMap(synth);
    expect(urlMap.host_rule).toBeUndefined();
    expect(urlMap.path_matcher).toBeUndefined();
    // The AWS ALB still has its own check: only the Google resources are looked at
    expect(JSON.stringify(resourcesOf(synth, "google_compute_region_url_map"))).not.toContain(HEADER);
  }, 120000);

  test("the uptime check of /readyz is still created at stage 3 (its path is exempt)", () => {
    const synth = synthStack(TOKEN, "3");
    const checks = Object.values(resourcesOf(synth, "google_monitoring_uptime_check_config")) as any[];
    const check = checks.find((c) => c.display_name === "run-regional-https-lb-readyz");
    expect(check).toBeDefined();
    expect(check.http_check.path).toBe("/readyz");
    // The check uses the FQDN of the LB (dnsConfig), as the uptime check of the API
    expect(check.monitored_resource.labels.host).toMatch(/^api\./);
  }, 120000);

  test("the exempt paths are the list of the API's own check (FEAT-09 §4)", () => {
    expect(apiContainerConfig.originVerify.exemptPaths).toEqual(EXEMPT_PATHS);
  });
});
