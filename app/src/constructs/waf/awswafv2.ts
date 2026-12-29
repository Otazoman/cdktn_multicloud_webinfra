import { Wafv2WebAcl } from "@cdktn/provider-aws/lib/wafv2-web-acl";
import { Wafv2WebAclAssociation } from "@cdktn/provider-aws/lib/wafv2-web-acl-association";
import { CloudfrontFunction } from "@cdktn/provider-aws/lib/cloudfront-function";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Construct } from "constructs";

/** Managed rule groups of the API web ACL, in priority order after the rate limits */
const MANAGED_RULE_GROUPS = [
  "AWSManagedRulesCommonRuleSet",
  "AWSManagedRulesKnownBadInputsRuleSet",
  "AWSManagedRulesSQLiRuleSet",
] as const;

export interface AwsApiWafParams {
  /** Web ACL name (names.webAcl or the default name) */
  name: string;
  /** "log": managed rules only count; "block": they refuse (src/config/shared/waf.ts) */
  managedRules: "log" | "block";
  /** Rate limits per client address; unset: no rate rules */
  rateLimit?: { windowSeconds: number; all: number; login: number };
  /** The header the frontend sends with the token (X-Origin-Verify) */
  originHeader: { name: string; value: string };
  /** Path suffix of the login (rate limit of the login) */
  loginPath: string;
  /** Header with the client address that the frontend sets (the rate key) */
  clientIpHeader: string;
}

/** Header match on the origin token (lower-case name, as AWS requires for single_header) */
function originHeaderMatch(header: { name: string; value: string }) {
  return {
    byte_match_statement: {
      search_string: header.value,
      field_to_match: [{ single_header: [{ name: header.name.toLowerCase() }] }],
      text_transformation: [{ priority: 0, type: "NONE" }],
      positional_constraint: "EXACTLY",
    },
  };
}

/**
 * Regional web ACL of the API (FEAT-11 §4). Rules in this order: the login
 * rate limit, the rate limit of all requests (both count only requests with
 * the origin header; the scope-down statement), then the managed rule groups.
 * The rule statements are Terraform JSON (snake_case): the provider types
 * them as `any`.
 */
export function createAwsApiWebAcl(scope: Construct, provider: AwsProvider, params: AwsApiWafParams) {
  // Rules are typed (camelCase) at the top level; only `statement` is raw Terraform JSON
  const rules: object[] = [];
  let priority = 1;

  if (params.rateLimit) {
    const windowSeconds = params.rateLimit.windowSeconds;
    const rateRule = (name: string, limit: number, scopeDown: object) => ({
      name,
      priority: priority++,
      action: { block: { customResponse: { responseCode: 429 } } },
      statement: {
        rate_based_statement: {
          limit,
          aggregate_key_type: "FORWARDED_IP",
          evaluation_window_sec: windowSeconds,
          forwarded_ip_config: { fallback_behavior: "MATCH", header_name: params.clientIpHeader },
          scope_down_statement: scopeDown,
        },
      },
      visibilityConfig: visibility(name),
    });
    const loginPath = {
      byte_match_statement: {
        search_string: params.loginPath,
        field_to_match: [{ uri_path: [{}] }],
        text_transformation: [{ priority: 0, type: "NONE" }],
        positional_constraint: "ENDS_WITH",
      },
    };
    rules.push(
      rateRule("api-login-rate-limit", params.rateLimit.login, {
        and_statement: { statement: [originHeaderMatch(params.originHeader), loginPath] },
      }),
      rateRule("api-all-rate-limit", params.rateLimit.all, originHeaderMatch(params.originHeader)),
    );
  }

  for (const group of MANAGED_RULE_GROUPS) {
    rules.push({
      name: group,
      priority: priority++,
      // log: the group counts the matches; block: the group's own actions apply
      overrideAction: params.managedRules === "log" ? { count: {} } : { none: {} },
      statement: {
        managed_rule_group_statement: {
          name: group,
          vendor_name: "AWS",
          // The request body limit of the API is 100 KB: only count the matches
          ...(group === "AWSManagedRulesCommonRuleSet"
            ? {
                rule_action_override: [
                  { name: "SizeRestrictions_BODY", action_to_use: [{ count: [{}] }] },
                ],
              }
            : {}),
        },
      },
      visibilityConfig: visibility(group),
    });
  }

  const acl = new Wafv2WebAcl(scope, "api-web-acl", {
    provider,
    name: params.name,
    // AWS refuses parentheses in the description
    description: "WAF of the API - FEAT-11",
    scope: "REGIONAL",
    defaultAction: { allow: {} },
    rule: rules as any,
    visibilityConfig: visibility(params.name),
    // Keep the token and the cookies out of the sampled requests
    dataProtectionConfig: {
      dataProtection: [
        {
          action: "SUBSTITUTION",
          field: {
            fieldType: "SINGLE_HEADER",
            fieldKeys: [params.originHeader.name.toLowerCase(), "cookie", "authorization"],
          },
        },
      ],
    },
  });
  return { acl };
}

