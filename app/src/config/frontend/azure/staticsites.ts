// ---------------------------------------------------------------------------
// Azure static sites (FEAT-05). One entry = one storage account with the
// static website ($web) behind an Application Gateway. Referenced by name
// from src/config/frontend/sites.ts (clouds.azure.staticSite).
//
// Deleting the storage account deletes its content (Azure needs no
// forceDestroy flag, unlike S3 and GCS). The gateway is dedicated (its own
// Application Gateway, entry.sku) or shared (src/config/frontend/azure/
// appgateways.ts, entry.lbName).
// ---------------------------------------------------------------------------

import { AzureFrontendCertificateSettings } from "./appgateways";

export interface AzureStaticSiteSettings {
  /** false: the site is not synthesized and not checked */
  build: boolean;
  /** Logical name; referenced from src/config/frontend/sites.ts */
  name: string;
  /** Terraform address key (default: name). Keeps addresses when renaming */
  key?: string;
  /**
   * Resource names. Default storage account: <PROJECT_NAME>azurefe<key> (letters
   * and digits only, 24 characters at most: a longer default stops the
   * synthesis, set names.storageAccount then). Storage account names are
   * globally unique: set names.storageAccount when the default is taken.
   */
  names?: {
    storageAccount?: string;
    /** Application Gateway of a dedicated site */
    appGateway?: string;
  };
  /** Name the site is served under (default: `${name}.${PUBLIC_DOMAIN}`, PUBLIC_DOMAIN of src/config/shared/azure/common.ts) */
  hostName?: string;
  /**
   * dedicated: the site has its own Application Gateway (sku, capacity and
   * certificateConfig apply to hostName). shared: the site is served by the
   * shared gateway lbName (src/config/frontend/azure/appgateways.ts).
   */
  entry:
    | {
        type: "dedicated";
        sku: "Basic" | "Standard_v2";
        capacity?: number;
        certificateConfig: AzureFrontendCertificateSettings;
      }
    | { type: "shared"; lbName: string };
  /** Static website settings (defaults: indexDocument "index.html") */
  website?: {
    indexDocument?: string;
    error404Document?: string;
  };
  /**
   * true: the 404 document is index.html (single page apps). Default: false.
   * Ignored when website.error404Document is set.
   */
  spaFallback?: boolean;
  /** Request path of the gateway's health probe (default: "/") */
  probePath?: string;
}

export const azureStaticSiteConfigs: AzureStaticSiteSettings[] = [
  {
    // Example: built. Requires a built Azure public zone that contains the
    // host name (src/config/publiczones.ts), clouds.azure enabled and features.dns
    // (the Let's Encrypt certificate). See docs/configuration/frontend.md.
    build: true,
    name: "feweb",
    entry: {
      type: "dedicated",
      sku: "Basic",
      capacity: 1,
      certificateConfig: {
        enabled: true,
        mode: "LETS_ENCRYPT",
      },
    },
    spaFallback: false,
  },
];
