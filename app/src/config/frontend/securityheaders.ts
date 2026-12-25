// ---------------------------------------------------------------------------
// Security response headers of the frontend entries (FEAT-09 §10). Every
// entry (CloudFront, Google global load balancer, Azure Application Gateway)
// adds the same headers to the static files and to /api/*, and Cache-Control
// to /api/* only. Applies to all static sites of all clouds (no per-site
// override). The headers with a site's certificate: see
// src/stacks/frontend/securityheaders.ts.
//
// Content-Security-Policy: no inline script or style, and no third-party
// source. The app's pages must load only their own files from the same
// origin. Change the policy here and redeploy the frontend; check the screens
// after a change (a blocked resource shows only in the browser console).
// ---------------------------------------------------------------------------

export const frontendSecurityHeaders = {
  /** false: no security header is added and the entries answer as before */
  enabled: true,
  /**
   * Without 'unsafe-inline' (no inline script or style). frame-ancestors and
   * base-uri / form-action / object-src restrict what the page may embed or submit.
   */
  contentSecurityPolicy:
    "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; " +
    "base-uri 'none'; form-action 'self'; object-src 'none'",
  /**
   * HSTS: sent only over HTTPS, and only by a site with a certificate. No
   * includeSubDomains and no preload: the browser remembers the rule for a year,
   * and only the site's own host name is covered. Add the other settings only
   * after checking every host name under the domain.
   */
  strictTransportSecurity: "max-age=31536000",
  contentTypeOptions: "nosniff",
  referrerPolicy: "strict-origin-when-cross-origin",
  /** Browser features the pages do not use (camera, microphone, location) */
  permissionsPolicy: "camera=(), microphone=(), geolocation=()",
  /** Older browsers; the same meaning as frame-ancestors 'none' */
  frameOptions: "DENY",
  /** Added to /api/* only: the API's answers are not cached (the app sends only content-type) */
  apiCacheControl: "no-store",
};
