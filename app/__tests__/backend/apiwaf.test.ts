/**
 * WAF and rate limits of the API (FEAT-11 §2-§4): the resources synthesized with
 * the switches of src/config/shared/waf.ts. Default settings create nothing;
 * each cloud's switch adds its WAF; the frontend sets the client address only
 * when the matching rate limits are on.
 */
import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { wafSettings, WafSettings } from "../../src/config/shared/waf";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";
import { CLIENT_IP_FUNCTION_CODE } from "../../src/constructs/waf/awswafv2";

const TOKEN = "0123456789abcdef".repeat(4);
const savedWaf = structuredClone(wafSettings.api);
const savedOriginVerify = apiContainerConfig.originVerify;

/** Applies a change to the WAF settings and the token (null: no token) for the next synthesis */
function useSettings(change: (api: WafSettings["api"]) => void, token: string | null = TOKEN) {
  change(wafSettings.api);
  apiContainerConfig.originVerify = { ...savedOriginVerify, token: token ?? undefined };
}

/**
 * Reads a path through Terraform JSON: a block is an object or a one-element
 * array, depending on the resource, so each step accepts both.
 */
const at = (value: any, ...path: string[]): any =>
  path.reduce((v, key) => (Array.isArray(v) ? v[0] : v)?.[key], value);

afterEach(() => {
  wafSettings.api = structuredClone(savedWaf);
  apiContainerConfig.originVerify = savedOriginVerify;
});

const backend = () => synthCase({ name: "apiwaf-backend", overrides: FEATURE_SETS.allOn }, "backend");
const frontend = () => synthCase({ name: "apiwaf-frontend", overrides: FEATURE_SETS.allOn }, "frontend");
const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};
const one = (synth: any, type: string): any => {
  const all = Object.values(resourcesOf(synth, type));
  expect(all).toHaveLength(1);
  return all[0];
};

describe("default settings", () => {
  test("the backend creates no WAF resource and no rate limit rule", () => {
    const synth = backend();
    expect(resourcesOf(synth, "aws_wafv2_web_acl")).toEqual({});
    expect(resourcesOf(synth, "aws_wafv2_web_acl_association")).toEqual({});
    expect(resourcesOf(synth, "google_compute_region_security_policy")).toEqual({});
    expect(JSON.stringify(synth)).not.toContain("RateLimitRule");
  });

  test("the frontend creates no CloudFront function and sets no client address header", () => {
    const synth = frontend();
    expect(resourcesOf(synth, "aws_cloudfront_function")).toEqual({});
    expect(JSON.stringify(synth)).not.toContain("X-Client-Ip");
    expect(JSON.stringify(synth)).not.toContain("X-Forwarded-For");
  });
});

