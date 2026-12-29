/**
 * WAF and rate limits of the frontend's entry (FEAT-11 §5): the resources
 * synthesized with the frontend switches of src/config/shared/waf.ts. Default
 * settings create nothing; each cloud's switch adds its WAF to the frontend
 * only (never to the bucket, the backend stack or the API), and the limits and
 * the Azure SKU come from the settings.
 */
import { wafSettings, WafSettings } from "../../src/config/shared/waf";
import { frontendSiteConfigs } from "../../src/config/frontend/sites";
import { API_GATEWAY_WAF } from "../../src/config/shared/azure/applicationgateways";
import { frontendAzureWafConfig } from "../../src/config/frontend/azure/appgateways";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";
import { frontendWafProblems } from "../../src/shared/waf";

const savedWaf = structuredClone(wafSettings);
const savedApiRoutes = frontendSiteConfigs.map((site) => site.api);

/** Applies a change to the WAF settings for the next synthesis */
function useSettings(change: (waf: WafSettings) => void) {
  change(wafSettings);
}

/**
 * Reads a path through Terraform JSON: a block is an object or a one-element
 * array, depending on the resource, so each step accepts both.
 */
const at = (value: any, ...path: string[]): any =>
  path.reduce((v, key) => (Array.isArray(v) ? v[0] : v)?.[key], value);

afterEach(() => {
  wafSettings.api = structuredClone(savedWaf.api);
  wafSettings.frontend = structuredClone(savedWaf.frontend);
  frontendSiteConfigs.forEach((site, i) => {
    site.api = savedApiRoutes[i];
  });
  jest.restoreAllMocks();
});

const backend = () => synthCase({ name: "frontendwaf-backend", overrides: FEATURE_SETS.allOn }, "backend");
const frontend = () => synthCase({ name: "frontendwaf-frontend", overrides: FEATURE_SETS.allOn }, "frontend");
const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};
const one = (synth: any, type: string): any => {
  const all = Object.values(resourcesOf(synth, type));
  expect(all).toHaveLength(1);
  return all[0];
};

describe("default settings", () => {
  test("the frontend creates no WAF, no Cloud Armor policy and no rate limit rule", () => {
    const synth = frontend();
    expect(resourcesOf(synth, "aws_wafv2_web_acl")).toEqual({});
    expect(resourcesOf(synth, "google_compute_security_policy")).toEqual({});
    expect(resourcesOf(synth, "azurerm_web_application_firewall_policy")).toEqual({});
    expect(JSON.stringify(synth)).not.toContain("RateLimitRule");
    expect(JSON.stringify(synth)).not.toContain("frontend-all-rate-limit");
    expect(JSON.stringify(synth)).not.toContain("FrontendAllRateLimit");
  });

  test("the Azure gateways stay Basic: no firewall policy, the Basic TLS policy", () => {
    const gateways = Object.values(resourcesOf(frontend(), "azurerm_application_gateway")) as any[];
    expect(gateways.length).toBeGreaterThan(0);
    for (const gw of gateways) {
      expect(at(gw, "sku", "name")).toBe("Basic");
      expect(gw.firewall_policy_id).toBeUndefined();
      expect(at(gw, "ssl_policy", "policy_name")).toBe("AppGwSslPolicy20170401S");
    }
  });
});

