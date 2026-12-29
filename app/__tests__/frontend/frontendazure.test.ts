/**
 * Azure static sites (FEAT-05 PR4): src/config/frontend/azure/*.ts, built by
 * src/stacks/frontend/azure/staticsites.ts into the frontend stack. The config arrays
 * are changed in memory for each test and restored afterwards.
 */
import { PUBLIC_DOMAIN } from "../../src/config/shared/azure/common";
import { clouds } from "../../src/config/commonsettings";
import {
  AzureFrontendAppGwSettings,
  AzureFrontendCertificateSettings,
  azureFrontendAppGwConfigs,
} from "../../src/config/frontend/azure/appgateways";
import { frontendAzureNetworkConfig } from "../../src/config/frontend/azure/network";
import {
  AzureStaticSiteSettings,
  azureStaticSiteConfigs,
} from "../../src/config/frontend/azure/staticsites";
import {
  FrontendSiteSettings,
  frontendSiteConfigs,
} from "../../src/config/frontend/sites";
import { synthCase } from "../../scripts/dev/synthmatrix";

const savedSites = [...azureStaticSiteConfigs];
const savedGateways = [...azureFrontendAppGwConfigs];
const savedFrontends = [...frontendSiteConfigs];

// The committed examples are built (src/config/frontend/**): each test declares its own sites
beforeEach(() => {
  azureStaticSiteConfigs.splice(0, azureStaticSiteConfigs.length);
  azureFrontendAppGwConfigs.splice(0, azureFrontendAppGwConfigs.length);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length);
});

afterEach(() => {
  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    ...savedSites
  );
  azureFrontendAppGwConfigs.splice(
    0,
    azureFrontendAppGwConfigs.length,
    ...savedGateways
  );
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, ...savedFrontends);
});

// Azure switched on for the synthesis (the committed config has it off), with
// the Azure public zones (features.dns: the base stack creates them)
const azureOn = {
  clouds: {
    ...clouds,
    azure: {
      ...clouds.azure,
      enabled: true,
      features: { ...clouds.azure.features, dns: true },
    },
  },
};
const azureOnWithoutDns = {
  clouds: {
    ...clouds,
    azure: {
      ...clouds.azure,
      enabled: true,
      features: { ...clouds.azure.features, dns: false },
    },
  },
};
const azureOff = {
  clouds: { ...clouds, azure: { ...clouds.azure, enabled: false } },
};

const LE: AzureFrontendCertificateSettings = {
  enabled: true,
  mode: "LETS_ENCRYPT",
};
const NO_CERT: AzureFrontendCertificateSettings = {
  enabled: false,
  mode: "LETS_ENCRYPT",
};

const site = (
  over: Partial<AzureStaticSiteSettings> = {}
): AzureStaticSiteSettings => ({
  build: true,
  name: "feweb",
  entry: {
    type: "dedicated",
    sku: "Basic",
    capacity: 1,
    certificateConfig: LE,
  },
  ...over,
});

const sharedSite = (
  name: string,
  lbName: string,
  over: Partial<AzureStaticSiteSettings> = {}
) => site({ name, entry: { type: "shared", lbName }, ...over });

const gateway = (
  over: Partial<AzureFrontendAppGwSettings> = {}
): AzureFrontendAppGwSettings => ({
  build: true,
  name: "frontend-appgw",
  sku: "Basic",
  capacity: 1,
  certificateConfig: LE,
  ...over,
});

const frontendFor = (azure: string): FrontendSiteSettings => ({
  build: true,
  name: "feweb",
  clouds: { azure: { staticSite: azure } },
});

const synthFrontend = (overrides: Record<string, unknown> = azureOn) =>
  synthCase({ name: "frontend-azure", overrides }, "frontend");

const resourcesOf = (synth: any, type: string): [string, any][] =>
  Object.entries(synth.resource?.[type] ?? {});
