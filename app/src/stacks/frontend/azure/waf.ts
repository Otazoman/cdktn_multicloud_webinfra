import type { AzureWafCustomRule } from "../../../constructs/loadbalancer/azureappgw";
import { wafSettings } from "../../../config/shared/waf";

/**
 * Rate limit rule of the entry gateways' WAF policy (FEAT-11 §5), counted per
 * client address (ClientAddr: the gateway sees the client's own address). The
 * always-match condition is the same as the API's rule (src/stacks/backend/clouds/azure/waf.ts):
 * the remote address is not 255.255.255.255. Used only with the Azure switch
 * of the frontend WAF on (the gateways are WAF_v2 then).
 */
export function frontendAzureRateLimitRules(): AzureWafCustomRule[] {
  const { windowSeconds, all } = wafSettings.frontend.rateLimits;
  // Azure's window names: OneMin and FiveMins (the values 60 and 300)
  const rateLimitDuration = windowSeconds === 60 ? "OneMin" : "FiveMins";
  return [
    {
      name: "FrontendAllRateLimit",
      priority: 1,
      ruleType: "RateLimitRule",
      action: "Block",
      rateLimitDuration,
      rateLimitThreshold: all,
      groupRateLimitBy: "ClientAddr",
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
