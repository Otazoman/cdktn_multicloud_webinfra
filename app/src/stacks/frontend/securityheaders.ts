// ---------------------------------------------------------------------------
// Security response headers of a frontend site (FEAT-09 §10, configuration in
// src/config/frontend/securityheaders.ts). Each cloud's module turns these lists
// into its own settings: CloudFront response headers policy, Google backend
// bucket and backend service custom response headers, and the Application
// Gateway rewrite rule sets.
// ---------------------------------------------------------------------------

import { frontendSecurityHeaders } from "../../config/frontend/securityheaders";

export interface ResponseHeader {
  name: string;
  value: string;
}

/** Names of the headers (CloudFront's policy takes some of them in its own settings) */
export const RESPONSE_HEADER_NAMES = {
  contentSecurityPolicy: "Content-Security-Policy",
  strictTransportSecurity: "Strict-Transport-Security",
  contentTypeOptions: "X-Content-Type-Options",
  referrerPolicy: "Referrer-Policy",
  permissionsPolicy: "Permissions-Policy",
  frameOptions: "X-Frame-Options",
  cacheControl: "Cache-Control",
} as const;

export interface ResponseHeaderOptions {
  /** The site has a certificate on its cloud: HSTS is added (HTTPS only) */
  certificate: boolean;
}

/** Headers of the static files of one site. Empty when disabled. */
export function staticResponseHeaders({ certificate }: ResponseHeaderOptions): ResponseHeader[] {
  const config = frontendSecurityHeaders;
  if (!config.enabled) return [];
  return [
    { name: RESPONSE_HEADER_NAMES.contentSecurityPolicy, value: config.contentSecurityPolicy },
    ...(certificate
      ? [{ name: RESPONSE_HEADER_NAMES.strictTransportSecurity, value: config.strictTransportSecurity }]
      : []),
    { name: RESPONSE_HEADER_NAMES.contentTypeOptions, value: config.contentTypeOptions },
    { name: RESPONSE_HEADER_NAMES.referrerPolicy, value: config.referrerPolicy },
    { name: RESPONSE_HEADER_NAMES.permissionsPolicy, value: config.permissionsPolicy },
    { name: RESPONSE_HEADER_NAMES.frameOptions, value: config.frameOptions },
  ];
}

/** Headers of the /api/* answers of one site: the static headers and Cache-Control. Empty when disabled. */
export function apiResponseHeaders(options: ResponseHeaderOptions): ResponseHeader[] {
  if (!frontendSecurityHeaders.enabled) return [];
  return [
    ...staticResponseHeaders(options),
    { name: RESPONSE_HEADER_NAMES.cacheControl, value: frontendSecurityHeaders.apiCacheControl },
  ];
}