const one = (synth: any, type: string): any => {
  const found = resourcesOf(synth, type);
  expect(found).toHaveLength(1);
  return found[0][1];
};
const hostName = `feweb.${PUBLIC_DOMAIN}`;
const AZURE_TYPES = [
  "azurerm_storage_account",
  "azurerm_storage_account_static_website",
  "azurerm_virtual_network",
  "azurerm_subnet",
  "azurerm_public_ip",
  "azurerm_application_gateway",
  "azurerm_user_assigned_identity",
  "azurerm_key_vault",
  "azurerm_container_app_environment",
  "azurerm_container_app_job",
  "azurerm_dns_a_record",
  "azurerm_private_endpoint",
  "azurerm_private_dns_zone",
  "null_resource",
];
/** Resources that exist only with a Let's Encrypt certificate */
const CERT_TYPES = [
  "azurerm_key_vault",
  "azurerm_container_app_environment",
  "azurerm_container_app_job",
  "azurerm_user_assigned_identity",
  "null_resource",
];

test("no Azure sites declared: the frontend stack has no Azure static site resources", () => {
  const synth = synthFrontend();
  for (const type of AZURE_TYPES) {
    expect(resourcesOf(synth, type)).toHaveLength(0);
  }
});

test("Azure off: nothing is created even when built", () => {
  azureStaticSiteConfigs.push(site());
  const synth = synthFrontend(azureOff);
  for (const type of AZURE_TYPES) {
    expect(resourcesOf(synth, type)).toHaveLength(0);
  }
});

test("dedicated Basic site with Let's Encrypt: gateway, listeners, backend and probe", () => {
  azureStaticSiteConfigs.push(site());
  const synth = synthFrontend();

  const gw = one(synth, "azurerm_application_gateway");
  expect(gw.sku).toEqual({ name: "Basic", tier: "Basic", capacity: 1 });
  expect(gw.autoscale_configuration).toBeUndefined();

  // Listeners: HTTPS for the host name, HTTP redirecting to it
  const [https, http] = gw.http_listener;
  expect(https).toMatchObject({
    protocol: "Https",
    host_names: [hostName],
    ssl_certificate_name: "cert-site-feweb",
  });
  expect(http).toMatchObject({ protocol: "Http", host_names: [hostName] });
  expect(gw.redirect_configuration).toHaveLength(1);
  expect(gw.redirect_configuration[0].target_listener_name).toBe(https.name);
  expect(gw.request_routing_rule).toHaveLength(2);
  expect(
    gw.frontend_port
      .map((p: any) => p.port)
      .sort((a: number, b: number) => a - b)
  ).toEqual([80, 443]);

  // Backend: the blob web endpoint, Host header and probe name it too
  const blobHost =
    "${azurerm_storage_account.azure-static-feweb-storage.primary_web_host}";
  expect(gw.backend_address_pool[0].fqdns).toEqual([blobHost]);
  expect(gw.backend_http_settings[0]).toMatchObject({
    protocol: "Https",
    port: 443,
    host_name: blobHost,
    pick_host_name_from_backend_address: false,
    probe_name: gw.probe[0].name,
  });
  expect(gw.probe[0]).toMatchObject({
    protocol: "Https",
    host: blobHost,
    path: "/",
    pick_host_name_from_backend_http_settings: false,
  });

  // Key Vault certificate without a version, read with the gateway's identity
  expect(gw.ssl_certificate[0].key_vault_secret_id).toMatch(
    /secrets\/multicloud-azure-frontend-cert-feweb$/
  );
  expect(gw.identity.type).toBe("UserAssigned");
  expect(gw.identity.identity_ids).toHaveLength(1);

  // The gateway waits for the certificate (renewal job issued) and the identity's role
  const nullRes = one(synth, "null_resource");
  expect(gw.depends_on).toEqual(
    expect.arrayContaining([
      "null_resource.cert-renew-wait-multicloud-azure-frontend-cert-feweb",
      expect.stringMatching(
        /^azurerm_role_assignment\.role-multicloud-azure-frontend-identity-feweb-kv-secrets-user$/
      ),
    ])
  );
  expect(nullRes.triggers.jobId).toBeDefined();

  // Public IP is static and standard; the A record points to it
  expect(one(synth, "azurerm_public_ip")).toMatchObject({
    allocation_method: "Static",
    sku: "Standard",
  });
  const record = one(synth, "azurerm_dns_a_record");
  expect(record).toMatchObject({ name: "feweb", ttl: 300 });
  expect(record.target_resource_id).toContain(
    "azurerm_public_ip.pip-site-feweb.id"
  );
});

