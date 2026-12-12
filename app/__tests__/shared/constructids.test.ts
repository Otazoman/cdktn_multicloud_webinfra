/**
 * NAM-05: construct IDs are built from names, not from list positions, so
 * that adding, removing or reordering a config entry does not change the
 * Terraform addresses of the other entries.
 *
 * The config lists below are reversed in memory; every resource must keep
 * its address.
 */
import { cloudwatchLogGroupsConfig } from "../../src/config/backend/aws/cloudwatchlogs";
import { AwsStaticSiteSettings, awsStaticSiteConfigs } from "../../src/config/frontend/aws/staticsites";
import { GoogleStaticSiteSettings, googleStaticSiteConfigs } from "../../src/config/frontend/google/staticsites";
import { googleFrontendLbConfigs } from "../../src/config/frontend/google/loadbalancers";
import { AzureStaticSiteSettings, azureStaticSiteConfigs } from "../../src/config/frontend/azure/staticsites";
import { azureFrontendAppGwConfigs } from "../../src/config/frontend/azure/appgateways";
import { frontendSiteConfigs } from "../../src/config/frontend/sites";
import { clouds } from "../../src/config/commonsettings";
import { securityGroups as awsSecurityGroups } from "../../src/config/backend/aws/vpc/securitygroups";
import { subnets as awsSubnets } from "../../src/config/backend/aws/vpc/subnets";
import { subnets as azureSubnets } from "../../src/config/backend/azure/vnet/subnets";
import { azureVmsConfigparams } from "../../src/config/backend/azure/vms";
import { gceInstancesParams } from "../../src/config/backend/google/gce";
import { googlePsaConfig } from "../../src/config/backend/google/psa";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";

// The committed public name (src/config/frontend/sites.ts) refers to the committed
// examples: each test declares its own static sites, so the name is cleared too
let savedPublicNames: typeof frontendSiteConfigs;
beforeEach(() => {
  savedPublicNames = [...frontendSiteConfigs];
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length);
});
afterEach(() => {
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, ...savedPublicNames);
});

const addresses = (synth: any): string[] =>
  Object.entries<any>(synth.resource ?? {})
    .flatMap(([type, instances]) =>
      Object.keys(instances).map((name) => `${type}.${name}`),
    )
    .sort();

const synthAllOn = () =>
  synthCase({
    name: "construct-ids",
    overrides: {
      ...FEATURE_SETS.allOn,
      vpnMode: "haBgp",
      awsToGoogle: true,
      awsToAzure: true,
      googleToAzure: true,
    },
  });

const lists: unknown[][] = [
  cloudwatchLogGroupsConfig,
  awsSubnets,
  awsSecurityGroups,
  azureSubnets,
  azureVmsConfigparams,
  gceInstancesParams.instanceConfigs,
  googlePsaConfig.serviceRanges.filestore,
];

test("reordering config lists keeps every Terraform address", () => {
  const before = addresses(synthAllOn());
  lists.forEach((list) => list.reverse());
  try {
    expect(addresses(synthAllOn())).toEqual(before);
  } finally {
    lists.forEach((list) => list.reverse());
  }
}, 120000);

test("renaming with key set to the old name keeps the Terraform address", () => {
  const before = addresses(synthAllOn());
  const instance = gceInstancesParams.instanceConfigs[0] as {
    name: string;
    key?: string;
  };
  const logGroup = cloudwatchLogGroupsConfig[0] as { name: string; key?: string };
  const original = { instance: { ...instance }, logGroup: { ...logGroup } };
  instance.key = instance.name;
  instance.name = `${instance.name}-renamed`;
  logGroup.key = logGroup.name;
  logGroup.name = `${logGroup.name}-renamed`;
  try {
    expect(addresses(synthAllOn())).toEqual(before);
  } finally {
    delete instance.key;
    Object.assign(instance, original.instance);
    delete logGroup.key;
    Object.assign(logGroup, original.logGroup);
  }
}, 120000);