/**
 * CloudFront web ACL of the frontend (FEAT-11 §5): CLOUDFRONT scope, created in
 * us-east-1 (the provider passed in). Default allow, and one rate-based rule that
 * counts every request per client address (no scope-down): over the limit the
 * request gets 429. The web ACL is associated with the distributions by the
 * static sites (web_acl_id).
 */
export function createAwsFrontendWebAcl(
  scope: Construct,
  provider: AwsProvider,
  params: { name: string; rateLimit: { windowSeconds: number; all: number } },
) {
  const rule = {
    name: "frontend-all-rate-limit",
    priority: 1,
    action: { block: { customResponse: { responseCode: 429 } } },
    statement: {
      rate_based_statement: {
        limit: params.rateLimit.all,
        aggregate_key_type: "IP",
        evaluation_window_sec: params.rateLimit.windowSeconds,
      },
    },
    visibilityConfig: visibility("frontend-all-rate-limit"),
  };
  const acl = new Wafv2WebAcl(scope, "frontend-web-acl", {
    provider,
    name: params.name,
    // AWS refuses parentheses in the description
    description: "WAF of the frontend - FEAT-11",
    scope: "CLOUDFRONT",
    defaultAction: { allow: {} },
    rule: [rule] as any,
    visibilityConfig: visibility(params.name),
    // The cookies and the authorization header stay out of the sampled requests
    dataProtectionConfig: {
      dataProtection: [
        {
          action: "SUBSTITUTION",
          field: {
            fieldType: "SINGLE_HEADER",
            fieldKeys: ["cookie", "authorization"],
          },
        },
      ],
    },
    // Switching off: the distributions are updated first, a web ACL in use cannot be deleted
    lifecycle: { createBeforeDestroy: true },
  });
  return { acl };
}

/** Associates the web ACL with one load balancer (ALB) */
export function createAwsApiWebAclAssociation(
  scope: Construct,
  provider: AwsProvider,
  id: string,
  webAclArn: string,
  resourceArn: string,
) {
  return new Wafv2WebAclAssociation(scope, id, {
    provider,
    resourceArn,
    webAclArn,
  });
}

function visibility(metricName: string) {
  return {
    cloudwatchMetricsEnabled: true,
    metricName: metricName.replace(/[^A-Za-z0-9_-]/g, "-"),
    sampledRequestsEnabled: true,
  };
}

/**
 * CloudFront Function (viewer-request, FEAT-11 §3): sets X-Client-Ip to the
 * viewer's address, so a client cannot send its own value. Attached to the
 * /api behaviors only (src/constructs/frontend/awsstaticsite.ts).
 */
export const CLIENT_IP_FUNCTION_CODE = [
  "function handler(event) {",
  "  var request = event.request;",
  "  request.headers['x-client-ip'] = { value: event.viewer.ip };",
  "  return request;",
  "}",
].join("\n");

export function createAwsClientIpFunction(scope: Construct, provider: AwsProvider, name: string) {
  return new CloudfrontFunction(scope, "api-client-ip-function", {
    provider,
    name,
    comment: "Sets X-Client-Ip to the viewer address (FEAT-11)",
    runtime: "cloudfront-js-2.0",
    code: CLIENT_IP_FUNCTION_CODE,
    publish: true,
    // Switching off: the distribution is updated first, a function in use cannot be deleted
    lifecycle: { createBeforeDestroy: true },
  });
}