test("dedicated site: storage account with static website, TLS 1.2 and https only", () => {
  azureStaticSiteConfigs.push(site());
  const synth = synthFrontend();
  expect(one(synth, "azurerm_storage_account")).toMatchObject({
    account_kind: "StorageV2",
    min_tls_version: "TLS1_2",
    https_traffic_only_enabled: true,
    allow_nested_items_to_be_public: false,
    name: "multicloudazurefefeweb",
  });
  expect(one(synth, "azurerm_storage_account_static_website")).toMatchObject({
    index_document: "index.html",
  });
  expect(
    one(synth, "azurerm_storage_account_static_website").error_404_document
  ).toBeUndefined();
});

test("frontend VNet is separate from the backend's and holds the gateway subnet", () => {
  azureStaticSiteConfigs.push(site());
  const synth = synthFrontend();
  expect(one(synth, "azurerm_virtual_network")).toMatchObject({
    address_space: [frontendAzureNetworkConfig.vnetAddressSpace],
  });
  expect(one(synth, "azurerm_subnet")).toMatchObject({
    address_prefixes: [frontendAzureNetworkConfig.appGwSubnetCidr],
  });
  expect(frontendAzureNetworkConfig.vnetAddressSpace).toBe("10.200.0.0/16");
  // The gateway is in the frontend subnet
  expect(
    one(synth, "azurerm_application_gateway").gateway_ip_configuration[0]
      .subnet_id
  ).toContain("azurerm_subnet.azure-frontend-appgw-subnet.id");
});

test("Key Vault: public network access, RBAC only, no private endpoint or private DNS", () => {
  azureStaticSiteConfigs.push(site());
  const synth = synthFrontend();
  expect(one(synth, "azurerm_key_vault")).toMatchObject({
    public_network_access_enabled: true,
    rbac_authorization_enabled: true,
    purge_protection_enabled: false,
    sku_name: "standard",
  });
  expect(resourcesOf(synth, "azurerm_private_endpoint")).toHaveLength(0);
  expect(resourcesOf(synth, "azurerm_private_dns_zone")).toHaveLength(0);
  expect(
    resourcesOf(synth, "azurerm_private_dns_zone_virtual_network_link")
  ).toHaveLength(0);
});

test("renewal job: frontend environment without VNet, roles on the zone and the Key Vault, domains", () => {
  azureStaticSiteConfigs.push(site());
  const synth = synthFrontend();

  const env = one(synth, "azurerm_container_app_environment");
  expect(env.infrastructure_subnet_id).toBeUndefined();
  expect(env.name).toBe("multicloud-azure-frontend-cert-env");
  expect(env.workload_profile).toEqual([
    { name: "Consumption", workload_profile_type: "Consumption" },
  ]);

  const job = one(synth, "azurerm_container_app_job");
  expect(job.name).toBe("multicloud-azure-fe-cert-feweb");
  expect(job.workload_profile_name).toBe("Consumption");
  expect(job.container_app_environment_id).toContain(
    "azurerm_container_app_environment.azure-frontend-cert-env.id"
  );
  expect(job.identity).toEqual({ type: "SystemAssigned" });
  const envVars = Object.fromEntries(
    job.template.container[0].env.map((e: { name: string; value: string }) => [
      e.name,
      e.value,
    ])
  );
  expect(envVars.DOMAINS).toBe(hostName);
  expect(envVars.CERT_NAME).toBe("multicloud-azure-frontend-cert-feweb");
  expect(envVars.ACME_SERVER).toBe(
    "https://acme-v02.api.letsencrypt.org/directory"
  );
  expect(envVars.AZURE_ZONE_NAME).toContain("azurerm_dns_zone");

  const roles = resourcesOf(synth, "azurerm_role_assignment").map(([, r]) => r);
  const jobRoles = roles.filter((r) =>
    String(r.principal_id).includes("azurerm_container_app_job")
  );
  expect(jobRoles.map((r) => r.role_definition_name).sort()).toEqual([
    "DNS Zone Contributor",
    "Key Vault Certificates Officer",
  ]);
  // The wait for the first issuance runs after the roles exist
  const nullRes = one(synth, "null_resource");
  expect(nullRes.depends_on).toEqual(
    expect.arrayContaining([expect.stringContaining("role_assignment")])
  );
  expect(nullRes.provisioner[0]["local-exec"].command).toContain(
    "azure/cert-job-wait.sh"
  );
  expect(nullRes.provisioner[0]["local-exec"].environment.JOB_NAME).toContain(
    "azurerm_container_app_job"
  );
});