test("reordering the AWS static site list keeps every frontend Terraform address", () => {
  const site = (name: string): AwsStaticSiteSettings => ({
    build: true,
    name,
    certificateConfig: { enabled: true, mode: "AWS_MANAGED" },
    forceDestroy: false,
  });
  const saved = [...awsStaticSiteConfigs];
  awsStaticSiteConfigs.splice(0, awsStaticSiteConfigs.length, site("site-a"), site("site-b"));
  const synthFrontend = () =>
    synthCase(
      {
        name: "construct-ids-frontend",
        overrides: {
          clouds: {
            ...clouds,
            aws: { ...clouds.aws, enabled: true, features: { ...clouds.aws.features, dns: true } },
          },
        },
      },
      "frontend",
    );
  try {
    const before = addresses(synthFrontend());
    expect(before.some((a) => a.startsWith("aws_cloudfront_distribution."))).toBe(true);
    awsStaticSiteConfigs.reverse();
    expect(addresses(synthFrontend())).toEqual(before);
  } finally {
    awsStaticSiteConfigs.splice(0, awsStaticSiteConfigs.length, ...saved);
  }
}, 120000);

test("reordering the Google static site and LB lists keeps every frontend Terraform address", () => {
  const site = (name: string, over: Partial<GoogleStaticSiteSettings> = {}): GoogleStaticSiteSettings => ({
    build: true,
    name,
    location: "ASIA-NORTHEAST1",
    entry: { type: "shared", lbName: "frontend-shared" },
    forceDestroy: false,
    ...over,
  });
  const savedSites = [...googleStaticSiteConfigs];
  const savedLbs = [...googleFrontendLbConfigs];
  googleStaticSiteConfigs.splice(
    0,
    googleStaticSiteConfigs.length,
    site("site-a", { hostName: "site-a.googletest.tohonokai.com" }),
    site("site-b", { hostName: "site-b.googletest.tohonokai.com" }),
    site("site-c", {
      entry: { type: "dedicated", certificateConfig: { enabled: true, mode: "CERTIFICATE_MANAGER" } },
    }),
  );
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, {
    build: true,
    name: "frontend-shared",
    certificateConfig: { enabled: true, mode: "CERTIFICATE_MANAGER" },
  });
  const synthFrontend = () =>
    synthCase(
      {
        name: "construct-ids-frontend-google",
        overrides: {
          clouds: {
            ...clouds,
            google: { ...clouds.google, enabled: true, features: { ...clouds.google.features, dns: true } },
          },
        },
      },
      "frontend",
    );
  try {
    const before = addresses(synthFrontend());
    expect(before.some((a) => a.startsWith("google_storage_bucket."))).toBe(true);
    googleStaticSiteConfigs.reverse();
    googleFrontendLbConfigs.reverse();
    expect(addresses(synthFrontend())).toEqual(before);
  } finally {
    googleStaticSiteConfigs.splice(0, googleStaticSiteConfigs.length, ...savedSites);
    googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, ...savedLbs);
  }
}, 120000);

test("reordering the Azure static site and gateway lists keeps every frontend Terraform address", () => {
  const site = (name: string, over: Partial<AzureStaticSiteSettings> = {}): AzureStaticSiteSettings => ({
    build: true,
    name,
    entry: { type: "shared", lbName: "frontend-appgw" },
    ...over,
  });
  const savedSites = [...azureStaticSiteConfigs];
  const savedGateways = [...azureFrontendAppGwConfigs];
  azureStaticSiteConfigs.splice(
    0,
    azureStaticSiteConfigs.length,
    site("site-a", { hostName: "site-a.azuretest.tohonokai.com" }),
    site("site-b", { hostName: "site-b.azuretest.tohonokai.com" }),
  );
  azureFrontendAppGwConfigs.splice(0, azureFrontendAppGwConfigs.length, {
    build: true,
    name: "frontend-appgw",
    sku: "Standard_v2",
    certificateConfig: { enabled: false, mode: "LETS_ENCRYPT" },
  });
  const synthFrontend = () =>
    synthCase(
      {
        name: "construct-ids-frontend-azure",
        overrides: {
          clouds: {
            ...clouds,
            azure: { ...clouds.azure, enabled: true, features: { ...clouds.azure.features, dns: true } },
          },
        },
      },
      "frontend",
    );
  try {
    const before = addresses(synthFrontend());
    expect(before.some((a) => a.startsWith("azurerm_storage_account."))).toBe(true);
    azureStaticSiteConfigs.reverse();
    azureFrontendAppGwConfigs.reverse();
    expect(addresses(synthFrontend())).toEqual(before);
  } finally {
    azureStaticSiteConfigs.splice(0, azureStaticSiteConfigs.length, ...savedSites);
    azureFrontendAppGwConfigs.splice(0, azureFrontendAppGwConfigs.length, ...savedGateways);
  }
}, 120000);
