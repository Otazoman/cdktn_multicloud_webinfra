import { ComputeRegionSecurityPolicy } from "@cdktn/provider-google/lib/compute-region-security-policy";
import { ComputeSecurityPolicy } from "@cdktn/provider-google/lib/compute-security-policy";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { Construct } from "constructs";

/** Preconfigured rule sets of the policy (OWASP CRS 4.22, sensitivity 1: the most confident signatures) */
const PRECONFIGURED_RULE_SETS = ["sqli-v422-stable", "xss-v422-stable"] as const;

export interface GoogleApiArmorParams {
  /** Name of the regional Cloud Armor policy */
  name: string;
  region: string;
  /** "log": the preconfigured rules only log (preview); "block": they deny with 403 */
  managedRules: "log" | "block";
  /** Rule IDs left out of the preconfigured rules; they end with the rule set, "-sqli" or "-xss" */
  disabledRules: string[];
  /** Rate limits per client address; unset: no throttle rules */
  rateLimit?: { windowSeconds: number; all: number; login: number };
  /** The header the frontend sends with the token (X-Origin-Verify) and its value */
  originHeader: { name: string; value: string };
  /** Path suffix of the login (its own throttle rule; not counted by the "all" rule) */
  loginPath: string;
  /** Header with the client address that the frontend sets (the rate key) */
  clientIpHeader: string;
}

/**
 * Quotes a value for a CEL string. Only letters and digits reach it in
 * practice (the token is validated), but the quoting is kept safe anyway.
 */
export function celString(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/** Expression of one preconfigured rule set, without the disabled rules of that set */
function preconfiguredExpression(ruleSet: string, disabledRules: string[]): string {
  const suffix = `-${ruleSet.split("-")[0]}`;
  const optOut = disabledRules.filter((id) => id.endsWith(suffix)).map(celString);
  const options = optOut.length > 0 ? `, 'opt_out_rule_ids': [${optOut.join(", ")}]` : "";
  return `evaluatePreconfiguredWaf(${celString(ruleSet)}, {'sensitivity': 1${options}})`;
}

/**
 * Regional Cloud Armor policy of the API's regional load balancer (FEAT-11
 * §4). Priorities: the preconfigured rules (1000, 1001) come first, because a
 * throttle rule that matches ends the evaluation; then the login throttle
 * (2000) and the throttle of all requests (3000); the default rule allows
 * everything else. The rate rules count only requests with the origin header.
 */
export function createGoogleApiArmorPolicy(
  scope: Construct,
  provider: GoogleProvider,
  id: string,
  params: GoogleApiArmorParams,
) {
  const header = `request.headers[${celString(params.originHeader.name.toLowerCase())}] == ${celString(params.originHeader.value)}`;
  const preconfigured = PRECONFIGURED_RULE_SETS.map((ruleSet, i) => ({
    action: "deny(403)",
    priority: 1000 + i,
    description: `Preconfigured WAF rule set ${ruleSet} (FEAT-11)`,
    // log: only the matches are logged (preview)
    preview: params.managedRules === "log",
    match: {
      expr: { expression: preconfiguredExpression(ruleSet, params.disabledRules) },
    },
  }));

  const throttle = (
    priority: number,
    description: string,
    expression: string,
    count: number,
  ) => ({
    action: "throttle",
    priority,
    description,
    match: { expr: { expression } },
    rateLimitOptions: {
      conformAction: "allow",
      exceedAction: "deny(429)",
      enforceOnKey: "HTTP_HEADER",
      enforceOnKeyName: params.clientIpHeader,
      rateLimitThreshold: { count, intervalSec: params.rateLimit?.windowSeconds },
    },
  });

  const rules: object[] = [...preconfigured];
  if (params.rateLimit) {
    rules.push(
      throttle(
        2000,
        "API login rate limit (FEAT-11)",
        `${header} && request.path.endsWith(${celString(params.loginPath)})`,
        params.rateLimit.login,
      ),
      throttle(3000, "API rate limit of all requests (FEAT-11)", header, params.rateLimit.all),
    );
  }

  return new ComputeRegionSecurityPolicy(scope, id, {
    provider,
    name: params.name,
    region: params.region,
    description: "Cloud Armor policy of the API (FEAT-11)",
    type: "CLOUD_ARMOR",
    rules: [
      ...rules,
      // The default rule (every Cloud Armor policy has one): allow
      {
        action: "allow",
        priority: 2147483647,
        description: "Default rule (FEAT-11)",
        match: { versionedExpr: "SRC_IPS_V1", config: { srcIpRanges: ["*"] } },
      },
    ] as any,
    // Switching off: the backend service is updated first, a policy in use cannot be deleted
    lifecycle: { createBeforeDestroy: true },
  });
}

/**
 * Global Cloud Armor policy of the frontend's /api backend service (FEAT-11 §5):
 * one throttle rule that counts every request per client IP address (the
 * client's address, enforce_on_key IP; over the limit the request gets 429),
 * then the default allow rule. The policy is global: it is attached to the
 * global backend services of the API routes (googlestaticsite.ts). The static
 * files have no rate limit here (a backend bucket takes no Cloud Armor rate rules).
 */
export function createGoogleFrontendArmorPolicy(
  scope: Construct,
  provider: GoogleProvider,
  id: string,
  params: { name: string; rateLimit: { windowSeconds: number; all: number } },
) {
  return new ComputeSecurityPolicy(scope, id, {
    provider,
    name: params.name,
    description: "Cloud Armor policy of the frontend's API route (FEAT-11)",
    type: "CLOUD_ARMOR",
    rule: [
      {
        action: "throttle",
        priority: 1000,
        description: "Frontend rate limit of all requests (FEAT-11)",
        match: {
          versionedExpr: "SRC_IPS_V1",
          config: { srcIpRanges: ["*"] },
        },
        rateLimitOptions: {
          conformAction: "allow",
          exceedAction: "deny(429)",
          enforceOnKey: "IP",
          rateLimitThreshold: { count: params.rateLimit.all, intervalSec: params.rateLimit.windowSeconds },
        },
      },
      // The default rule (every Cloud Armor policy has one): allow
      {
        action: "allow",
        priority: 2147483647,
        description: "Default rule (FEAT-11)",
        match: { versionedExpr: "SRC_IPS_V1", config: { srcIpRanges: ["*"] } },
      },
    ],
    // Switching off: the backend services are updated first, a policy in use cannot be deleted
    lifecycle: { createBeforeDestroy: true },
  });
}