test("shared gateway with two sites: one gateway, a listener pair and probe per host name", () => {
  azureFrontendAppGwConfigs.splice(
    0,
    azureFrontendAppGwConfigs.length,
    gateway({ sku: "Standard_v2", capacity: 2 })
  );
  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    sharedSite("site-a", "frontend-appgw", {
      hostName: `site-a.${PUBLIC_DOMAIN}`,
    }),
    sharedSite("site-b", "frontend-appgw", {
      hostName: `site-b.${PUBLIC_DOMAIN}`,
      spaFallback: true,
    })
  );
  const synth = synthFrontend();

  expect(resourcesOf(synth, "azurerm_application_gateway")).toHaveLength(1);
  const gw = one(synth, "azurerm_application_gateway");
  expect(gw.sku).toEqual({
    name: "Standard_v2",
    tier: "Standard_v2",
    capacity: 2,
  });
  expect(gw.http_listener.map((l: any) => l.host_names)).toEqual([
    [`site-a.${PUBLIC_DOMAIN}`],
    [`site-a.${PUBLIC_DOMAIN}`],
    [`site-b.${PUBLIC_DOMAIN}`],
    [`site-b.${PUBLIC_DOMAIN}`],
  ]);
  expect(gw.backend_address_pool).toHaveLength(2);
  expect(gw.probe).toHaveLength(2);
  expect(gw.request_routing_rule).toHaveLength(4);
  // Port 443 and 80 are each listed once
  expect(gw.frontend_port).toHaveLength(2);

  // Two storage accounts, two A records to the one gateway's IP
  expect(resourcesOf(synth, "azurerm_storage_account")).toHaveLength(2);
  const records = resourcesOf(synth, "azurerm_dns_a_record").map(([, r]) => r);
  expect(records.map((r) => r.name).sort()).toEqual(["site-a", "site-b"]);
  for (const r of records)
    expect(r.target_resource_id).toContain(
      "azurerm_public_ip.pip-gw-frontend-appgw.id"
    );

  // One certificate with both host names: one renewal job for the gateway
  const job = one(synth, "azurerm_container_app_job");
  const domains = job.template.container[0].env.find(
    (e: any) => e.name === "DOMAINS"
  ).value;
  expect(domains).toBe(`site-a.${PUBLIC_DOMAIN} site-b.${PUBLIC_DOMAIN}`);
  expect(
    resourcesOf(synth, "azurerm_storage_account_static_website")
  ).toHaveLength(2);
});

test("certificate disabled: HTTP only, no Key Vault, job, identity or certificate", () => {
  azureStaticSiteConfigs.push(
    site({
      entry: { type: "dedicated", sku: "Basic", certificateConfig: NO_CERT },
    })
  );
  const synth = synthFrontend();
  for (const type of CERT_TYPES) {
    expect(resourcesOf(synth, type)).toHaveLength(0);
  }
  const gw = one(synth, "azurerm_application_gateway");
  expect(gw.ssl_certificate).toBeUndefined();
  expect(gw.redirect_configuration).toEqual([]);
  expect(gw.http_listener).toHaveLength(1);
  expect(gw.http_listener[0].protocol).toBe("Http");
  // A single site takes every request: no host name on the listener
  expect(gw.http_listener[0].host_names).toBeUndefined();
  // The A record still points to the gateway (features.dns on)
  expect(resourcesOf(synth, "azurerm_dns_a_record")).toHaveLength(1);
});

