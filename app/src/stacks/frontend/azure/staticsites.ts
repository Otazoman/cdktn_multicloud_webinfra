/**
 * Azure static sites (FEAT-05, feature: src/config/frontend/azure/staticsites.ts).
 * Called from src/stacks/frontend/frontendstack.ts. Each built site gets a storage account
 * with a static website (src/constructs/frontend/azurestaticsite.ts) behind an
 * Application Gateway in the frontend VNet: a dedicated gateway per site, or a
 * shared gateway (src/config/frontend/azure/appgateways.ts) with an HTTPS listener
 * per host name. Let's Encrypt certificates are renewed by a Container Apps
 * job (scripts/azure/cert-renew.sh) into the frontend Key Vault and read by
 * the gateway with a user-assigned identity; the deploy waits for the first
 * issuance (scripts/azure/cert-job-wait.sh). The A records of each host name
 * point to the gateway's public IP in the Azure public zone that contains it.
 */
import { DataAzurermDnsZone } from "@cdktn/provider-azurerm/lib/data-azurerm-dns-zone";
import { DnsARecord } from "@cdktn/provider-azurerm/lib/dns-a-record";
import { Route53Record } from "@cdktn/provider-aws/lib/route53-record";
import { ContainerAppEnvironment } from "@cdktn/provider-azurerm/lib/container-app-environment";
import { KeyVault } from "@cdktn/provider-azurerm/lib/key-vault";
import { TerraformOutput, TerraformResource } from "cdktn";
import { Construct } from "constructs";
import * as path from "path";

import { publicZoneDomains } from "../../../shared/hostnames";
import { azureCertRenewalConfig } from "../../../config/shared/azure/certrenewal";
import {
  azureCommonparams,
  PUBLIC_DOMAIN,
  RESOURCE_GROUP,
} from "../../../config/shared/azure/common";
import { isCloudEnabled, isFeatureEnabled } from "../../../config/features";
import { PROJECT_NAME } from "../../../config/naming";
import {
  AzureFrontendCertificateSettings,
  azureFrontendAppGwConfigs,
  frontendAzureWafConfig,
} from "../../../config/frontend/azure/appgateways";
import { frontendAzureKeyVaultConfig } from "../../../config/frontend/azure/keyvault";
import { frontendAzureNetworkConfig } from "../../../config/frontend/azure/network";
import {
  AzureStaticSiteSettings,
  azureStaticSiteConfigs,
} from "../../../config/frontend/azure/staticsites";
import { frontendSiteConfigs } from "../../../config/frontend/sites";
import { FrontendDeliveryTargets } from "../../../constructs/frontend/deliverytypes";
import { enabledBuiltSites } from "../enabledsites";
import { API_PROBE_PATH, API_ROUTE_PATHS, apiRoutesOf } from "../apiroute";
import { apiResponseHeaders, staticResponseHeaders } from "../securityheaders";
import { createAzureCertRenewalJob } from "../../../constructs/container/azurecertjob";
import {
  createAzureCertEnvironment,
  createAzureFrontendNetwork,
  createAzureStaticSiteStorage,
} from "../../../constructs/frontend/azurestaticsite";
import { createAzureIdentityWithRoles } from "../../../constructs/iam/azureidentity";
import {
  AzureAppGwBackendConfig,
  AzureAppGwListenerConfig,
  AzureAppGwPathRule,
  AzureAppGwRewriteRuleSet,
  AzureAppGwSslCertificate,
  createAzureAppGwResources,
} from "../../../constructs/loadbalancer/azureappgw";
import { createAzureKeyVault } from "../../../constructs/secrets/azurekeyvault";
import { Providers } from "../../../providers/providers";
import { frontendWafOn } from "../../../shared/waf";
import { idPart, NAME_RULES, resourceName } from "../../../utils/naming";
import { addTerraformDependency } from "../../../utils/terraformdependency";
import { frontendAzureRateLimitRules } from "./waf";

const CONFIG_FILE = "src/config/frontend/azure/staticsites.ts";
const APPGW_CONFIG_FILE = "src/config/frontend/azure/appgateways.ts";

/** Basic SKU limits per gateway: listeners, routing rules and backend pools (5 each) */
const BASIC_LIMIT = 5;
const BASIC_CAPACITY_RANGE = { min: 1, max: 2 };
const DEFAULT_CAPACITY = 1;

/** Backend: the static website endpoint over HTTPS */
const BACKEND_PORT = 443;
const BACKEND_REQUEST_TIMEOUT_SECONDS = 30;
/** Health probe of the backend (seconds; failures before the backend is taken out) */
const PROBE = { interval: 30, timeout: 30, unhealthyThreshold: 3 };
const DEFAULT_PROBE_PATH = "/";
const DEFAULT_INDEX_DOCUMENT = "index.html";
const DNS_TTL_SECONDS = 300;

