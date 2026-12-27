import { ComputeSecurityPolicy } from "@cdktn/provider-google/lib/compute-security-policy";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { Construct } from "constructs";

import { wafSettings } from "../../../config/shared/waf";
import { createGoogleFrontendArmorPolicy } from "../../../constructs/waf/googlearmor";
import { frontendWafOn } from "../../../shared/waf";
import { resourceName } from "../../../utils/naming";

/**
 * Cloud Armor policy of the Google frontend's /api backend services (FEAT-11
 * §5): one global policy, attached to every API route's backend service by
 * the static sites. Returns undefined when the Google switch of the frontend
 * WAF is off (src/config/shared/waf.ts), or when no built site has an API
 * route: the static files (backend buckets) take no rate limit, so nothing is
 * created then. `hasApiRoute` says whether one built site has an API route.
 */
export function createGoogleFrontendArmor(
  scope: Construct,
  provider: GoogleProvider,
  hasApiRoute: boolean,
): ComputeSecurityPolicy | undefined {
  if (!frontendWafOn("google")) return undefined;
  if (!hasApiRoute) {
    console.warn(
      "⚠️  Warning: the Google frontend WAF is on but no built static site has an API route " +
        "(api in src/config/frontend/sites.ts). No Cloud Armor policy is created: a backend bucket " +
        "for the static files cannot be rate limited (enableCdn in src/config/frontend/google/staticsites.ts helps).",
    );
    return undefined;
  }
  return createGoogleFrontendArmorPolicy(scope, provider, "frontend-armor", {
    name: resourceName(undefined, "google", "armor-policy-frontend"),
    rateLimit: wafSettings.frontend.rateLimits,
  });
}