test("IMPORT certificate: the PFX goes to the gateway, no Key Vault or renewal job", () => {
  azureStaticSiteConfigs.push(
    site({
      entry: {
        type: "dedicated",
        sku: "Basic",
        certificateConfig: {
          enabled: true,
          mode: "IMPORT",
          data: "dGVzdC1wZngtZGF0YQ==",
          password: "test-pass",
        },
      },
    })
  );
  const synth = synthFrontend();
  expect(resourcesOf(synth, "azurerm_key_vault")).toHaveLength(0);
  expect(resourcesOf(synth, "azurerm_container_app_job")).toHaveLength(0);
  const gw = one(synth, "azurerm_application_gateway");
  expect(gw.ssl_certificate).toEqual([
    expect.objectContaining({
      name: "cert-site-feweb",
      data: "dGVzdC1wZngtZGF0YQ==",
      password: "test-pass",
    }),
  ]);
  expect(gw.identity).toBeUndefined();
});

test("spaFallback: the 404 document is index.html; an explicit error404Document wins", () => {
  azureStaticSiteConfigs.push(site({ spaFallback: true }));
  expect(
    one(synthFrontend(), "azurerm_storage_account_static_website")
      .error_404_document
  ).toBe("index.html");

  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    site({
      spaFallback: true,
      website: { error404Document: "404.html" },
    })
  );
  expect(
    one(synthFrontend(), "azurerm_storage_account_static_website")
      .error_404_document
  ).toBe("404.html");
});

test("the frontend VNet does not overlap the backend's VNets", () => {
  const ranges = ["10.0.0.0/16", "10.1.0.0/16", "10.2.0.0/16", "10.100.0.0/16"];
  const toInt = (ip: string) =>
    ip.split(".").reduce((acc, octet) => acc * 256 + Number(octet), 0);
  const span = (cidr: string) => {
    const [ip, prefix] = cidr.split("/");
    const start = toInt(ip);
    return [start, start + 2 ** (32 - Number(prefix)) - 1] as const;
  };
  const [fs, fe] = span(frontendAzureNetworkConfig.vnetAddressSpace);
  for (const range of ranges) {
    const [s, e] = span(range);
    expect(fe < s || fs > e).toBe(true);
  }
  const [subnetStart, subnetEnd] = span(
    frontendAzureNetworkConfig.appGwSubnetCidr
  );
  expect(subnetStart >= fs && subnetEnd <= fe).toBe(true);
});

test("Basic shared gateway: three sites without a certificate fit (one listener each)", () => {
  azureFrontendAppGwConfigs.splice(
    0,
    azureFrontendAppGwConfigs.length,
    gateway({ certificateConfig: NO_CERT })
  );
  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    sharedSite("site-a", "frontend-appgw", {
      hostName: `site-a.${PUBLIC_DOMAIN}`,
    }),
    sharedSite("site-b", "frontend-appgw", {
      hostName: `site-b.${PUBLIC_DOMAIN}`,
    }),
    sharedSite("site-c", "frontend-appgw", {
      hostName: `site-c.${PUBLIC_DOMAIN}`,
    })
  );
  const gw = one(synthFrontend(), "azurerm_application_gateway");
  expect(gw.http_listener).toHaveLength(3);
  expect(gw.backend_address_pool).toHaveLength(3);
});

test("synthesis stops: Basic shared gateway with more listeners than 5 (two sites with a certificate)", () => {
  azureFrontendAppGwConfigs.splice(
    0,
    azureFrontendAppGwConfigs.length,
    gateway()
  );
  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    sharedSite("site-a", "frontend-appgw", {
      hostName: `site-a.${PUBLIC_DOMAIN}`,
    }),
    sharedSite("site-b", "frontend-appgw", {
      hostName: `site-b.${PUBLIC_DOMAIN}`,
    }),
    sharedSite("site-c", "frontend-appgw", {
      hostName: `site-c.${PUBLIC_DOMAIN}`,
    })
  );
  expect(() => synthFrontend()).toThrow(/Basic SKU allows 5 listeners/);
});