/** Storage account names: 3-24 lowercase letters and digits */
const STORAGE_NAME_PATTERN = /^[a-z0-9]{3,24}$/;

/** Host name of a site: hostName, or `${name}.${PUBLIC_DOMAIN}` */
const hostNameOf = (site: AzureStaticSiteSettings): string =>
  (site.hostName ?? `${site.name}.${PUBLIC_DOMAIN}`).toLowerCase();

/** Key of a site: key ?? name (never a list position) */
const keyOf = (site: AzureStaticSiteSettings): string => site.key ?? site.name;

/** Construct ID part of a site */
const idOf = (site: AzureStaticSiteSettings): string => idPart(keyOf(site));

/** Default storage account name: <PROJECT_NAME>azurefe<key>, letters and digits only */
const defaultStorageAccountName = (key: string): string =>
  `${PROJECT_NAME}azurefe${key}`.replace(/[^a-z0-9]/gi, "").toLowerCase();

/** Azure public zone (built, src/config/publiczones.ts) that contains the host name */
function publicZoneOf(
  label: string,
  hostName: string,
  configFile: string
): string {
  const zone = publicZoneDomains("azure")
    .filter((domain) => hostName === domain || hostName.endsWith(`.${domain}`))
    .sort((a, b) => b.length - a.length)[0];
  if (!zone) {
    throw new Error(
      `${label} (${configFile}): the host name "${hostName}" is not in a built Azure public zone ` +
        `(src/config/publiczones.ts, build: true, cloud: "azure"). Add the zone there, or change hostName ` +
        `in ${configFile}.`
    );
  }
  return zone;
}

/** Record name relative to its zone ("@" for the zone itself) */
const relativeNameOf = (hostName: string, zone: string): string =>
  hostName === zone ? "@" : hostName.slice(0, -(zone.length + 1));

/** A gateway with the sites it serves (dedicated: one site; shared: every site of lbName) */
interface PlannedSite {
  site: AzureStaticSiteSettings;
  /** Construct ID part of the site (idOf) */
  id: string;
  hostName: string;
  storageName: string;
}

interface GatewayPlan {
  /** Construct ID key of the gateway: site-<id> (dedicated) or gw-<key> (shared) */
  id: string;
  /** Key of the default resource names */
  key: string;
  /** Message label for errors */
  label: string;
  configFile: string;
  names: { gateway?: string; publicIp?: string; identity?: string };
  /**
   * Public name of a dedicated site: a listener host name and a certificate
   * name. Its Let's Encrypt challenge is a CNAME to the Azure DNS name
   * (_acme-challenge-public.<host>) in the Route 53 zone of the public name
   */
  publicName?: { name: string; zoneId: string };
  /** Basic or Standard_v2 from the config; WAF_v2 when frontend.azure.enabled is on (FEAT-11 §5) */
  sku: "Basic" | "Standard_v2" | "WAF_v2";
  capacity: number;
  certificate: AzureFrontendCertificateSettings;
  sites: PlannedSite[];
}

const plannedSiteOf = (site: AzureStaticSiteSettings): PlannedSite => ({
  site,
  id: idOf(site),
  hostName: hostNameOf(site),
  storageName:
    site.names?.storageAccount ?? defaultStorageAccountName(keyOf(site)),
});

