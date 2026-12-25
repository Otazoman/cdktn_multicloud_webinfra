// ---------------------------------------------------------------------------
// Public name of the feweb frontend site (FEAT-05, FEAT-09 §11)
//
// The one place where this name is written. Read by the frontend site's
// publicName (src/config/frontend/sites.ts) and by the API's allowed origin
// (src/config/shared/apicontainer.ts session.allowedOrigin, https://<name>
// unless ALLOWED_ORIGIN is set in .env.<env>). Change it here only.
// ---------------------------------------------------------------------------

import { byEnv } from "../environment";

/** Public name of the feweb site per environment (undefined: no public name) */
export const frontendPublicName: string | undefined = byEnv<string | undefined>({
  default: undefined,
  dev: "feweb.tohonokai.com",
});