test("two dedicated Application Gateways share the gateway subnet: distinct resources", () => {
  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    site({ name: "feweb" }),
    site({ name: "other", hostName: `other.${PUBLIC_DOMAIN}` })
  );
  const synth = synthFrontend();

  const gws = resourcesOf(synth, "azurerm_application_gateway").map(([, g]) => g);
  expect(gws).toHaveLength(2);
  expect(new Set(gws.map((g) => g.name)).size).toBe(2);
  // Both gateways sit in the one gateway subnet
  expect(resourcesOf(synth, "azurerm_subnet")).toHaveLength(1);
  const subnetRefs = gws.map((g) => g.gateway_ip_configuration[0].subnet_id);
  expect(subnetRefs[0]).toBe(subnetRefs[1]);

  expect(resourcesOf(synth, "azurerm_public_ip")).toHaveLength(2);
  expect(new Set(resourcesOf(synth, "azurerm_public_ip").map(([, p]) => p.name)).size).toBe(2);
  expect(resourcesOf(synth, "azurerm_user_assigned_identity")).toHaveLength(2);
  expect(resourcesOf(synth, "azurerm_container_app_job")).toHaveLength(2);
  expect(resourcesOf(synth, "azurerm_key_vault")).toHaveLength(1);
  // Each gateway reads its own certificate from the shared vault
  const certNames = gws.map((g) => g.ssl_certificate[0].key_vault_secret_id);
  expect(new Set(certNames).size).toBe(2);
  // Each site keeps its own record to its own gateway's public IP
  const records = resourcesOf(synth, "azurerm_dns_a_record").map(([, r]) => r.target_resource_id);
  expect(new Set(records).size).toBe(2);
});

test("shared gateway and dedicated site share the gateway subnet: distinct resources", () => {
  azureFrontendAppGwConfigs.splice(
    0,
    azureFrontendAppGwConfigs.length,
    gateway({ sku: "Standard_v2", capacity: 2 })
  );
  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    sharedSite("site-a", "frontend-appgw", { hostName: `site-a.${PUBLIC_DOMAIN}` }),
    site({ name: "feweb" })
  );
  const synth = synthFrontend();
  const gws = resourcesOf(synth, "azurerm_application_gateway").map(([, g]) => g);
  expect(new Set(gws.map((g) => g.name)).size).toBe(2);
  expect(gws.map((g) => g.name).join(" ")).toMatch(/fe-appgw-feweb/);
  expect(gws.map((g) => g.name).join(" ")).toMatch(/fe-appgw-frontend-appgw/);
  expect(resourcesOf(synth, "azurerm_subnet")).toHaveLength(1);
  expect(resourcesOf(synth, "azurerm_user_assigned_identity")).toHaveLength(2);
});

test("synthesis stops: two gateways with the same resource name (dedicated key equals a shared gateway key)", () => {
  azureFrontendAppGwConfigs.splice(
    0,
    azureFrontendAppGwConfigs.length,
    gateway({ key: "shared" })
  );
  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    sharedSite("site-a", "frontend-appgw", { hostName: `site-a.${PUBLIC_DOMAIN}` }),
    site({ key: "shared", name: "feweb" })
  );
  expect(() => synthFrontend()).toThrow(/is already used by/);
});

test("synthesis stops: Basic capacity outside 1-2", () => {
  azureStaticSiteConfigs.push(
    site({
      entry: {
        type: "dedicated",
        sku: "Basic",
        capacity: 3,
        certificateConfig: LE,
      },
    })
  );
  expect(() => synthFrontend()).toThrow(/fixed capacity of 1 or 2/);
});

test("synthesis stops: Let's Encrypt without features.dns of azure", () => {
  azureStaticSiteConfigs.push(site());
  expect(() => synthFrontend(azureOnWithoutDns)).toThrow(
    /needs the Azure public zone/
  );
});

test("synthesis stops: host name outside the built Azure public zones", () => {
  azureStaticSiteConfigs.push(site({ hostName: "feweb.example.org" }));
  expect(() => synthFrontend()).toThrow(/not in a built Azure public zone/);
});

