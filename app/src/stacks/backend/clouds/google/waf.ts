import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { Construct } from "constructs";

import { wafSettings } from "../../../../config/shared/waf";
import { createGoogleApiArmorPolicy } from "../../../../constructs/waf/googlearmor";
import { apiRateLimitOn, apiWafOn, CLIENT_IP_HEADER, LOGIN_PATH_SUFFIX } from "../../../../shared/waf";
import { resourceName } from "../../../../utils/naming";

/**
 * Cloud Armor policy of a REGIONAL API load balancer (FEAT-11 §4). Returns
 * the policy's ID for the regional backend services, or undefined when the
 * Google switch of the API WAF is off (src/config/shared/waf.ts). The rate
 * rules match the origin header, so the load balancer needs it (requiredHeader).
 */
export function createGoogleApiArmor(
  scope: Construct,
  provider: GoogleProvider,
  lb: { name: string; region: string },
  originHeader: { name: string; value: string },
): string | undefined {
  if (!apiWafOn("google")) return undefined;
  const rateLimitOn = apiRateLimitOn("google");
  const policy = createGoogleApiArmorPolicy(scope, provider, `armor-${lb.name}`, {
    name: resourceName(undefined, "google", "armor-policy-api", lb.name),
    region: lb.region,
    managedRules: wafSettings.api.managedRules,
    disabledRules: wafSettings.api.google.disabledRules,
    rateLimit: rateLimitOn ? wafSettings.api.rateLimits : undefined,
    originHeader,
    loginPath: LOGIN_PATH_SUFFIX,
    clientIpHeader: CLIENT_IP_HEADER,
  });
  return policy.id;
}
