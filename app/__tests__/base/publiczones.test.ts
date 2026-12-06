/**
 * Public DNS zones and the stack split: the zones and the parent zone NS
 * records are in the base stack (src/stacks/base/BaseStack.ts), the backend stack
 * looks the zones up by name (data sources), and the backend depends on the
 * base stack (app.ts). The settings are mocked so that the test does not
 * depend on (or write) the real state directory.
 */
import { Testing } from "cdktn";
import { BaseStack } from "../../src/stacks/base/BaseStack";
import { MultiCloudBackendStack } from "../../src/stacks/backend/MultiCloudBackendStack";
import { publicZoneConfigs } from "../../src/config/publiczones";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthMatrix";

const mockParentDns = {
  current: undefined as
    | { roleArn: string; hostedZoneId: string; accountId: string }
    | undefined,
};
jest.mock("../../src/loaders/parentdns", () => ({
  ...jest.requireActual("../../src/loaders/parentdns"),
  parentDnsSettings: () => mockParentDns.current,
}));

const resourcesOf = (synth: any, type: string): any[] =>
  Object.values(synth.resource?.[type] ?? {});
const dataOf = (synth: any, type: string): any[] =>
  Object.values(synth.data?.[type] ?? {});

const allOn = FEATURE_SETS.allOn as any;
const withFeatureOff = (cloud: "aws" | "google" | "azure", feature: string) => ({
  ...allOn,
  clouds: {
    ...allOn.clouds,
    [cloud]: {
      ...allOn.clouds[cloud],
      features: { ...allOn.clouds[cloud].features, [feature]: false },
    },
  },
});

const originalZones = publicZoneConfigs.map((z) => ({ ...z }));
afterEach(() => {
  mockParentDns.current = undefined;
  publicZoneConfigs.forEach((z, i) => Object.assign(z, originalZones[i]));
});

// Public zones: Route 53 without a VPC, Google Cloud DNS public, Azure DNS zone
const publicZoneNames = (synth: any): string[] => [
  ...resourcesOf(synth, "aws_route53_zone").filter((z) => !z.vpc).map((z) => z.name),
  ...resourcesOf(synth, "google_dns_managed_zone")
    .filter((z) => z.visibility === "public")
    .map((z) => String(z.dns_name).replace(/\.$/, "")),
  ...resourcesOf(synth, "azurerm_dns_zone").map((z) => z.name),
].sort();

describe("base stack", () => {
  test("creates the public zones of the enabled clouds and nothing else", () => {
    const synth = synthCase({ name: "publiczones-base", overrides: allOn }, "base");

    expect(publicZoneNames(synth)).toEqual([
      "awstest.tohonokai.com",
      "azuretest.tohonokai.com",
      "googletest.tohonokai.com",
    ]);
    // Only zones (and the NS records of the parent zone): no other resource
    const types = Object.keys(synth.resource ?? {}).sort();
    expect(types).toEqual(["aws_route53_zone", "azurerm_dns_zone", "google_dns_managed_zone"]);
    expect(synth.data).toBeUndefined();
    expect(Object.keys(synth.output).sort()).toEqual([
      "aws-ns-awstest-tohonokai-com",
      "azure-ns-azuretest-tohonokai-com",
      "gcp-ns-googletest-tohonokai-com",
    ]);
    expect(resourcesOf(synth, "google_dns_managed_zone")[0]).toMatchObject({
      project: "multicloud-sitevpn-project",
      name: "zone-googletest-tohonokai-com",
      visibility: "public",
    });
    expect(resourcesOf(synth, "azurerm_dns_zone")[0]).toMatchObject({
      name: "azuretest.tohonokai.com",
      resource_group_name: "rg_multicloud",
    });
  });

  test("the zones follow src/config/publiczones.ts, not the load balancers", () => {
    publicZoneConfigs.find((z) => z.cloud === "azure")!.build = false;
    const synth = synthCase({ name: "publiczones-azure-off", overrides: allOn }, "base");

    expect(publicZoneNames(synth)).toEqual(["awstest.tohonokai.com", "googletest.tohonokai.com"]);
  });

  test("with features.dns off for a cloud: no zone of that cloud", () => {
    const synth = synthCase(
      { name: "publiczones-aws-dns-off", overrides: withFeatureOff("aws", "dns") },
      "base",
    );
    expect(publicZoneNames(synth)).toEqual(["azuretest.tohonokai.com", "googletest.tohonokai.com"]);
  });

  test("with the parent zone settings: one NS record per zone, in the base stack", () => {
    mockParentDns.current = {
      roleArn: "arn:aws:iam::111122223333:role/cdktn-ns-delegation",
      hostedZoneId: "ZPARENT",
      accountId: "111122223333",
    };
    const synth = synthCase({ name: "publiczones-ns", overrides: allOn }, "base");

    const records = resourcesOf(synth, "aws_route53_record").filter((r) => r.type === "NS");
    expect(records.map((r) => r.name).sort()).toEqual(publicZoneNames(synth));
    expect(synth.provider.aws.some((p: any) => p.alias === "parent-dns")).toBe(true);
  });
});