test("synthesis stops: shared site refers to an unknown gateway", () => {
  azureStaticSiteConfigs.push(sharedSite("feweb", "missing-gateway"));
  expect(() => synthFrontend()).toThrow(
    /is not a built Azure frontend Application Gateway/
  );
});

test("built gateway that no built site uses: a warning, and no gateway is created for it", () => {
  azureFrontendAppGwConfigs.push(gateway({ name: "unused-gateway" }));
  azureStaticSiteConfigs.push(site());
  const warnings: string[] = [];
  const synth = synthCase({ name: "frontend-azure", overrides: azureOn, onWarn: (m) => warnings.push(m) }, "frontend");
  expect(warnings).toContainEqual(
    expect.stringMatching(/Azure frontend Application Gateway "unused-gateway" .* is built but no built static site uses it/),
  );
  // only the dedicated site's gateway
  expect(resourcesOf(synth, "azurerm_application_gateway")).toHaveLength(1);
});

test("synthesis stops: duplicate site names and host names", () => {
  azureStaticSiteConfigs.push(site(), site());
  expect(() => synthFrontend()).toThrow(
    /Azure static site name "feweb" is used twice/
  );

  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    site(),
    site({ name: "other", hostName: hostName })
  );
  expect(() => synthFrontend()).toThrow(
    /host name .* is used by two built sites/
  );
});

test("synthesis stops: storage account name not valid (or the default is too long)", () => {
  azureStaticSiteConfigs.push(site({ names: { storageAccount: "Not_Valid" } }));
  expect(() => synthFrontend()).toThrow(
    /storage account name "Not_Valid" is not valid/
  );
});

test("synthesis stops: IMPORT certificate without password", () => {
  azureStaticSiteConfigs.push(
    site({
      entry: {
        type: "dedicated",
        sku: "Basic",
        certificateConfig: { enabled: true, mode: "IMPORT", data: "x" },
      },
    })
  );
  expect(() => synthFrontend()).toThrow(/needs data and password/);
});

test("synthesis stops: frontend site refers to an unknown Azure static site", () => {
  frontendSiteConfigs.splice(
    0,
    frontendSiteConfigs.length,
    frontendFor("missing-site")
  );
  expect(() => synthFrontend()).toThrow(
    /clouds.azure.staticSite "missing-site" is not a built Azure static site/
  );
});

test("frontend site refers to a built Azure static site: synthesizes", () => {
  azureStaticSiteConfigs.push(site());
  frontendSiteConfigs.splice(
    0,
    frontendSiteConfigs.length,
    frontendFor("feweb")
  );
  expect(
    resourcesOf(synthFrontend(), "azurerm_application_gateway")
  ).toHaveLength(1);
});

test("unused shared gateway with Let's Encrypt (not created): no Log Analytics workspace", () => {
  // The gateway is built but no built site uses it, so it is not created (warned in staticsites.ts)
  azureFrontendAppGwConfigs.push(gateway({ certificateConfig: LE }));
  azureStaticSiteConfigs.push(
    site({ entry: { type: "dedicated", sku: "Basic", capacity: 1, certificateConfig: NO_CERT } })
  );
  const synth = synthFrontend();
  expect(resourcesOf(synth, "azurerm_application_gateway")).toHaveLength(1);
  expect(resourcesOf(synth, "azurerm_log_analytics_workspace")).toHaveLength(0);
  expect(resourcesOf(synth, "azurerm_monitor_scheduled_query_rules_alert_v2")).toHaveLength(0);
});

test("shared gateway with Let's Encrypt used by a built site: Log Analytics workspace exists", () => {
  azureFrontendAppGwConfigs.push(gateway({ certificateConfig: LE }));
  azureStaticSiteConfigs.push(
    sharedSite("site-a", "frontend-appgw", { hostName: `site-a.${PUBLIC_DOMAIN}` })
  );
  const synth = synthFrontend();
  expect(resourcesOf(synth, "azurerm_log_analytics_workspace")).toHaveLength(1);
});
