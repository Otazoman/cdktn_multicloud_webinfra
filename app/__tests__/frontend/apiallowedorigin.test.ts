/**
 * ALLOWED_ORIGIN against the built frontend sites (src/stacks/frontend/apiroute.ts):
 * the API accepts the Origin of a site's public name only, so the origin must be
 * https://<publicName> for each built site with the API route and a public name.
 */
import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { FrontendSiteSettings } from "../../src/config/frontend/sites";
import { apiOriginSiteProblems, validateApiAllowedOrigin } from "../../src/stacks/frontend/apiroute";
import * as commonSettings from "../../src/config/commonsettings";
import { FEATURE_SETS } from "../../scripts/dev/synthmatrix";

const site = (overrides: Partial<FrontendSiteSettings>): FrontendSiteSettings =>
  ({
    build: true,
    name: "feweb",
    publicName: "feweb.example.com",
    api: { enabled: true },
    clouds: {},
    ...overrides,
  }) as FrontendSiteSettings;

describe("apiOriginSiteProblems", () => {
  test("the origin of the public name matches", () => {
    expect(apiOriginSiteProblems([site({})], "https://feweb.example.com")).toEqual([]);
  });

  test("a different origin is reported, naming the site and both values", () => {
    const problems = apiOriginSiteProblems([site({})], "https://other.example.com");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('"feweb"');
    expect(problems[0]).toContain("https://other.example.com");
    expect(problems[0]).toContain("https://feweb.example.com");
  });

  test("only built sites with the API route and a public name are checked", () => {
    const sites = [
      site({ build: false }),
      site({ api: { enabled: false } }),
      site({ publicName: undefined }),
    ];
    expect(apiOriginSiteProblems(sites, "https://other.example.com")).toEqual([]);
  });

  test("a trailing slash or a path does not match the public name", () => {
    expect(apiOriginSiteProblems([site({})], "https://feweb.example.com/")).toHaveLength(1);
  });
});

describe("validateApiAllowedOrigin", () => {
  const saved = { ...apiContainerConfig.session };
  const savedSettings = { ...commonSettings };
  beforeEach(() => {
    // A cloud with a database (the dev defaults have none): the check runs
    Object.assign(commonSettings, FEATURE_SETS.allOn);
  });
  afterEach(() => {
    Object.assign(apiContainerConfig.session, saved);
    Object.assign(commonSettings, savedSettings);
  });

  test("the dev example site matches the dev default ALLOWED_ORIGIN", () => {
    expect(() => validateApiAllowedOrigin()).not.toThrow();
  });

  test("a mismatch stops the frontend synthesis", () => {
    Object.assign(apiContainerConfig.session, { allowedOrigin: "https://other.example.com" });
    expect(() => validateApiAllowedOrigin()).toThrow(/does not match the public name/);
  });

  test("an unset ALLOWED_ORIGIN is left to the backend stack (warning or error there)", () => {
    Object.assign(apiContainerConfig.session, { allowedOrigin: undefined });
    expect(() => validateApiAllowedOrigin()).not.toThrow();
  });
});
