// ---------------------------------------------------------------------------
// WAF and rate limits (FEAT-11, see docs/architecture.md, Design decisions).
//
// The switches and limits of the web application firewalls. Values only: the
// checks are in src/shared/waf.ts, the resources in src/stacks/backend/clouds/
// (API) and the constructs. Values that differ per environment use byEnv().
// ---------------------------------------------------------------------------

import { byEnv } from "../environment";

/** Managed rules: "log" only records the matches, "block" refuses the requests (AWS and Google) */
export type WafManagedRulesMode = "log" | "block";

/** Switches of one cloud */
export interface WafCloudSettings {
  /**
   * AWS, Google: the WAF of the API's load balancer is created. Azure: the
   * SKU of the API gateways (true: WAF_v2, false: Standard_v2)
   */
  enabled: boolean;
  /** Rate limits of the API (used only when enabled is true) */
  rateLimit: boolean;
}

/** Switches of Google */
export interface WafGoogleSettings extends WafCloudSettings {
  /**
   * Managed rules turned off because they match correct requests of the app.
   * IDs as in the load balancer's log (preconfiguredExprIds)
   */
  disabledRules: string[];
}

/** Rate limits per client IP address, over one window */
export interface WafRateLimits {
  /** Evaluation window in seconds: 60 or 300 (the values every cloud accepts) */
  windowSeconds: number;
  /** Requests per window for all API paths (login excluded on Google) */
  all: number;
  /** Requests per window for the login path (at most `all`) */
  login: number;
}

/** Switch of the frontend's WAF of one cloud (FEAT-11 §5) */
export interface WafFrontendCloudSettings {
  /**
   * AWS: the WAF of the CloudFront distributions. Google: the Cloud Armor
   * policy of the /api backend service. Azure: the SKU of the entry gateways
   * (true: WAF_v2, false: Basic)
   */
  enabled: boolean;
}

/** Rate limit of the frontend's entry, per client IP address, over one window */
export interface WafFrontendRateLimits {
  /** Evaluation window in seconds: 60 or 300 (the values every cloud accepts) */
  windowSeconds: number;
  /** Requests per window for all paths of the entry (static files and /api) */
  all: number;
}

export interface WafSettings {
  api: {
    aws: WafCloudSettings;
    google: WafGoogleSettings;
    azure: WafCloudSettings;
    managedRules: WafManagedRulesMode;
    rateLimits: WafRateLimits;
  };
  frontend: {
    aws: WafFrontendCloudSettings;
    google: WafFrontendCloudSettings;
    azure: WafFrontendCloudSettings;
    rateLimits: WafFrontendRateLimits;
  };
}

export const wafSettings: WafSettings = {
  api: {
    aws: { enabled: byEnv({ default: false }), rateLimit: true },
    google: {
      enabled: byEnv({ default: false }),
      rateLimit: true,
      // Both match every normal GraphQL request (seen in the log of 2026-12-29)
      disabledRules: [
        "owasp-crs-v042200-id942290-sqli", // MongoDB operators: GraphQL variables such as $input
        "owasp-crs-v042200-id942550-sqli", // JSON in SQL: a GraphQL text that starts with "{"
      ],
    },
    // Azure: enabled is the SKU of the API gateways (true: WAF_v2, false: Standard_v2)
    azure: { enabled: byEnv({ default: false, dev: true }), rateLimit: false },
    managedRules: "log",
    rateLimits: { windowSeconds: 300, all: 1000, login: 30 },
  },
  frontend: {
    aws: { enabled: byEnv({ default: false }) },
    google: { enabled: byEnv({ default: false }) },
    // Azure: enabled is the SKU of the entry gateways (true: WAF_v2, false: Basic)
    azure: { enabled: byEnv({ default: false }) },
    rateLimits: { windowSeconds: 300, all: 3000 },
  },
};