/** The gateways of the built sites (pure: no resources are created) */
function planGateways(
  publicNames: Record<string, { name: string; zoneId: string }> = {},
  built: AzureStaticSiteSettings[] = azureStaticSiteConfigs.filter((site) => site.build),
): GatewayPlan[] {
  const plans: GatewayPlan[] = [];
  for (const site of built) {
    if (site.entry.type !== "dedicated") continue;
    const entry = site.entry;
    const publicName = publicNames[site.name];
    if (publicName && !entry.certificateConfig.enabled) {
      throw new Error(
        `Azure static site "${site.name}" (${CONFIG_FILE}) has a public name, which needs a certificate ` +
          `(certificateConfig.enabled: true).`
      );
    }
    plans.push({
      id: `site-${idOf(site)}`,
      key: keyOf(site),
      label: `Azure static site "${site.name}"`,
      configFile: CONFIG_FILE,
      names: { gateway: site.names?.appGateway },
      publicName,
      sku: frontendWafOn("azure") ? "WAF_v2" : entry.sku,
      capacity: entry.capacity ?? DEFAULT_CAPACITY,
      certificate: entry.certificateConfig,
      sites: [plannedSiteOf(site)],
    });
  }
  for (const gw of azureFrontendAppGwConfigs.filter((g) => g.build)) {
    const key = gw.key ?? gw.name;
    const shared = built.filter((s) => s.entry.type === "shared" && s.entry.lbName === gw.name);
    // No built site uses it: nothing is planned (warned at validation)
    if (shared.length === 0) continue;
    if (shared.some((s) => publicNames[s.name])) {
      throw new Error(
        `Azure frontend Application Gateway "${gw.name}" (${APPGW_CONFIG_FILE}) serves a site with a public name, ` +
          `which is supported only on a dedicated gateway (entry: { type: "dedicated" } in ${CONFIG_FILE}).`
      );
    }
    plans.push({
      id: `gw-${idPart(key)}`,
      key,
      label: `Azure frontend Application Gateway "${gw.name}"`,
      configFile: APPGW_CONFIG_FILE,
      names: gw.names ?? {},
      sku: frontendWafOn("azure") ? "WAF_v2" : gw.sku,
      capacity: gw.capacity ?? DEFAULT_CAPACITY,
      certificate: gw.certificateConfig,
      sites: built
        .filter((s) => s.entry.type === "shared" && s.entry.lbName === gw.name)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(plannedSiteOf),
    });
  }
  return plans;
}

/**
 * Whether the Azure frontend creates a Let's Encrypt certificate (and so the
 * renewal job and its Log Analytics workspace): a built dedicated site, or a
 * shared gateway that a built site uses. Built from the same plans as
 * createAzureStaticSites, so an unused shared gateway does not count.
 * Call only when the Azure frontend is enabled (it warns about built sites otherwise).
 */
export function azureFrontendHasLetsEncrypt(): boolean {
  const plans = planGateways({}, enabledBuiltSites("azure", CONFIG_FILE, azureStaticSiteConfigs));
  return plans.some(
    (plan) => plan.certificate.enabled && plan.certificate.mode === "LETS_ENCRYPT",
  );
}

/**
 * Resource names of one gateway (kind, name), the same defaults as the
 * constructs use: gateway, public IP, and for Let's Encrypt the identity,
 * Key Vault certificate and renewal job.
 */
function gatewayResourceNames(plan: GatewayPlan): [string, string][] {
  const gatewayName = resourceName(plan.names.gateway, "azure", "fe-appgw", plan.key);
  const names: [string, string][] = [
    ["gateway", gatewayName],
    ["public IP", resourceName(plan.names.publicIp, "azure", "appgw-pip", gatewayName)],
  ];
  const cert = plan.certificate;
  if (cert.enabled && cert.mode === "LETS_ENCRYPT") {
    names.push(
      ["identity", resourceName(plan.names.identity, "azure", "frontend-identity", plan.key)],
      ["Key Vault certificate", resourceName(cert.keyVaultCertificateName, "azure", "frontend-cert", plan.key)],
      [
        "renewal job",
        resourceName(cert.renewalJobName, "azure", "fe-cert", plan.key, NAME_RULES.azureContainerApp),
      ]
    );
  }
  return names;
}

/** Checks of one gateway: Basic limits and the certificate settings */
function assertGatewayPlan(plan: GatewayPlan): void {
  const { certificate, sites } = plan;
  if (plan.sku === "Basic") {
    if (
      plan.capacity < BASIC_CAPACITY_RANGE.min ||
      plan.capacity > BASIC_CAPACITY_RANGE.max
    ) {
      throw new Error(
        `${plan.label} (${plan.configFile}): the Basic SKU has a fixed capacity of 1 or 2 (capacity: ${plan.capacity}).`
      );
    }
    // Each site has an HTTP listener and a routing rule, plus an HTTPS pair with a certificate
    const perSite = certificate.enabled ? 2 : 1;
    const needed = sites.length * perSite;
    if (needed > BASIC_LIMIT) {
      throw new Error(
        `${plan.label} (${plan.configFile}): the Basic SKU allows ${BASIC_LIMIT} listeners and ${BASIC_LIMIT} ` +
          `routing rules per gateway. ${sites.length} site(s) ${
            certificate.enabled
              ? "with a certificate (2 listeners each)"
              : "without a certificate (1 listener each)"
          } ` +
          `need ${needed}. Use fewer sites on this gateway, or sku "Standard_v2".`
      );
    }
    // Each site has a backend pool, plus one for its API route
    const apiRoutes = apiRoutesOf("azure");
    const pools = sites.length + sites.filter((p) => apiRoutes[p.site.name]).length;
    if (pools > BASIC_LIMIT) {
      throw new Error(
        `${plan.label} (${plan.configFile}): the Basic SKU allows ${BASIC_LIMIT} backend pools per gateway. ` +
          `${sites.length} site(s) and their API routes (src/config/frontend/sites.ts api) need ${pools}. ` +
          `Use fewer sites on this gateway, or sku "Standard_v2".`
      );
    }
  }
  if (
    certificate.enabled &&
    certificate.mode === "IMPORT" &&
    (!certificate.data || !certificate.password)
  ) {
    throw new Error(
      `${plan.label} (${plan.configFile}): the certificate (IMPORT) needs data and password.`
    );
  }
}

