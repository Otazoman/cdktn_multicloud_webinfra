// ---------------------------------------------------------------------------
// Shared Application Gateways of the frontend (FEAT-05). One entry = one
// Application Gateway that several static sites (src/config/frontend/azure/
// staticsites.ts) share with `entry: { type: "shared", lbName }`. Each site
// gets an HTTPS listener (and an HTTP listener that redirects to it) for its
// host name. A site with its own gateway uses `entry: { type: "dedicated" }`
// instead and needs no entry here.
//
// Basic SKU (preview; the feature AllowApplicationGatewayBasicSku must be
// registered): a fixed capacity of 1-2, and at most 5 listeners, 5 routing
// rules and 5 backend pools per gateway. With a certificate every site takes
// two listeners, so a shared Basic gateway holds at most 2 sites with a
// certificate (synthesis stops otherwise). Standard_v2 has no such limit.
// With frontend.azure.enabled (src/config/shared/waf.ts) every gateway is
// WAF_v2 instead, and the sku below is not used.
// ---------------------------------------------------------------------------

import { API_GATEWAY_WAF } from "../../shared/azure/applicationgateways";

import type { AzureAppGwConfig } from "../../../constructs/loadbalancer/azureappgw";

/**
 * WAF policy of the entry gateways when frontend.azure.enabled is on (FEAT-11
 * §5): the same policy as the API gateways (DRS 2.2, Prevention, the same
 * request body limits and disabled rules), taken from one source. The stack
 * adds the rate limit rule and the SKU WAF_v2 (src/stacks/frontend/azure/waf.ts).
 */
export const frontendAzureWafConfig: AzureAppGwConfig["wafConfig"] = API_GATEWAY_WAF;

/**
 * Certificate of a gateway (HTTPS on 443) or of a dedicated static site.
 * enabled: false serves HTTP on 80 only (no certificate, no Key Vault).
 */
export interface AzureFrontendCertificateSettings {
  enabled: boolean;
  /**
   * LETS_ENCRYPT: issued by Let's Encrypt (lego, DNS-01 on the Azure public
   * zone) and renewed by a Container Apps job into the frontend Key Vault.
   * Needs features.dns of azure. One certificate covers every host name of
   * its gateway.
   * IMPORT: the PFX file `data` with its `password`; not renewed.
   */
  mode: "LETS_ENCRYPT" | "IMPORT";
  // LETS_ENCRYPT
  /** Certificate name in the Key Vault. Default: <PROJECT_NAME>-azure-frontend-cert-<key> */
  keyVaultCertificateName?: string;
  /** production (trusted by browsers) or staging (relaxed rate limits). Default: production */
  acmeServer?: "production" | "staging";
  /** Renewal job, at most 32 characters. Default: <PROJECT_NAME>-azure-cert-renew-<key> (shortened) */
  renewalJobName?: string;
  // IMPORT
  /** PFX file path (or base64 data) */
  data?: string;
  /** Password of the PFX (process.env, never written here) */
  password?: string;
}

export interface AzureFrontendAppGwSettings {
  /** false: the gateway is not synthesized and not checked */
  build: boolean;
  /** Logical name; referenced from src/config/frontend/azure/staticsites.ts (lbName) */
  name: string;
  /** Terraform address key (default: name). Keeps addresses when renaming */
  key?: string;
  /**
   * Resource names. Default: <PROJECT_NAME>-azure-frontend-appgw-<key>
   * (gateway), and the default names of the sub-resources.
   */
  names?: {
    gateway?: string;
    publicIp?: string;
    identity?: string;
  };
  /** Basic (fixed capacity 1-2) or Standard_v2 */
  sku: "Basic" | "Standard_v2";
  /** Instances (default: 1). Basic: 1 or 2 */
  capacity?: number;
  /** Certificate of the host names of the sites that share this gateway */
  certificateConfig: AzureFrontendCertificateSettings;
}

export const azureFrontendAppGwConfigs: AzureFrontendAppGwSettings[] = [
  {
    // Example: built, but no built site uses it (entry: { type: "shared", lbName:
    // "frontend-appgw" }), so nothing is created and a warning is printed.
    build: true,
    name: "frontend-appgw",
    sku: "Basic",
    capacity: 1,
    certificateConfig: {
      enabled: true,
      mode: "LETS_ENCRYPT",
    },
  },
];
