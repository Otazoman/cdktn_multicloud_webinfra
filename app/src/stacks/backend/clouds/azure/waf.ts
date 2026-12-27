import type { AzureWafCustomRule } from "../../../../constructs/loadbalancer/azureappgw";
import { wafSettings } from "../../../../config/shared/waf";
import { apiRateLimitOn, LOGIN_PATH_SUFFIX } from "../../../../shared/waf";

/**
 * Rate limit rules of the API gateways' WAF policy (FEAT-11 §4). Priorities 3
 * and 4: the header rules (1 and 2, azureappgw.ts) run first, so only the
 * requests with the origin header are counted. The login rule matches the
 * path with Contains, because RequestUri may carry a query string. The rules
 * count by X-Forwarded-For (the frontend's rewrite sets it, FEAT-11 §3).
 * Empty unless the Azure rate limits are on (src/config/shared/waf.ts).
 */
export function azureApiRateLimitRules(): AzureWafCustomRule[] {
  if (!apiRateLimitOn("azure")) return [];
  const { windowSeconds, all, login } = wafSettings.api.rateLimits;
  // Azure's window names: OneMin and FiveMins (the values 60 and 300)
  const rateLimitDuration = windowSeconds === 60 ? "OneMin" : "FiveMins";
  return [
    {
      name: "api-login-rate-limit",
      priority: 3,
      ruleType: "RateLimitRule",
      action: "Block",
      rateLimitDuration,
      rateLimitThreshold: login,
      groupRateLimitBy: "ClientAddrXFFHeader",
      matchConditions: [
        {
          matchVariables: [{ variableName: "RequestUri" }],
          operator: "Contains",
          matchValues: [LOGIN_PATH_SUFFIX],
        },
      ],
    },
    {
      name: "api-all-rate-limit",
      priority: 4,
      ruleType: "RateLimitRule",
      action: "Block",
      rateLimitDuration,
      rateLimitThreshold: all,
      groupRateLimitBy: "ClientAddrXFFHeader",
      // Matches every request: "not 255.255.255.255", the form of Microsoft's rate limit example
      matchConditions: [
        {
          matchVariables: [{ variableName: "RemoteAddr" }],
          operator: "IPMatch",
          negationCondition: true,
          matchValues: ["255.255.255.255/32"],
        },
      ],
    },
  ];
}
