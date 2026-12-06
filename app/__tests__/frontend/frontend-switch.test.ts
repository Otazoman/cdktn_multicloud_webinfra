/**
 * Frontend switch (src/config/commonsettings.ts, clouds.<cloud>.features.frontend):
 * a built frontend site (build: true) is created only when its cloud is
 * enabled and the frontend feature is on. Otherwise it is skipped with a
 * warning, not an error. The settings are changed in memory for each test.
 */
import { clouds } from "../../src/config/commonsettings";
import { AwsStaticSiteSettings, awsStaticSiteConfigs } from "../../src/config/frontend/aws/staticsites";
import { FrontendSiteSettings, frontendSiteConfigs } from "../../src/config/frontend/sites";
import { enabledBuiltSites } from "../../src/stacks/frontend/enabledSites";
import { frontendPublicNameSpecs } from "../../src/stacks/frontend/publicName";
import { synthCase } from "../../scripts/dev/synthMatrix";

const savedSites = [...awsStaticSiteConfigs];
const savedFrontends = [...frontendSiteConfigs];
const savedAws = clouds.aws;

// The committed examples are built (src/config/frontend/**): each test declares its own sites
beforeEach(() => {
  awsStaticSiteConfigs.splice(0, awsStaticSiteConfigs.length);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length);
});

afterEach(() => {
  awsStaticSiteConfigs.splice(0, awsStaticSiteConfigs.length, ...savedSites);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, ...savedFrontends);
  clouds.aws = savedAws;
});

const awsWith = (enabled: boolean, frontend: boolean) => ({
  ...clouds.aws,
  enabled,
  features: { ...clouds.aws.features, frontend },
});

// No certificate: the site needs no public zone
const site = (over: Partial<AwsStaticSiteSettings> = {}): AwsStaticSiteSettings => ({
  build: true,
  name: "feweb",
  certificateConfig: { enabled: false, mode: "AWS_MANAGED" },
  forceDestroy: false,
  ...over,
});

const resourcesOf = (synth: any, type: string): string[] =>
  Object.keys(synth.resource?.[type] ?? {});

const CONFIG_FILE = "src/config/frontend/aws/staticsites.ts";

describe("enabledBuiltSites", () => {
  test("cloud on, frontend off, build true: a warning and no site", () => {
    clouds.aws = awsWith(true, false);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(enabledBuiltSites("aws", CONFIG_FILE, [site()])).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("its features.frontend is off"));
    } finally {
      warn.mockRestore();
    }
  });

  test("cloud off, frontend on, build true: a warning and no site", () => {
    clouds.aws = awsWith(false, true);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(enabledBuiltSites("aws", CONFIG_FILE, [site()])).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('aws frontend site "feweb"'));
    } finally {
      warn.mockRestore();
    }
  });

  test("cloud and frontend on: the built sites, no warning", () => {
    clouds.aws = awsWith(true, true);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const built = site();
      expect(enabledBuiltSites("aws", CONFIG_FILE, [built, site({ name: "other", build: false })])).toEqual([built]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

test("frontend off with build true: the frontend stack creates no AWS static site", () => {
  awsStaticSiteConfigs.push(site());
  const synth = synthCase(
    { name: "frontend-switch-off", overrides: { clouds: { ...clouds, aws: awsWith(true, false) } } },
    "frontend",
  );
  expect(resourcesOf(synth, "aws_cloudfront_distribution")).toHaveLength(0);
  expect(resourcesOf(synth, "aws_s3_bucket")).toHaveLength(0);
});

test("frontend on with build true: the frontend stack creates the AWS static site", () => {
  awsStaticSiteConfigs.push(site());
  const synth = synthCase(
    { name: "frontend-switch-on", overrides: { clouds: { ...clouds, aws: awsWith(true, true) } } },
    "frontend",
  );
  expect(resourcesOf(synth, "aws_cloudfront_distribution")).toHaveLength(1);
});

test("publicName: a cloud whose frontend is off serves no part; with no cloud left, the name is skipped with a warning", () => {
  awsStaticSiteConfigs.push(site());
  const publicSite: FrontendSiteSettings = {
    build: true,
    name: "feweb",
    publicName: "feweb.example.com",
    zone: { createZone: true, delegateFromParent: false },
    clouds: { aws: { staticSite: "feweb" } },
  };
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, publicSite);
  clouds.aws = awsWith(true, false);
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(frontendPublicNameSpecs()).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('no enabled cloud serves publicName "feweb.example.com"'),
    );
  } finally {
    warn.mockRestore();
  }
});

test("publicName with no serving cloud: no public zone, no weighted record, the synthesis does not stop", () => {
  awsStaticSiteConfigs.push(site());
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, {
    build: true,
    name: "feweb",
    publicName: "feweb.example.com",
    zone: { createZone: true, delegateFromParent: false },
    clouds: { aws: { staticSite: "feweb" } },
  });
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const synth = synthCase(
      { name: "frontend-switch-no-serving", overrides: { clouds: { ...clouds, aws: awsWith(true, false) } } },
      "frontend",
    );
    const zones = Object.values<any>(synth.resource?.aws_route53_zone ?? {});
    expect(zones.filter((z) => z.name === "feweb.example.com")).toHaveLength(0);
    expect(resourcesOf(synth, "aws_route53_record")).toHaveLength(0);
  } finally {
    warn.mockRestore();
  }
});