/**
 * Stops the synthesis on references and duplicates among the built sites and
 * gateways (names, keys, host names, storage account names), on unused shared
 * gateways, and on the gateway limits and certificate settings.
 */
function assertAzureStaticSites(): void {
  const builtGateways = azureFrontendAppGwConfigs.filter((gw) => gw.build);
  const gatewayNames = new Set<string>();
  const gatewayIds = new Set<string>();
  for (const gw of builtGateways) {
    if (gatewayNames.has(gw.name)) {
      throw new Error(
        `Azure frontend Application Gateway name "${gw.name}" is used twice (${APPGW_CONFIG_FILE}).`
      );
    }
    gatewayNames.add(gw.name);
    const id = idPart(gw.key ?? gw.name);
    if (gatewayIds.has(id)) {
      throw new Error(
        `Azure frontend Application Gateway key "${id}" is used twice (${APPGW_CONFIG_FILE}).`
      );
    }
    gatewayIds.add(id);
  }

  const built = azureStaticSiteConfigs.filter((site) => site.build);
  const siteNames = new Set<string>();
  const siteIds = new Set<string>();
  const hostNames = new Set<string>();
  const storageNames = new Set<string>();
  const usedGateways = new Set<string>();
  for (const site of built) {
    if (siteNames.has(site.name)) {
      throw new Error(
        `Azure static site name "${site.name}" is used twice (${CONFIG_FILE}).`
      );
    }
    siteNames.add(site.name);
    const id = idOf(site);
    if (siteIds.has(id)) {
      throw new Error(
        `Azure static site key "${id}" is used twice (${CONFIG_FILE}).`
      );
    }
    siteIds.add(id);

    const host = hostNameOf(site);
    if (hostNames.has(host)) {
      throw new Error(
        `Azure static host name "${host}" is used by two built sites (${CONFIG_FILE}).`
      );
    }
    hostNames.add(host);

    const storageName =
      site.names?.storageAccount ?? defaultStorageAccountName(keyOf(site));
    if (!STORAGE_NAME_PATTERN.test(storageName)) {
      throw new Error(
        `Azure static site "${site.name}" (${CONFIG_FILE}): storage account name "${storageName}" is not valid ` +
          `(3-24 lowercase letters and digits). Set names.storageAccount.`
      );
    }
    if (storageNames.has(storageName)) {
      throw new Error(
        `Azure storage account name "${storageName}" is used twice (${CONFIG_FILE}). Set names.storageAccount.`
      );
    }
    storageNames.add(storageName);

    if (site.entry.type === "shared") {
      const lbName = site.entry.lbName;
      if (!gatewayNames.has(lbName)) {
        throw new Error(
          `Azure static site "${site.name}" (${CONFIG_FILE}): entry.lbName "${lbName}" is not a built Azure ` +
            `frontend Application Gateway (build: true in ${APPGW_CONFIG_FILE}).`
        );
      }
      usedGateways.add(lbName);
    }
  }

  for (const gw of builtGateways) {
    if (!usedGateways.has(gw.name)) {
      console.warn(
        `⚠️  Warning: Azure frontend Application Gateway "${gw.name}" (${APPGW_CONFIG_FILE}) is built but no built static ` +
          `site uses it (entry: { type: "shared", lbName } in ${CONFIG_FILE}). It is not created.`
      );
    }
  }

  const plans = planGateways();
  // Several gateways share the gateway subnet (Azure allows several v2-family gateways in one
  // subnet). Each gateway's resources must still have distinct names in the resource group and
  // the Key Vault: a dedicated site's key can equal a shared gateway's key, which gives the same
  // default names.
  const owners = new Map<string, string>();
  for (const plan of plans) {
    assertGatewayPlan(plan);
    for (const [kind, name] of gatewayResourceNames(plan)) {
      const owner = owners.get(`${kind}:${name}`);
      if (owner !== undefined) {
        throw new Error(
          `${plan.label} (${plan.configFile}): the ${kind} name "${name}" is already used by ${owner}. ` +
            `Set its names (or a different key).`
        );
      }
      owners.set(`${kind}:${name}`, plan.label);
    }
  }

  for (const site of frontendSiteConfigs.filter((s) => s.build)) {
    const ref = site.clouds.azure?.staticSite;
    if (ref !== undefined && !siteNames.has(ref)) {
      throw new Error(
        `Frontend site "${site.name}" (src/config/frontend/sites.ts): clouds.azure.staticSite "${ref}" ` +
          `is not a built Azure static site (build: true in ${CONFIG_FILE}).`
      );
    }
  }
}