describe("AWS frontend WAF on", () => {
  beforeEach(() => useSettings((waf) => {
    waf.frontend.aws.enabled = true;
  }));

  test("one CLOUDFRONT web ACL in us-east-1 with a default allow", () => {
    const acl = one(frontend(), "aws_wafv2_web_acl");
    // The pattern of the AWS API (no parentheses), which terraform validate does not check
    expect(acl.description).toMatch(/^[\w+=:#@/\-,.][\w+=:#@/\-,.\s]+[\w+=:#@/\-,.]$/);
    expect(acl.scope).toBe("CLOUDFRONT");
    expect(acl.provider).toBe("aws.us-east-1");
    expect(acl.default_action).toEqual({ allow: {} });
  });

  test("one rate-based rule per client IP, no scope-down, 429, window and limit from the settings", () => {
    const acl = one(frontend(), "aws_wafv2_web_acl");
    expect(acl.rule).toHaveLength(1);
    const [rule] = acl.rule;
    expect(at(rule, "action", "block", "custom_response", "response_code")).toBe(429);
    const rate = at(rule, "statement", "rate_based_statement");
    expect(rate.aggregate_key_type).toBe("IP");
    expect(rate.scope_down_statement).toBeUndefined();
    expect(rate.forwarded_ip_config).toBeUndefined();
    expect(rate.limit).toBe(wafSettings.frontend.rateLimits.all);
    expect(rate.evaluation_window_sec).toBe(wafSettings.frontend.rateLimits.windowSeconds);
  });

  test("the cookies and the authorization header stay out of the samples", () => {
    const acl = one(frontend(), "aws_wafv2_web_acl");
    expect(at(acl, "data_protection_config", "data_protection", "field", "field_keys")).toEqual([
      "cookie",
      "authorization",
    ]);
    expect(acl.lifecycle).toEqual({ create_before_destroy: true });
  });

  test("every CloudFront distribution is attached to the web ACL, and nothing else is", () => {
    const synth = frontend();
    const acl = one(synth, "aws_wafv2_web_acl");
    const distributions = Object.values(resourcesOf(synth, "aws_cloudfront_distribution")) as any[];
    expect(distributions.length).toBeGreaterThan(0);
    for (const distribution of distributions) {
      expect(distribution.web_acl_id).toBe(`\${aws_wafv2_web_acl.${Object.keys(resourcesOf(synth, "aws_wafv2_web_acl"))[0]}.arn}`);
    }
    expect(acl).toBeDefined();
    expect(resourcesOf(synth, "aws_wafv2_web_acl_association")).toEqual({});
  });

  test("the backend stack gets no web ACL", () => {
    const synth = backend();
    expect(resourcesOf(synth, "aws_wafv2_web_acl")).toEqual({});
    expect(resourcesOf(synth, "aws_wafv2_web_acl_association")).toEqual({});
  });

  test("the other clouds are not touched", () => {
    const synth = frontend();
    expect(resourcesOf(synth, "google_compute_security_policy")).toEqual({});
    expect(resourcesOf(synth, "azurerm_web_application_firewall_policy")).toEqual({});
  });
});

describe("Google frontend WAF on", () => {
  beforeEach(() => useSettings((waf) => {
    waf.frontend.google.enabled = true;
  }));

  test("one global CLOUD_ARMOR policy: a throttle per IP, 429, then the default allow", () => {
    const policy = one(frontend(), "google_compute_security_policy");
    expect(policy.type).toBe("CLOUD_ARMOR");
    expect(policy.rule.map((r: any) => r.priority)).toEqual([1000, 2147483647]);
    const [throttle, allow] = policy.rule;
    expect(throttle.action).toBe("throttle");
    expect(throttle.match).toEqual({ versioned_expr: "SRC_IPS_V1", config: { src_ip_ranges: ["*"] } });
    expect(throttle.rate_limit_options.enforce_on_key).toBe("IP");
    expect(throttle.rate_limit_options.conform_action).toBe("allow");
    expect(throttle.rate_limit_options.exceed_action).toBe("deny(429)");
    expect(throttle.rate_limit_options.rate_limit_threshold).toEqual({
      count: wafSettings.frontend.rateLimits.all,
      interval_sec: wafSettings.frontend.rateLimits.windowSeconds,
    });
    expect(allow.action).toBe("allow");
    expect(policy.lifecycle).toEqual({ create_before_destroy: true });
  });

  test("the /api backend service has the policy and request logs (sample rate 1)", () => {
    const synth = frontend();
    const policy = one(synth, "google_compute_security_policy");
    const services = Object.entries(resourcesOf(synth, "google_compute_backend_service"));
    expect(services.length).toBeGreaterThan(0);
    for (const [key, service] of services) {
      expect(key).toContain("api");
      expect(service.security_policy).toBe(`\${google_compute_security_policy.frontend-armor.id}`);
      expect(service.log_config).toEqual({ enable: true, sample_rate: 1 });
    }
    expect(policy.name).toBeDefined();
  });

  test("the bucket of the static files gets no policy and no log config", () => {
    const buckets = Object.values(resourcesOf(frontend(), "google_compute_backend_bucket")) as any[];
    expect(buckets.length).toBeGreaterThan(0);
    for (const bucket of buckets) {
      expect(bucket.security_policy).toBeUndefined();
      expect(bucket.log_config).toBeUndefined();
    }
  });

  test("the backend stack gets no policy", () => {
    expect(resourcesOf(backend(), "google_compute_security_policy")).toEqual({});
  });

  test("without an API route: a warning and no policy", () => {
    frontendSiteConfigs.forEach((site) => {
      site.api = undefined;
    });
    const warnings: string[] = [];
    const synth = synthCase(
      { name: "frontendwaf-no-api", overrides: FEATURE_SETS.allOn, onWarn: (m) => warnings.push(m) },
      "frontend",
    );
    expect(resourcesOf(synth, "google_compute_security_policy")).toEqual({});
    expect(warnings.some((m) => m.includes("no built static site has an API route"))).toBe(true);
  });
});

describe("Azure frontend WAF on", () => {
  beforeEach(() => useSettings((waf) => {
    waf.frontend.azure.enabled = true;
  }));

  test("the entry gateways are WAF_v2 with the TLS policy of WAF_v2 and capacity 1", () => {
    const gateways = Object.values(resourcesOf(frontend(), "azurerm_application_gateway")) as any[];
    expect(gateways.length).toBeGreaterThan(0);
    for (const gw of gateways) {
      expect(at(gw, "sku", "name")).toBe("WAF_v2");
      expect(at(gw, "sku", "tier")).toBe("WAF_v2");
      expect(at(gw, "sku", "capacity")).toBe(1);
      expect(gw.firewall_policy_id).toBeDefined();
      expect(at(gw, "ssl_policy", "policy_name")).toBe("AppGwSslPolicy20220101");
    }
  });

  test("one policy per gateway: DRS 2.2, Prevention, the API's body limits and disabled rules", () => {
    const policies = Object.values(resourcesOf(frontend(), "azurerm_web_application_firewall_policy")) as any[];
    expect(policies.length).toBeGreaterThan(0);
    for (const policy of policies) {
      expect(at(policy, "policy_settings", "mode")).toBe("Prevention");
      expect(at(policy, "policy_settings", "request_body_check")).toBe(true);
      expect(at(policy, "policy_settings", "max_request_body_size_in_kb")).toBe(128);
      const [set] = policy.managed_rules.managed_rule_set;
      expect(set.type).toBe("Microsoft_DefaultRuleSet");
      expect(set.version).toBe("2.2");
    }
    // One source with the API gateways' WAF
    expect(frontendAzureWafConfig).toBe(API_GATEWAY_WAF);
  });

  test("one rate limit rule per client address, Block, window and limit from the settings", () => {
    const policies = Object.values(resourcesOf(frontend(), "azurerm_web_application_firewall_policy")) as any[];
    for (const policy of policies) {
      expect(policy.custom_rules).toHaveLength(1);
      const [rule] = policy.custom_rules;
      expect(rule.name).toBe("FrontendAllRateLimit");
      expect(rule.rule_type).toBe("RateLimitRule");
      expect(rule.action).toBe("Block");
      expect(rule.group_rate_limit_by).toBe("ClientAddr");
      expect(rule.rate_limit_duration).toBe("FiveMins");
      expect(rule.rate_limit_threshold).toBe(wafSettings.frontend.rateLimits.all);
      expect(rule.match_conditions).toEqual([
        {
          match_variables: [{ variable_name: "RemoteAddr" }],
          operator: "IPMatch",
          negation_condition: true,
          match_values: ["255.255.255.255/32"],
        },
      ]);
    }
  });

  test("the WAF log goes to the frontend workspace only, and only for the WAF_v2 gateways", () => {
    const synth = frontend();
    const workspaces = Object.keys(resourcesOf(synth, "azurerm_log_analytics_workspace"));
    const settings = Object.values(resourcesOf(synth, "azurerm_monitor_diagnostic_setting")) as any[];
    for (const setting of settings) {
      expect(setting.enabled_log).toEqual([{ category: "ApplicationGatewayFirewallLog" }]);
      expect(workspaces.length).toBeGreaterThan(0);
      expect(setting.log_analytics_workspace_id).toContain("azurerm_log_analytics_workspace.");
    }
    expect(settings.length).toBe(
      Object.values(resourcesOf(synth, "azurerm_application_gateway")).length,
    );
  });

  test("the backend stack gets no frontend policy (its API gateways keep their own)", () => {
    const names = Object.keys(resourcesOf(backend(), "azurerm_web_application_firewall_policy"));
    expect(names.every((name) => name.startsWith("waf-policy-plain-https-appgw"))).toBe(true);
  });
});

describe("limits come from the settings", () => {
  test("window and limit of every cloud follow frontend.rateLimits", () => {
    useSettings((waf) => {
      waf.frontend.aws.enabled = true;
      waf.frontend.google.enabled = true;
      waf.frontend.azure.enabled = true;
      waf.frontend.rateLimits = { windowSeconds: 60, all: 4500 };
    });
    const synth = frontend();
    const acl = one(synth, "aws_wafv2_web_acl");
    expect(acl.rule[0].statement.rate_based_statement).toMatchObject({ limit: 4500, evaluation_window_sec: 60 });
    const policy = one(synth, "google_compute_security_policy");
    expect(policy.rule[0].rate_limit_options.rate_limit_threshold).toEqual({ count: 4500, interval_sec: 60 });
    const waf = Object.values(resourcesOf(synth, "azurerm_web_application_firewall_policy")) as any[];
    expect(waf[0].custom_rules[0]).toMatchObject({ rate_limit_duration: "OneMin", rate_limit_threshold: 4500 });
  });
});

describe("each cloud's switch", () => {
  test("only the Azure switch: the Azure gateways are WAF_v2, the other clouds have no frontend WAF", () => {
    useSettings((waf) => {
      waf.frontend.azure.enabled = true;
    });
    const synth = frontend();
    expect(resourcesOf(synth, "aws_wafv2_web_acl")).toEqual({});
    expect(resourcesOf(synth, "google_compute_security_policy")).toEqual({});
    expect(Object.keys(resourcesOf(synth, "azurerm_application_gateway")).length).toBeGreaterThan(0);
  });

  test("the frontend switches do not change the backend stack", () => {
    const off = backend();
    useSettings((waf) => {
      waf.frontend.aws.enabled = true;
      waf.frontend.google.enabled = true;
      waf.frontend.azure.enabled = true;
    });
    expect(backend()).toEqual(off);
  });

  test("no ORIGIN_VERIFY_TOKEN is needed for the frontend WAF", () => {
    const savedToken = process.env.ORIGIN_VERIFY_TOKEN;
    delete process.env.ORIGIN_VERIFY_TOKEN;
    try {
      useSettings((waf) => {
        waf.frontend.aws.enabled = true;
      });
      expect(() => frontend()).not.toThrow();
    } finally {
      if (savedToken !== undefined) process.env.ORIGIN_VERIFY_TOKEN = savedToken;
    }
  });
});

describe("settings checks", () => {
  test("the window must be 60 or 300 seconds", () => {
    useSettings((waf) => {
      waf.frontend.rateLimits.windowSeconds = 120;
    });
    expect(() => frontend()).toThrow(/frontend\.rateLimits\.windowSeconds must be 60 or 300/);
  });

  test("the limit must be a whole number of 1 or more", () => {
    for (const all of [0, -5, 1.5, Number.NaN]) {
      useSettings((waf) => {
        waf.frontend.rateLimits.all = all;
      });
      expect(frontendWafProblems().join("\n")).toMatch(/frontend\.rateLimits\.all must be a whole number of 1 or more/);
    }
  });

  test("with the AWS frontend WAF on, the limit must be 10 or more", () => {
    useSettings((waf) => {
      waf.frontend.aws.enabled = true;
      waf.frontend.rateLimits.all = 5;
    });
    expect(() => frontend()).toThrow(/frontend\.rateLimits\.all must be 10 or more with the AWS frontend WAF on/);
  });

  test("the AWS minimum applies only when the AWS frontend WAF is on", () => {
    useSettings((waf) => {
      waf.frontend.rateLimits.all = 5;
    });
    expect(frontendWafProblems()).toEqual([]);
  });

  test("the error names the setting and the file, and the default settings are valid", () => {
    expect(frontendWafProblems()).toEqual([]);
    useSettings((waf) => {
      waf.frontend.rateLimits.windowSeconds = 90;
    });
    let message = "";
    try {
      frontend();
    } catch (e: any) {
      message = String(e.message);
    }
    expect(message).toContain("src/config/shared/waf.ts");
    expect(message).toContain("frontend.rateLimits.windowSeconds");
  });
});
