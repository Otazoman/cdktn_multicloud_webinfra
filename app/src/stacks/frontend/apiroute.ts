// ---------------------------------------------------------------------------
// The API route of the frontend sites (API-23, src/config/frontend/sites.ts api):
// for each cloud, the static sites whose entry forwards /api/* to the API of
// that cloud, with the API host name and the headers to add.
// ---------------------------------------------------------------------------

import { apiContainerConfig } from "../../config/shared/apicontainer";
import { frontendSiteConfigs, FrontendSiteSettings } from "../../config/frontend/sites";
import { isFeatureEnabled } from "../../config/features";
import { PUBLIC_DOMAIN as AWS_PUBLIC_DOMAIN } from "../../config/shared/aws/common";
import { PUBLIC_DOMAIN as GOOGLE_PUBLIC_DOMAIN } from "../../config/shared/google/common";
import { PUBLIC_DOMAIN as AZURE_PUBLIC_DOMAIN } from "../../config/shared/azure/common";
import {
  apiRateLimitOn,
  AZURE_CLIENT_IP_HEADER,
  CLIENT_IP_HEADER,
  WafCloud,
} from "../../shared/waf";

/** Paths forwarded to the API (the API serves every path with the /api prefix) */
export const API_ROUTE_PATHS = ["/api", "/api/*"];
/** Health probe path of the API (answered without the header) */
export const API_PROBE_PATH = "/healthz";

export type ApiRouteCloud = "aws" | "google" | "azure";

/** The API route of one static site */
export interface ApiRoute {
  /** API host name (HTTPS on 443; also the Host header sent to it) */
  hostName: string;
  /**
   * Headers added to the forwarded requests: the origin token (none without
   * ORIGIN_VERIFY_TOKEN) and, with the API's rate limits on, the client address
   * (Google and Azure; AWS sets it with a CloudFront function, FEAT-11 §3)
   */
  headers: { name: string; value: string }[];
}

const DEFAULT_DOMAINS: Record<ApiRouteCloud, string> = {
  aws: AWS_PUBLIC_DOMAIN,
  google: GOOGLE_PUBLIC_DOMAIN,
  azure: AZURE_PUBLIC_DOMAIN,
};

/**
 * The header that overwrites the client address the API's rate limits count
 * (FEAT-11 §3). Google sets the client's address with its own placeholder,
 * Azure's rewrite sets X-Forwarded-For with its variable. AWS has no header
 * here: the CloudFront function sets X-Client-Ip (src/stacks/frontend/aws/staticsites.ts).
 * Only when the rate limits of the cloud are on.
 */
function clientIpHeaders(cloud: ApiRouteCloud): { name: string; value: string }[] {
  if (!apiRateLimitOn(cloud as WafCloud)) return [];
  if (cloud === "google") return [{ name: CLIENT_IP_HEADER, value: "{client_ip_address}" }];
  if (cloud === "azure") return [{ name: AZURE_CLIENT_IP_HEADER, value: "{var_client_ip}" }];
  return [];
}

/**
 * The API routes of `cloud`, by static site name (clouds.<cloud>.staticSite of
 * the built frontend sites with api.enabled). A static site used by two sites
 * with different API host names stops the synthesis.
 */
export function apiRoutesOf(cloud: ApiRouteCloud): Record<string, ApiRoute> {
  const { token, header } = apiContainerConfig.originVerify;
  const headers = [
    ...(token ? [{ name: header, value: token }] : []),
    ...clientIpHeaders(cloud),
  ];
  const routes: Record<string, ApiRoute> = {};
  for (const site of frontendSiteConfigs.filter((s) => s.build && s.api?.enabled)) {
    const staticSite = site.clouds[cloud]?.staticSite;
    if (staticSite === undefined) continue;
    const hostName = site.api?.hostNames?.[cloud] ?? `api.${DEFAULT_DOMAINS[cloud]}`;
    const existing = routes[staticSite];
    if (existing && existing.hostName !== hostName) {
      throw new Error(
        `Frontend site "${site.name}" (src/config/frontend/sites.ts): the ${cloud} static site "${staticSite}" ` +
          `is used by another site with a different API host name (${existing.hostName}, ${hostName}).`,
      );
    }
    routes[staticSite] = { hostName, headers };
  }
  return routes;
}

/**
 * Problems of ALLOWED_ORIGIN with the built sites that have the API route and a
 * public name: the API accepts the Origin of the site's public name only.
 */
export function apiOriginSiteProblems(
  sites: readonly FrontendSiteSettings[],
  allowedOrigin: string,
): string[] {
  return sites
    .filter((s) => s.build && s.api?.enabled && s.publicName !== undefined)
    .filter((s) => allowedOrigin !== `https://${s.publicName}`)
    .map(
      (s) =>
        `ALLOWED_ORIGIN "${allowedOrigin}" (.env.<env>; src/config/shared/apicontainer.ts) does not match ` +
        `the public name of frontend site "${s.name}" (src/config/frontend/sites.ts): ` +
        `"https://${s.publicName}". The API would reject the site's POST requests.`,
    );
}

/**
 * Checks ALLOWED_ORIGIN against the built frontend sites at synthesis (the
 * frontend stack reads the frontend config; the backend stack does not).
 * Only when some cloud builds the API with a database. An unset ALLOWED_ORIGIN
 * is reported by the backend stack (src/stacks/backend/clouds/apicontainer.ts).
 */
export function validateApiAllowedOrigin(): void {
  const { allowedOrigin } = apiContainerConfig.session;
  const someDatabase = (["aws", "google", "azure"] as const).some((c) =>
    isFeatureEnabled(c, "dbs"),
  );
  if (allowedOrigin === undefined || !someDatabase) {
    return;
  }
  const errors = apiOriginSiteProblems(frontendSiteConfigs, allowedOrigin);
  if (errors.length > 0) {
    throw new Error(`API origin check:\n- ${errors.join("\n- ")}`);
  }
}
