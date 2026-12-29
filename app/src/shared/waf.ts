// ---------------------------------------------------------------------------
// WAF and rate limits of the API (FEAT-11): checks of the settings in
// src/config/shared/waf.ts and the values shared by the backend and frontend
// stacks. Used by both stacks, so it imports nothing from src/stacks/.
// ---------------------------------------------------------------------------

import { apiContainerConfig } from "../config/shared/apicontainer";
import { wafSettings, WafFrontendRateLimits, WafRateLimits } from "../config/shared/waf";

export type WafCloud = "aws" | "google" | "azure";

/** Header the frontend entries set to the client's address (AWS WAF, Cloud Armor) */
export const CLIENT_IP_HEADER = "X-Client-Ip";
/** Header Azure's frontend rewrite sets to the client's address (the rate limit reads it) */
export const AZURE_CLIENT_IP_HEADER = "X-Forwarded-For";
/** Path suffix of the login (the API path /api/auth/login, seen from the frontend as well) */
export const LOGIN_PATH_SUFFIX = "/auth/login";
/** Evaluation windows every cloud accepts (seconds) */
export const WAF_WINDOW_SECONDS = [60, 300] as const;

/** Lowest limit AWS WAF accepts in a rate-based rule */
const AWS_MIN_RATE_LIMIT = 10;

/** Rule IDs of the preconfigured rule sets that the policy uses (src/constructs/waf/googlearmor.ts) */
const GOOGLE_RULE_ID_PATTERN = /^owasp-crs-v042200-id\d{6}-(sqli|xss)$/;

/** Token format of ORIGIN_VERIFY_TOKEN (the same check as src/stacks/backend/clouds/apicontainer.ts) */
const ORIGIN_VERIFY_TOKEN_PATTERN = /^[A-Za-z0-9]{32,128}$/;

/** The WAF of the API is on for the cloud (Azure: the gateways use WAF_v2) */
export function apiWafOn(cloud: WafCloud): boolean {
  return wafSettings.api[cloud].enabled;
}

/** The API's rate limits are on for the cloud (they need the WAF of that cloud) */
export function apiRateLimitOn(cloud: WafCloud): boolean {
  return wafSettings.api[cloud].enabled && wafSettings.api[cloud].rateLimit;
}

/**
 * Problems of the WAF settings (src/config/shared/waf.ts). Empty when they are
 * valid. The token is never printed.
 */
export function apiWafProblems(): string[] {
  const problems: string[] = [];
  const { rateLimits, managedRules } = wafSettings.api;
  const token = apiContainerConfig.originVerify.token;

  if (managedRules !== "log" && managedRules !== "block") {
    problems.push(`api.managedRules must be "log" or "block" (got "${String(managedRules)}").`);
  }
  for (const id of wafSettings.api.google.disabledRules) {
    if (!GOOGLE_RULE_ID_PATTERN.test(id)) {
      problems.push(
        `api.google.disabledRules: "${id}" is not a rule ID of CRS 4.22 (e.g. "owasp-crs-v042200-id942290-sqli").`,
      );
    }
  }
  problems.push(...rateLimitProblems(rateLimits));
  if (apiRateLimitOn("aws")) {
    for (const key of ["all", "login"] as const) {
      if (rateLimits[key] >= 1 && rateLimits[key] < AWS_MIN_RATE_LIMIT) {
        problems.push(
          `api.rateLimits.${key} must be ${AWS_MIN_RATE_LIMIT} or more with the AWS rate limits on (got ${rateLimits[key]}).`,
        );
      }
    }
  }

  // The rules match the X-Origin-Verify value, so every WAF that is on needs the token
  const needsToken = (["aws", "google"] as const).some((c) => apiWafOn(c)) || apiRateLimitOn("azure");
  if (needsToken && token === undefined) {
    problems.push(
      "ORIGIN_VERIFY_TOKEN is not set: the WAF of the API counts only the requests with the " +
        "X-Origin-Verify header (set it in .env.<env>, e.g. with: openssl rand -hex 32).",
    );
  } else if (needsToken && token !== undefined && !ORIGIN_VERIFY_TOKEN_PATTERN.test(token)) {
    problems.push(
      "ORIGIN_VERIFY_TOKEN must be 32 to 128 letters and digits (.env.<env>) for the WAF of the API.",
    );
  }
  return problems;
}

/** Problems of the limits: whole numbers, a window every cloud accepts, login at most all */
function rateLimitProblems(limits: WafRateLimits): string[] {
  const problems: string[] = [];
  const whole = (value: number) => Number.isInteger(value) && value >= 1;
  if (!(WAF_WINDOW_SECONDS as readonly number[]).includes(limits.windowSeconds)) {
    problems.push(
      `api.rateLimits.windowSeconds must be 60 or 300 (got ${limits.windowSeconds}).`,
    );
  }
  if (!whole(limits.all)) {
    problems.push(`api.rateLimits.all must be a whole number of 1 or more (got ${limits.all}).`);
  }
  if (!whole(limits.login)) {
    problems.push(`api.rateLimits.login must be a whole number of 1 or more (got ${limits.login}).`);
  } else if (whole(limits.all) && limits.login > limits.all) {
    problems.push(
      `api.rateLimits.login (${limits.login}) must not be more than api.rateLimits.all (${limits.all}).`,
    );
  }
  return problems;
}

/**
 * Stops the synthesis when the WAF settings are invalid (src/config/shared/waf.ts).
 * Called by both stacks before they create resources.
 */
export function assertApiWafSettings(): void {
  const problems = apiWafProblems();
  if (problems.length > 0) {
    throw new Error(`API WAF settings (src/config/shared/waf.ts):\n- ${problems.join("\n- ")}`);
  }
}

/** The frontend's WAF is on for the cloud (Azure: the entry gateways use WAF_v2) */
export function frontendWafOn(cloud: WafCloud): boolean {
  return wafSettings.frontend[cloud].enabled;
}

/**
 * Problems of the frontend's rate limits (src/config/shared/waf.ts frontend).
 * Empty when they are valid; checked whatever the switches say.
 */
export function frontendWafProblems(): string[] {
  const problems: string[] = [];
  const limits: WafFrontendRateLimits = wafSettings.frontend.rateLimits;
  if (!(WAF_WINDOW_SECONDS as readonly number[]).includes(limits.windowSeconds)) {
    problems.push(
      `frontend.rateLimits.windowSeconds must be 60 or 300 (got ${limits.windowSeconds}).`,
    );
  }
  if (!(Number.isInteger(limits.all) && limits.all >= 1)) {
    problems.push(`frontend.rateLimits.all must be a whole number of 1 or more (got ${limits.all}).`);
  } else if (frontendWafOn("aws") && limits.all < AWS_MIN_RATE_LIMIT) {
    problems.push(
      `frontend.rateLimits.all must be ${AWS_MIN_RATE_LIMIT} or more with the AWS frontend WAF on (got ${limits.all}).`,
    );
  }
  return problems;
}

/**
 * Stops the synthesis when the frontend's WAF settings are invalid
 * (src/config/shared/waf.ts). Called by the frontend stack before it creates resources.
 */
export function assertFrontendWafSettings(): void {
  const problems = frontendWafProblems();
  if (problems.length > 0) {
    throw new Error(`Frontend WAF settings (src/config/shared/waf.ts):\n- ${problems.join("\n- ")}`);
  }
}