/** Certificate of a gateway: the listener's PFX or Key Vault secret, and what the gateway waits for */
interface GatewayCertificate {
  sslCertificate: AzureAppGwSslCertificate;
  /** User-assigned identity of the gateway (Let's Encrypt only) */
  identityId?: string;
  dependencies: TerraformResource[];
}

/** Shared pieces of the frontend's Azure resources, created once per stack */
interface FrontendAzureContext {
  scope: Construct;
  providers: Providers;
  keyVault?: KeyVault;
  certEnvironment?: ContainerAppEnvironment;
  zoneOf: (domain: string) => DataAzurermDnsZone;
}

/**
 * Let's Encrypt certificate of a gateway: a renewal job (issued during the
 * deploy) and a user-assigned identity that reads it from the Key Vault.
 * One certificate covers every host name of the gateway (its zone is shared).
 */
function createLetsEncryptCertificate(
  ctx: FrontendAzureContext,
  plan: GatewayPlan,
  sslName: string
): GatewayCertificate {
  const { scope, providers, keyVault, certEnvironment, zoneOf } = ctx;
  const cert = plan.certificate;
  if (!keyVault || !certEnvironment) {
    throw new Error(
      `${plan.label}: the frontend Key Vault and certificate environment were not created`
    );
  }
  const zoneDomains = [
    ...new Set(
      plan.sites.map((p) =>
        publicZoneOf(plan.label, p.hostName, plan.configFile)
      )
    ),
  ];
  if (zoneDomains.length !== 1) {
    throw new Error(
      `${plan.label} (${plan.configFile}): the host names of one gateway with a Let's Encrypt certificate must ` +
        `be in the same Azure public zone (found: ${zoneDomains.join(", ")}).`
    );
  }
  const zone = zoneOf(zoneDomains[0]);
  const net = frontendAzureNetworkConfig;
  const certificateName = resourceName(
    cert.keyVaultCertificateName,
    "azure",
    "frontend-cert",
    plan.key
  );

  const identity = createAzureIdentityWithRoles(scope, providers.azure, {
    name: resourceName(
      plan.names.identity,
      "azure",
      "frontend-identity",
      plan.key
    ),
    resourceGroupName: net.resourceGroupName,
    location: net.location,
    grants: [
      {
        key: "kv-secrets-user",
        role: "Key Vault Secrets User",
        scope: keyVault.id,
      },
    ],
  });

  const job = createAzureCertRenewalJob(
    scope,
    providers.azure,
    providers.null(),
    {
      certificateName,
      jobName: resourceName(
        cert.renewalJobName,
        "azure",
        "fe-cert",
        plan.key,
        NAME_RULES.azureContainerApp
      ),
      location: net.location,
      resourceGroupName: net.resourceGroupName,
      containerAppEnvironmentId: certEnvironment.id,
      // The frontend environment has the Consumption profile (createAzureCertEnvironment)
      workloadProfileName: "Consumption",
      image: azureCertRenewalConfig.image,
      cpu: azureCertRenewalConfig.cpu,
      memory: azureCertRenewalConfig.memory,
      cronExpression: azureCertRenewalConfig.cronExpression,
      replicaTimeoutSeconds: azureCertRenewalConfig.replicaTimeoutSeconds,
      scriptPath: path.join(process.cwd(), "scripts", "azure", "cert-renew.sh"),
      environment: {
        keyVaultUri: keyVault.vaultUri,
        // The host name first: lego names the files after the first domain
        domains: [
          ...plan.sites.map((p) => p.hostName),
          ...(plan.publicName ? [plan.publicName.name] : []),
        ],
        acmeServer:
          azureCertRenewalConfig.acmeDirectories[
            cert.acmeServer ?? "production"
          ],
        renewBeforeDays: azureCertRenewalConfig.renewBeforeDays,
        legoVersion: azureCertRenewalConfig.lego.version,
        legoSha256: azureCertRenewalConfig.lego.linuxAmd64Sha256,
        zoneResourceGroupName: zone.resourceGroupName,
        zoneName: zone.name,
      },
      dnsZoneId: zone.id,
      keyVaultId: keyVault.id,
      deployWait: {
        scriptPath: path.join(
          process.cwd(),
          "scripts",
          "azure",
          "cert-job-wait.sh"
        ),
        timeoutSeconds: azureCertRenewalConfig.deployWaitTimeoutSeconds,
      },
    }
  );

  // Public name: the challenge of its name is a CNAME (Route 53) to the Azure
  // DNS name that the job writes the TXT record to (lego follows CNAMEs by default)
  if (plan.publicName) {
    const challenge = new Route53Record(
      scope,
      `azure-static-${plan.id}-acme-challenge-public`,
      {
        provider: providers.aws,
        zoneId: plan.publicName.zoneId,
        name: `_acme-challenge.${plan.publicName.name}`,
        type: "CNAME",
        ttl: DNS_TTL_SECONDS,
        records: [`_acme-challenge-public.${plan.sites[0].hostName}`],
      }
    );
    addTerraformDependency(job.job, [challenge]);
  }

  return {
    // Without a version: the gateway picks up renewed versions
    sslCertificate: {
      name: sslName,
      keyVaultSecretId: `${keyVault.vaultUri}secrets/${certificateName}`,
    },
    identityId: identity.identity.id,
    dependencies: [job.issued, ...identity.roleAssignments],
  };
}