describe("AWS WAF on", () => {
  beforeEach(() => useSettings((api) => {
    api.aws.enabled = true;
  }));

  test("one regional web ACL, associated with the ALB that checks the origin header", () => {
    const synth = backend();
    const acl = one(synth, "aws_wafv2_web_acl");
    // The pattern of the AWS API (no parentheses), which terraform validate does not check
    expect(acl.description).toMatch(/^[\w+=:#@/\-,.][\w+=:#@/\-,.\s]+[\w+=:#@/\-,.]$/);
    expect(acl.scope).toBe("REGIONAL");
    // managed-https-alb is built and verifies the origin; plain-http-alb is not built
    const associations = Object.values(resourcesOf(synth, "aws_wafv2_web_acl_association"));
    expect(associations).toHaveLength(1);
    expect((associations[0] as any).web_acl_arn).toBeDefined();
  });

  test("rule order: login limit, all-requests limit, then the three managed groups", () => {
    const acl = one(backend(), "aws_wafv2_web_acl");
    expect(acl.rule.map((r: any) => r.name)).toEqual([
      "api-login-rate-limit",
      "api-all-rate-limit",
      "AWSManagedRulesCommonRuleSet",
      "AWSManagedRulesKnownBadInputsRuleSet",
      "AWSManagedRulesSQLiRuleSet",
    ]);
  });

  test("rate rules: 429, forwarded IP from X-Client-Ip, window and limits from the settings", () => {
    const acl = one(backend(), "aws_wafv2_web_acl");
    const [login, all] = acl.rule;
    for (const rule of [login, all]) {
      expect(at(rule, "action", "block", "custom_response", "response_code")).toBe(429);
      expect(at(rule, "statement", "rate_based_statement", "aggregate_key_type")).toBe("FORWARDED_IP");
      expect(at(rule, "statement", "rate_based_statement", "evaluation_window_sec")).toBe(
        wafSettings.api.rateLimits.windowSeconds,
      );
      expect(at(rule, "statement", "rate_based_statement", "forwarded_ip_config", "fallback_behavior")).toBe("MATCH");
      expect(at(rule, "statement", "rate_based_statement", "forwarded_ip_config", "header_name")).toBe("X-Client-Ip");
    }
    expect(at(login, "statement", "rate_based_statement", "limit")).toBe(wafSettings.api.rateLimits.login);
    expect(at(all, "statement", "rate_based_statement", "limit")).toBe(wafSettings.api.rateLimits.all);
  });

  test("scope-down: the exact origin header; the login rule also needs the path to end with /auth/login", () => {
    const acl = one(backend(), "aws_wafv2_web_acl");
    const [login, all] = acl.rule;
    const allScope = at(all, "statement", "rate_based_statement", "scope_down_statement", "byte_match_statement");
    expect(allScope.search_string).toBe(TOKEN);
    expect(allScope.positional_constraint).toBe("EXACTLY");
    expect(at(allScope, "field_to_match", "single_header", "name")).toBe("x-origin-verify");

    const [headerPart, pathPart] = at(login, "statement", "rate_based_statement", "scope_down_statement", "and_statement", "statement");
    expect(at(headerPart, "byte_match_statement", "search_string")).toBe(TOKEN);
    expect(at(pathPart, "byte_match_statement", "search_string")).toBe("/auth/login");
    expect(at(pathPart, "byte_match_statement", "positional_constraint")).toBe("ENDS_WITH");
    expect(at(pathPart, "byte_match_statement", "field_to_match", "uri_path")).toBeDefined();
  });

  test("log mode: managed groups count; SizeRestrictions_BODY counts in every mode", () => {
    const acl = one(backend(), "aws_wafv2_web_acl");
    const groups = acl.rule.slice(2);
    for (const group of groups) {
      expect(at(group, "override_action", "count")).toBeDefined();
      expect(at(group, "override_action", "none")).toBeUndefined();
    }
    expect(at(groups[0], "statement", "managed_rule_group_statement", "rule_action_override")).toEqual([
      expect.objectContaining({ name: "SizeRestrictions_BODY" }),
    ]);
  });

  test("the web ACL keeps the origin header, cookies and authorization out of the samples", () => {
    const acl = one(backend(), "aws_wafv2_web_acl");
    expect(at(acl, "data_protection_config", "data_protection", "field", "field_type")).toBe("SINGLE_HEADER");
    expect(at(acl, "data_protection_config", "data_protection", "field", "field_keys")).toEqual([
      "x-origin-verify",
      "cookie",
      "authorization",
    ]);
  });

  test("the frontend: one CloudFront function, on the /api behaviors only", () => {
    const synth = frontend();
    const fn = one(synth, "aws_cloudfront_function");
    expect(fn.runtime).toBe("cloudfront-js-2.0");
    expect(fn.code).toBe(CLIENT_IP_FUNCTION_CODE);
    expect(at(fn, "lifecycle", "create_before_destroy")).toBe(true);
    const distribution = Object.values(resourcesOf(synth, "aws_cloudfront_distribution")).find(
      (d: any) => d.ordered_cache_behavior,
    ) as any;
    const behaviors = [distribution.ordered_cache_behavior].flat();
    for (const behavior of behaviors) {
      expect(at(behavior, "function_association", "event_type")).toBe("viewer-request");
    }
    expect(at(distribution, "default_cache_behavior", "function_association")).toBeUndefined();
  });
});

describe("managedRules: block", () => {
  test("the managed groups use their own actions (none), the body rule still counts", () => {
    useSettings((api) => {
      api.aws.enabled = true;
      api.managedRules = "block";
    });
    const acl = one(backend(), "aws_wafv2_web_acl");
    for (const group of acl.rule.slice(2)) {
      expect(at(group, "override_action", "none")).toBeDefined();
      expect(at(group, "override_action", "count")).toBeUndefined();
    }
    expect(at(acl.rule[2], "statement", "managed_rule_group_statement", "rule_action_override")).toBeDefined();
  });
});

describe("settings checks", () => {
  test("a missing ORIGIN_VERIFY_TOKEN stops the synthesis when a WAF is on, without printing a value", () => {
    useSettings((api) => {
      api.aws.enabled = true;
    }, null);
    expect(() => backend()).toThrow(/ORIGIN_VERIFY_TOKEN is not set/);
  });

  test("a malformed token stops the synthesis and is not printed", () => {
    const bad = "short-token-value";
    useSettings((api) => {
      api.aws.enabled = true;
    }, bad);
    let message = "";
    try {
      backend();
    } catch (e: any) {
      message = String(e.message);
    }
    expect(message).toContain("ORIGIN_VERIFY_TOKEN must be 32 to 128 letters and digits");
    expect(message).not.toContain(bad);
  });

  test("a window other than 60 or 300 seconds stops the synthesis", () => {
    useSettings((api) => {
      api.aws.enabled = true;
      api.rateLimits.windowSeconds = 120;
    });
    expect(() => backend()).toThrow(/windowSeconds must be 60 or 300/);
  });

  test("login above all stops the synthesis", () => {
    useSettings((api) => {
      api.aws.enabled = true;
      api.rateLimits.login = 2000;
    });
    expect(() => backend()).toThrow(/login \(2000\) must not be more than api.rateLimits.all/);
  });

  test("a limit below 10 stops the synthesis only with the AWS rate limits on", () => {
    useSettings((api) => {
      api.aws.enabled = true;
      api.rateLimits.login = 5;
    });
    expect(() => backend()).toThrow(/api.rateLimits.login must be 10 or more with the AWS rate limits on/);
    useSettings((api) => {
      api.aws.rateLimit = false;
    });
    expect(() => backend()).not.toThrow();
  });

  test("a limit below 1 or not a whole number stops the synthesis", () => {
    useSettings((api) => {
      api.aws.enabled = true;
      api.rateLimits.all = 0;
    });
    expect(() => backend()).toThrow(/api.rateLimits.all must be a whole number of 1 or more/);
    useSettings((api) => {
      api.rateLimits.all = 10.5;
    });
    expect(() => backend()).toThrow(/api.rateLimits.all must be a whole number of 1 or more/);
  });
});

describe("Google Cloud Armor on", () => {
  beforeEach(() => useSettings((api) => {
    api.google.enabled = true;
  }));

  test("disabledRules: each rule set leaves out its own rules; a wrong ID stops the synthesis", () => {
    useSettings((api) => {
      api.google.disabledRules = ["owasp-crs-v042200-id941100-xss"];
    });
    const rules = one(backend(), "google_compute_region_security_policy").rules;
    const expressions = rules.slice(0, 2).map((r: any) => at(r, "match", "expr", "expression"));
    expect(expressions).toEqual([
      "evaluatePreconfiguredWaf('sqli-v422-stable', {'sensitivity': 1})",
      "evaluatePreconfiguredWaf('xss-v422-stable', " +
        "{'sensitivity': 1, 'opt_out_rule_ids': ['owasp-crs-v042200-id941100-xss']})",
    ]);
    useSettings((api) => {
      api.google.disabledRules = ["942290"];
    });
    expect(() => backend()).toThrow(/api.google.disabledRules: "942290" is not a rule ID/);
  });

  test("one regional policy, attached to the regional backend service of the verifying LB", () => {
    const synth = backend();
    const policy = one(synth, "google_compute_region_security_policy");
    expect(policy.type).toBe("CLOUD_ARMOR");
    const backends = Object.values(resourcesOf(synth, "google_compute_region_backend_service")) as any[];
    const attached = backends.filter((b) => at(b, "security_policy") !== undefined);
    expect(attached).toHaveLength(1);
    // The matches are read in the request log, so it is on where the policy is, and only there
    expect(at(attached[0], "log_config", "enable")).toBe(true);
    expect(backends.filter((b) => at(b, "log_config") !== undefined)).toHaveLength(1);
    // Switching off detaches the policy before it is deleted
    expect(at(policy, "lifecycle", "create_before_destroy")).toBe(true);
  });

  test("rules: preconfigured sets (preview in log mode), login and all throttles, default rule", () => {
    const policy = one(backend(), "google_compute_region_security_policy");
    const rules = policy.rules;
    expect(rules.map((r: any) => r.priority)).toEqual([1000, 1001, 2000, 3000, 2147483647]);
    const expressionOf = (rule: any) => at(rule, "match", "expr", "expression");
    expect(expressionOf(rules[0])).toBe(
      "evaluatePreconfiguredWaf('sqli-v422-stable', {'sensitivity': 1, 'opt_out_rule_ids': " +
        "['owasp-crs-v042200-id942290-sqli', 'owasp-crs-v042200-id942550-sqli']})",
    );
    expect(expressionOf(rules[1])).toBe("evaluatePreconfiguredWaf('xss-v422-stable', {'sensitivity': 1})");
    expect(rules[0].preview).toBe(true);
    expect(rules[1].preview).toBe(true);
    expect(expressionOf(rules[2])).toContain(`request.path.endsWith('/auth/login')`);
    expect(expressionOf(rules[2])).toContain(`request.headers['x-origin-verify'] == '${TOKEN}'`);
    expect(expressionOf(rules[3])).toBe(`request.headers['x-origin-verify'] == '${TOKEN}'`);
    expect(rules[2].action).toBe("throttle");
    expect(at(rules[2], "rate_limit_options")).toEqual(
      expect.objectContaining({
        conform_action: "allow",
        exceed_action: "deny(429)",
        enforce_on_key: "HTTP_HEADER",
        enforce_on_key_name: "X-Client-Ip",
      }),
    );
    expect(at(rules[2], "rate_limit_options", "rate_limit_threshold", "count")).toBe(wafSettings.api.rateLimits.login);
    expect(at(rules[2], "rate_limit_options", "rate_limit_threshold", "interval_sec")).toBe(
      wafSettings.api.rateLimits.windowSeconds,
    );
    expect(rules[4].action).toBe("allow");
  });

  test("the frontend's global API backend service sets X-Client-Ip from the client address", () => {
    useSettings((api) => {
      api.google.enabled = true;
    });
    const synth = frontend();
    expect(JSON.stringify(synth)).toContain("X-Client-Ip: {client_ip_address}");
  });

  test("block mode: the preconfigured rules deny with 403 and are not preview", () => {
    useSettings((api) => {
      api.google.enabled = true;
      api.managedRules = "block";
    });
    const rules = one(backend(), "google_compute_region_security_policy").rules;
    expect(at(rules[0], "preview")).toBe(false);
    expect(rules[0].action).toBe("deny(403)");
  });

  test("without the rate limits: only the preconfigured rules and the default rule", () => {
    useSettings((api) => {
      api.google.enabled = true;
      api.google.rateLimit = false;
    });
    const rules = one(backend(), "google_compute_region_security_policy").rules;
    expect(rules.map((r: any) => r.priority)).toEqual([1000, 1001, 2147483647]);
  });
});

describe("Azure", () => {
  test("rate limit on (WAF_v2): RateLimitRule priorities 3 and 4 in the gateway policy", () => {
    useSettings((api) => {
      api.azure.rateLimit = true;
    });
    const synth = backend();
    const policy = one(synth, "azurerm_web_application_firewall_policy");
    const rules = [policy.custom_rules].flat().filter((r: any) => r.rule_type === "RateLimitRule");
    expect(rules.map((r: any) => [r.name, r.priority])).toEqual([
      ["ApiLoginRateLimit", 3],
      ["ApiAllRateLimit", 4],
    ]);
    expect(rules[0].rate_limit_duration).toBe("FiveMins");
    expect(rules[0].rate_limit_threshold).toBe(wafSettings.api.rateLimits.login);
    expect(rules[0].group_rate_limit_by).toBe("ClientAddrXFFHeader");
    expect(at(rules[0], "match_conditions", "match_variables", "variable_name")).toBe("RequestUri");
    expect(at(rules[0], "match_conditions", "operator")).toBe("Contains");
    expect(at(rules[1], "match_conditions", "operator")).toBe("IPMatch");
    expect(at(rules[1], "match_conditions", "negation_condition")).toBe(true);
    expect(at(rules[1], "match_conditions", "match_values")).toEqual(["255.255.255.255/32"]);
  });

  test("the frontend gateway's API rewrite sets X-Forwarded-For from the client address", () => {
    useSettings((api) => {
      api.azure.rateLimit = true;
    });
    const synth = frontend();
    expect(JSON.stringify(synth)).toContain("{var_client_ip}");
    const rewrites = JSON.stringify(synth);
    expect(rewrites).toContain('"header_name":"X-Forwarded-For"');
  });

  test("rate limit on but the SKU is Standard_v2 (enabled false): no rate limit rule", () => {
    useSettings((api) => {
      api.azure.enabled = false;
      api.azure.rateLimit = true;
    });
    expect(JSON.stringify(backend())).not.toContain("RateLimitRule");
    expect(JSON.stringify(frontend())).not.toContain("{var_client_ip}");
  });

  test("rate limit on without the token stops the synthesis", () => {
    useSettings((api) => {
      api.azure.rateLimit = true;
    }, null);
    expect(() => backend()).toThrow(/ORIGIN_VERIFY_TOKEN is not set/);
  });
});