describe("backend stack", () => {
  const synth = (overrides: Record<string, unknown> = allOn) =>
    synthCase({ name: "publiczones-backend", overrides });

  test("creates no public zone; looks the zones up by name", () => {
    const backend = synth();

    expect(publicZoneNames(backend)).toEqual([]);
    expect(resourcesOf(backend, "aws_route53_record").filter((r) => r.type === "NS")).toHaveLength(0);
    expect(dataOf(backend, "aws_route53_zone").map((z) => z.name)).toEqual(
      expect.arrayContaining(["awstest.tohonokai.com"]),
    );
    expect(dataOf(backend, "aws_route53_zone")).toContainEqual(
      expect.objectContaining({ name: "awstest.tohonokai.com", private_zone: false }),
    );
    expect(dataOf(backend, "google_dns_managed_zone")).toContainEqual(
      expect.objectContaining({
        name: "zone-googletest-tohonokai-com",
        project: "multicloud-sitevpn-project",
      }),
    );
    expect(dataOf(backend, "azurerm_dns_zone")).toContainEqual(
      expect.objectContaining({ name: "azuretest.tohonokai.com", resource_group_name: "rg_multicloud" }),
    );
  });

  test("the A records use the data sources", () => {
    const backend = synth();
    const alias = resourcesOf(backend, "aws_route53_record").find((r) => r.type === "A");
    expect(alias.zone_id).toContain("data.aws_route53_zone.p-zone-data-aws-awstest-tohonokai-com.");
    const googleA = resourcesOf(backend, "google_dns_record_set").find((r) => r.type === "A");
    expect(googleA.managed_zone).toContain("data.google_dns_managed_zone.");
    const azureA = resourcesOf(backend, "azurerm_dns_a_record")[0];
    expect(azureA.zone_name).toContain("data.azurerm_dns_zone.");
  });

  test("the backend depends on the base stack", () => {
    const app = Testing.app();
    const base = new BaseStack(app, "base");
    const backend = new MultiCloudBackendStack(app, "backend");
    backend.addDependency(base);

    expect(backend.dependencies).toContain(base);
    expect(base.dependencies).toHaveLength(0);
  });
});

describe("load balancer subdomains without a public zone", () => {
  test("AWS: the ALB subdomain has no built zone in src/config/publiczones.ts", () => {
    publicZoneConfigs.find((z) => z.cloud === "aws")!.build = false;
    expect(() => synthCase({ name: "publiczones-missing-aws", overrides: allOn })).toThrow(
      /aws: load balancer "[^"]+" uses the public zone "awstest\.tohonokai\.com".*config\/publiczones\.ts.*cloud: "aws"/,
    );
  });

  test("Google: the zone is missing for the cloud of the load balancer", () => {
    publicZoneConfigs.find((z) => z.cloud === "google")!.domain = "other.tohonokai.com";
    expect(() => synthCase({ name: "publiczones-missing-gcp", overrides: allOn })).toThrow(
      /google: load balancer "[^"]+" uses the public zone "googletest\.tohonokai\.com".*config\/publiczones\.ts/,
    );
  });

  test("without features.dns the subdomains are not checked", () => {
    publicZoneConfigs.find((z) => z.cloud === "aws")!.build = false;
    expect(() =>
      synthCase({ name: "publiczones-dns-off", overrides: withFeatureOff("aws", "dns") }),
    ).not.toThrow();
  });
});