/** Names of a site's listener and routing rule in its gateway (unique within the gateway) */
const listenerNames = (siteId: string, kind: "http" | "https") => ({
  listener: resourceName(undefined, "azure", `fe-${kind}-listener`, siteId),
  rule: resourceName(undefined, "azure", `fe-${kind}-rule`, siteId),
  // Used only with the API route (path rules)
  urlPathMap: resourceName(undefined, "azure", `fe-${kind}-path-map`, siteId),
});

/** Creates the built Azure static sites. Only with Azure enabled; the checks run in every case. */
export function createAzureStaticSites(
  scope: Construct,
  providers: Providers,
  publicNames: Record<string, { name: string; zoneId: string }> = {},
  logAnalyticsWorkspaceId?: string,
  /** Filled with each site's storage account (frontend delivery) */
  targets?: FrontendDeliveryTargets
): AzureSiteEndpoint[] {
  assertAzureStaticSites();
  const endpoints: AzureSiteEndpoint[] = [];
  const built = enabledBuiltSites("azure", CONFIG_FILE, azureStaticSiteConfigs);
  if (!isCloudEnabled("azure")) return endpoints;
  const plans = planGateways(publicNames, built);
  if (plans.length === 0) return endpoints;
  // The API route of each site (src/config/frontend/sites.ts api)
  const apiRoutes = apiRoutesOf("azure");

  const provider = providers.azure;
  const dnsEnabled = isFeatureEnabled("azure", "dns");
  const net = frontendAzureNetworkConfig;

  // Records and Let's Encrypt certificates need the public zone of each host name (features.dns)
  for (const plan of plans) {
    const letsEncrypt =
      plan.certificate.enabled && plan.certificate.mode === "LETS_ENCRYPT";
    if (letsEncrypt && !dnsEnabled) {
      throw new Error(
        `${plan.label} (${plan.configFile}) has a Let's Encrypt certificate, which needs the Azure public zone ` +
          `of its host name. The base stack creates that zone only when clouds.azure.features.dns is enabled ` +
          `(src/config/commonsettings.ts). Enable features.dns for azure, or set certificateConfig.enabled to false ` +
          `in ${plan.configFile}.`
      );
    }
    if (dnsEnabled) {
      plan.sites.forEach((p) =>
        publicZoneOf(plan.label, p.hostName, plan.configFile)
      );
    }
  }

  const network = createAzureFrontendNetwork(scope, provider, {
    resourceGroupName: net.resourceGroupName,
    location: net.location,
    vnetName: resourceName(net.names.vnet, "azure", "frontend-vnet"),
    vnetAddressSpace: net.vnetAddressSpace,
    subnetName: resourceName(
      net.names.appGwSubnet,
      "azure",
      "frontend-appgw-subnet"
    ),
    subnetCidr: net.appGwSubnetCidr,
    tags: azureCommonparams.tags,
  });

  // Public zones of Azure (features.dns): looked up by name, created by the base stack
  const zones: Record<string, DataAzurermDnsZone> = {};
  const ctx: FrontendAzureContext = {
    scope,
    providers,
    zoneOf: (domain: string) => {
      zones[domain] ??= new DataAzurermDnsZone(
        scope,
        `azure-static-zone-${idPart(domain)}`,
        {
          provider,
          name: domain,
          resourceGroupName: RESOURCE_GROUP,
        }
      );
      return zones[domain];
    },
  };

  // Let's Encrypt: the frontend Key Vault (public, RBAC) and the renewal job's environment (no VNet)
  if (
    plans.some(
      (p) => p.certificate.enabled && p.certificate.mode === "LETS_ENCRYPT"
    )
  ) {
    ctx.keyVault = createAzureKeyVault(scope, provider, {
      ...frontendAzureKeyVaultConfig,
      publicNetworkAccess: true,
    }).keyVault;
    ctx.certEnvironment = createAzureCertEnvironment(scope, provider, {
      name: resourceName(
        net.names.certEnvironment,
        "azure",
        "frontend-cert-env"
      ),
      resourceGroupName: net.resourceGroupName,
      location: net.location,
      logAnalyticsWorkspaceId,
    });
  }

  for (const plan of plans) {
    const multi = plan.sites.length > 1;
    const certificate = plan.certificate;
    const sslName = `cert-${plan.id}`;

    // Storage account with the static website of each site
    const storages = plan.sites.map((p) => {
      const cfg = p.site.website;
      const indexDocument = cfg?.indexDocument ?? DEFAULT_INDEX_DOCUMENT;
      return {
        p,
        storage: createAzureStaticSiteStorage(scope, provider, {
          id: p.id,
          name: p.storageName,
          resourceGroupName: net.resourceGroupName,
          location: net.location,
          indexDocument,
          error404Document:
            cfg?.error404Document ??
            (p.site.spaFallback ? indexDocument : undefined),
          tags: azureCommonparams.tags,
        }),
      };
    });

    // Certificate: Let's Encrypt (renewal job) or IMPORT (PFX)
    let cert: GatewayCertificate | undefined;
    if (certificate.enabled && certificate.mode === "LETS_ENCRYPT") {
      cert = createLetsEncryptCertificate(ctx, plan, sslName);
    } else if (certificate.enabled) {
      cert = {
        sslCertificate: {
          name: sslName,
          data: certificate.data!,
          password: certificate.password!,
        },
        dependencies: [],
      };
    }

    // Listeners and backends: each site's storage web endpoint behind its host name
    const listeners: AzureAppGwListenerConfig[] = [];
    const backends: AzureAppGwBackendConfig[] = [];
    const rewriteRuleSets: AzureAppGwRewriteRuleSet[] = [];
    plan.sites.forEach((p, i) => {
      // Security response headers (src/stacks/frontend/securityheaders.ts): one
      // rewrite rule set per site, on the listener's default route. HSTS with
      // the gateway's certificate only.
      const staticHeaders = staticResponseHeaders({ certificate: certificate.enabled });
      const staticRewrite = staticHeaders.length > 0 ? `static-headers-${p.id}` : undefined;
      if (staticRewrite) {
        rewriteRuleSets.push({ name: staticRewrite, requestHeaders: [], responseHeaders: staticHeaders });
      }
      // API route (src/config/frontend/sites.ts api): /api/* to the API of
      // Azure, with the request headers (ORIGIN_VERIFY_TOKEN) and the API's
      // response headers added by a rewrite rule set
      const route = apiRoutes[p.site.name];
      let pathRules: AzureAppGwPathRule[] | undefined;
      if (route) {
        const apiBackend = `api-${p.id}`;
        backends.push({
          name: apiBackend,
          port: BACKEND_PORT,
          protocol: "Https",
          requestTimeout: BACKEND_REQUEST_TIMEOUT_SECONDS,
          hostName: route.hostName,
          targetFqdns: [route.hostName],
          pickHostNameFromBackendAddress: false,
          probe: { path: API_PROBE_PATH, ...PROBE },
        });
        const apiHeaders = apiResponseHeaders({ certificate: certificate.enabled });
        const rewrite =
          route.headers.length > 0 || apiHeaders.length > 0 ? `api-headers-${p.id}` : undefined;
        if (rewrite) {
          rewriteRuleSets.push({
            name: rewrite,
            requestHeaders: route.headers,
            responseHeaders: apiHeaders,
          });
        }
        pathRules = [
          { name: `api-${p.id}`, paths: API_ROUTE_PATHS, backendName: apiBackend, rewriteRuleSetName: rewrite },
        ];
      }
      const webHost = storages[i].storage.account.primaryWebHost;
      backends.push({
        name: p.id,
        port: BACKEND_PORT,
        protocol: "Https",
        requestTimeout: BACKEND_REQUEST_TIMEOUT_SECONDS,
        hostName: webHost,
        targetFqdns: [webHost],
        pickHostNameFromBackendAddress: false,
        probe: { path: p.site.probePath ?? DEFAULT_PROBE_PATH, ...PROBE },
      });
      if (certificate.enabled) {
        listeners.push(
          {
            name: `https-${p.id}`,
            names: listenerNames(p.id, "https"),
            port: 443,
            protocol: "Https",
            sslCertificateName: sslName,
            defaultBackendName: p.id,
            pathRules,
            rewriteRuleSetName: staticRewrite,
            hostNames: [
              p.hostName,
              ...(plan.publicName ? [plan.publicName.name] : []),
            ],
          },
          {
            name: `http-${p.id}`,
            names: {
              ...listenerNames(p.id, "http"),
              redirect: resourceName(
                undefined,
                "azure",
                "fe-http-redirect",
                p.id
              ),
            },
            port: 80,
            protocol: "Http",
            redirectToListener: `https-${p.id}`,
            hostNames: [
              p.hostName,
              ...(plan.publicName ? [plan.publicName.name] : []),
            ],
          }
        );
      } else {
        listeners.push({
          name: `http-${p.id}`,
          names: listenerNames(p.id, "http"),
          port: 80,
          protocol: "Http",
          defaultBackendName: p.id,
          // A single site takes every request; several sites are told apart by Host
          hostNames: multi ? [p.hostName] : undefined,
          pathRules,
          rewriteRuleSetName: staticRewrite,
        });
      }
    });

    const gateway = createAzureAppGwResources(scope, provider, {
      key: plan.id,
      name: resourceName(plan.names.gateway, "azure", "fe-appgw", plan.key),
      // Explicit sub-resource names: the default names are cut at 63 characters
      names: {
        publicIp: plan.names.publicIp,
        frontendPorts: {
          80: resourceName(undefined, "azure", "fe-port", "80"),
          443: resourceName(undefined, "azure", "fe-port", "443"),
        },
      },
      location: net.location,
      resourceGroupName: net.resourceGroupName,
      build: true,
      useAutoscale: false,
      sku: { name: plan.sku, tier: plan.sku, capacity: plan.capacity },
      enableHttp2: true,
      subnetId: network.appGwSubnet.id,
      listeners,
      backends,
      rewriteRuleSets: rewriteRuleSets.length > 0 ? rewriteRuleSets : undefined,
      sslCertificates: cert ? [cert.sslCertificate] : undefined,
      identityIds: cert?.identityId ? [cert.identityId] : undefined,
      // FEAT-11 §5: WAF_v2 with the API's policy and the rate limit; the WAF log goes to the
      // frontend workspace only when it exists (Let's Encrypt renewal job, see azureFrontendHasLetsEncrypt)
      ...(plan.sku === "WAF_v2"
        ? {
            wafConfig: frontendAzureWafConfig,
            wafCustomRules: frontendAzureRateLimitRules(),
            wafLogWorkspaceId: logAnalyticsWorkspaceId,
          }
        : {}),
      tags: azureCommonparams.tags,
    });
    // The certificate exists (renewal job issued it during the deploy) and the
    // gateway's identity can read it before the gateway is created
    addTerraformDependency(
      gateway.appGw,
      network.appGwSubnet,
      cert?.dependencies ?? []
    );

    // A records of the host names (features.dns) and outputs
    plan.sites.forEach((p, i) => {
      if (dnsEnabled) {
        const domain = publicZoneOf(plan.label, p.hostName, plan.configFile);
        const zone = ctx.zoneOf(domain);
        new DnsARecord(scope, `azure-static-${p.id}-record-a`, {
          provider,
          name: relativeNameOf(p.hostName, domain),
          resourceGroupName: zone.resourceGroupName,
          zoneName: zone.name,
          ttl: DNS_TTL_SECONDS,
          targetResourceId: gateway.publicIp.id,
        });
      }
      if (targets) {
        targets.azure[p.site.name] = {
          storageAccountName: storages[i].storage.account.name,
          storageAccountId: storages[i].storage.account.id,
        };
      }
      new TerraformOutput(scope, `azure-static-${p.id}-storage-account-name`, {
        value: storages[i].storage.account.name,
      });
      new TerraformOutput(scope, `azure-static-${p.id}-web-host`, {
        value: storages[i].storage.account.primaryWebHost,
      });
    });
    new TerraformOutput(scope, `azure-static-gateway-${plan.id}-ip`, {
      value: gateway.publicIp.ipAddress,
    });
    // Weighted record of the public name: the gateway's public IP
    if (plan.publicName) {
      endpoints.push({
        site: plan.sites[0].site.name,
        hostName: plan.sites[0].hostName,
        address: gateway.publicIp.ipAddress,
      });
    }
  }
  return endpoints;
}

/** Endpoint of an Azure static site (its gateway's public IP), for the weighted records of its public name */
export interface AzureSiteEndpoint {
  site: string;
  hostName: string;
  address: string;
}
