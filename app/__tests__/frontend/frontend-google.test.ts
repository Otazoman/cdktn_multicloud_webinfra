/**
 * Google static sites (FEAT-05 PR3): src/config/frontend/google/*.ts, built by
 * src/stacks/frontend/google/staticsites.ts into the frontend stack. The config arrays
 * are changed in memory for each test and restored afterwards.
 */
import * as fs from "fs";
// IMPORT mode reads the certificate files at synthesis: the reads are
// delegated to the real fs unless a test changes the return value
jest.mock("fs", () => {
  const actual = jest.requireActual("fs");
  return { ...actual, readFileSync: jest.fn((...args: any[]) => (actual.readFileSync as any)(...args)) };
});
import { PUBLIC_DOMAIN, PROJECT_NAME } from "../../src/config/shared/google/common";
import { clouds } from "../../src/config/commonsettings";
import {
  GoogleFrontendLbSettings,
  googleFrontendLbConfigs,
} from "../../src/config/frontend/google/loadbalancers";
import {
  GoogleStaticSiteSettings,
  googleStaticSiteConfigs,
} from "../../src/config/frontend/google/staticsites";
import { FrontendSiteSettings, frontendSiteConfigs } from "../../src/config/frontend/sites";
import { synthCase } from "../../scripts/dev/synthMatrix";
import { Testing } from "cdktn";

const savedSites = [...googleStaticSiteConfigs];
const savedLbs = [...googleFrontendLbConfigs];
const savedFrontends = [...frontendSiteConfigs];

// The committed examples are built (src/config/frontend/**): each test declares its own sites
beforeEach(() => {
  googleStaticSiteConfigs.splice(0, googleStaticSiteConfigs.length);
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length);
});

afterEach(() => {
  googleStaticSiteConfigs.splice(0, googleStaticSiteConfigs.length, ...savedSites);
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, ...savedLbs);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, ...savedFrontends);
});

// Google switched on for the synthesis (the committed config has it off), with
// the Google public zones (features.dns: the base stack creates them)
const googleOn = {
  clouds: {
    ...clouds,
    google: { ...clouds.google, enabled: true, features: { ...clouds.google.features, dns: true } },
  },
};
const googleOnWithoutDns = {
  clouds: {
    ...clouds,
    google: { ...clouds.google, enabled: true, features: { ...clouds.google.features, dns: false } },
  },
};
const googleOff = {
  clouds: { ...clouds, google: { ...clouds.google, enabled: false } },
};

const site = (over: Partial<GoogleStaticSiteSettings> = {}): GoogleStaticSiteSettings => ({
  build: true,
  name: "feweb",
  location: "ASIA-NORTHEAST1",
  entry: { type: "dedicated", certificateConfig: { enabled: true, mode: "CERTIFICATE_MANAGER" } },
  forceDestroy: false,
  ...over,
});

const sharedSite = (name: string, lbName: string, over: Partial<GoogleStaticSiteSettings> = {}) =>
  site({ name, entry: { type: "shared", lbName }, ...over });

const lb = (over: Partial<GoogleFrontendLbSettings> = {}): GoogleFrontendLbSettings => ({
  build: true,
  name: "frontend-shared",
  certificateConfig: { enabled: true, mode: "CERTIFICATE_MANAGER" },
  ...over,
});

const frontendFor = (google: string): FrontendSiteSettings => ({
  build: true,
  name: "feweb",
  clouds: { google: { staticSite: google } },
});

const synthFrontend = (overrides: Record<string, unknown> = googleOn) =>
  synthCase({ name: "frontend-google", overrides }, "frontend");

const resourcesOf = (synth: any, type: string): [string, any][] =>
  Object.entries(synth.resource?.[type] ?? {});
const one = (synth: any, type: string): any => {
  const found = resourcesOf(synth, type);
  expect(found).toHaveLength(1);
  return found[0][1];
};
const urlMapsOf = (synth: any): any[] => resourcesOf(synth, "google_compute_url_map").map(([, m]) => m);
const hostName = `feweb.${PUBLIC_DOMAIN}`;
const GOOGLE_TYPES = [
  "google_storage_bucket",
  "google_storage_bucket_iam_member",
  "google_compute_backend_bucket",
  "google_compute_global_address",
  "google_compute_url_map",
  "google_compute_target_https_proxy",
  "google_compute_target_http_proxy",
  "google_compute_global_forwarding_rule",
  "google_certificate_manager_certificate",
  "google_certificate_manager_certificate_map",
  "google_certificate_manager_certificate_map_entry",
  "google_certificate_manager_dns_authorization",
  "google_dns_record_set",
];

test("no Google sites declared: the frontend stack has no Google static site resources", () => {
  const synth = synthFrontend();
  for (const type of GOOGLE_TYPES) {
    expect(resourcesOf(synth, type)).toHaveLength(0);
  }
});

test("Google off: nothing is created even when built", () => {
  googleStaticSiteConfigs.push(site());
  const synth = synthFrontend(googleOff);
  for (const type of GOOGLE_TYPES) {
    expect(resourcesOf(synth, type)).toHaveLength(0);
  }
});

test("dedicated site with CERTIFICATE_MANAGER: global DNS authorization, certificate, map and entry", () => {
  googleStaticSiteConfigs.push(site());
  const synth = synthFrontend();

  const [authorization] = resourcesOf(synth, "google_certificate_manager_dns_authorization");
  expect(authorization[1]).toMatchObject({
    domain: hostName,
    location: "global",
    type: "PER_PROJECT_RECORD",
  });

  const cert = one(synth, "google_certificate_manager_certificate");
  expect(cert).toMatchObject({ location: "global", scope: "DEFAULT", managed: { domains: [hostName] } });
  expect(cert.managed.dns_authorizations).toHaveLength(1);
  expect(cert.depends_on).toHaveLength(1);

  // The CNAME of the authorization goes into the Google public zone (looked up by name)
  const [, record] = resourcesOf(synth, "google_dns_record_set").find(([, r]) => r.type !== "A")!;
  expect(record.managed_zone).toMatch(/^\$\{data\.google_dns_managed_zone\./);
  expect(record.rrdatas).toHaveLength(1);
  const zones = Object.values<any>(synth.data?.google_dns_managed_zone ?? {});
  expect(zones.map((z) => z.name)).toContain(`zone-${PUBLIC_DOMAIN.replace(/\./g, "-")}`);

  // The certificate map has one entry for the host name, with the certificate
  const map = one(synth, "google_certificate_manager_certificate_map");
  expect(map.name).toBe("multicloud-google-frontend-cert-map-feweb");
  const entry = one(synth, "google_certificate_manager_certificate_map_entry");
  expect(entry).toMatchObject({ hostname: hostName, certificates: [expect.stringMatching(/^\$\{google_certificate_manager_certificate\./)] });
  expect(entry.map).toMatch(/^\$\{google_certificate_manager_certificate_map\./);

  // The HTTPS proxy uses the certificate map (resource path form), not SSL certificates
  const proxy = one(synth, "google_compute_target_https_proxy");
  expect(proxy.certificate_map).toMatch(
    /^\/\/certificatemanager\.googleapis\.com\/\$\{google_certificate_manager_certificate_map\./,
  );
  expect(proxy.ssl_certificates).toBeUndefined();
});

test("dedicated site with certificate: HTTPS on 443 and a redirect from 80", () => {
  googleStaticSiteConfigs.push(site());
  const synth = synthFrontend();

  const forwarding = resourcesOf(synth, "google_compute_global_forwarding_rule").map(([, r]) => r);
  const https = forwarding.find((r) => r.port_range === "443");
  const http = forwarding.find((r) => r.port_range === "80");
  expect(https).toMatchObject({ load_balancing_scheme: "EXTERNAL_MANAGED" });
  expect(http).toMatchObject({ load_balancing_scheme: "EXTERNAL_MANAGED" });
  expect(https.target).toMatch(/^\$\{google_compute_target_https_proxy\./);
  expect(http.target).toMatch(/^\$\{google_compute_target_http_proxy\./);

  // The 80 proxy uses the redirect URL map (https redirect), not the site's URL map
  const redirectMap = urlMapsOf(synth).find((m) => m.name.endsWith("-urlmap-feweb-redirect"));
  expect(redirectMap.default_url_redirect).toMatchObject({ https_redirect: true, strip_query: false });
  const httpProxy = one(synth, "google_compute_target_http_proxy");
  expect(httpProxy.url_map).toMatch(/^\$\{google_compute_url_map\./);
});

test("the static IP is global and both forwarding rules use it", () => {
  googleStaticSiteConfigs.push(site());
  const synth = synthFrontend();
  const ip = one(synth, "google_compute_global_address");
  expect(ip.name).toBe("multicloud-google-frontend-lb-ip-feweb");
  for (const [, rule] of resourcesOf(synth, "google_compute_global_forwarding_rule")) {
    expect(rule.ip_address).toMatch(/^\$\{google_compute_global_address\./);
  }
});

test("the A record of the host name points to the LB static IP, in the Google public zone", () => {
  googleStaticSiteConfigs.push(site());
  const synth = synthFrontend();
  const records = resourcesOf(synth, "google_dns_record_set").map(([, r]) => r);
  const a = records.find((r) => r.type === "A");
  expect(a).toMatchObject({ name: `${hostName}.`, ttl: 300 });
  expect(a.rrdatas).toEqual([expect.stringMatching(/^\$\{google_compute_global_address\..*\.address\}$/)]);
});

test("the bucket is private: public access prevention enforced, uniform access, website config", () => {
  googleStaticSiteConfigs.push(site());
  const synth = synthFrontend();
  const bucket = one(synth, "google_storage_bucket");
  expect(bucket).toMatchObject({
    location: "ASIA-NORTHEAST1",
    uniform_bucket_level_access: true,
    public_access_prevention: "enforced",
    force_destroy: false,
  });
  expect(bucket.website).toEqual({ main_page_suffix: "index.html" });
  expect(resourcesOf(synth, "google_storage_bucket_iam_member").map(([, m]) => m.member)).toEqual([
    expect.stringMatching(/^serviceAccount:service-\$\{data\.google_project\..*\.number\}@https-lb\.iam\.gserviceaccount\.com$/),
  ]);
});

test("the bucket is read by the load balancer's service agent only, after the backend bucket exists", () => {
  googleStaticSiteConfigs.push(site());
  const synth = synthFrontend();
  const [, binding] = resourcesOf(synth, "google_storage_bucket_iam_member")[0];
  expect(binding).toMatchObject({ role: "roles/storage.objectViewer" });
  expect(binding.depends_on).toEqual([expect.stringMatching(/^google_compute_backend_bucket\./)]);
  expect(binding.bucket).toMatch(/^\$\{google_storage_bucket\./);
  // No public grant anywhere
  expect(JSON.stringify(synth.resource ?? {})).not.toContain("allUsers");
});

test("default bucket name: <project>-frontend-<key>, without \"google\"; names.bucket overrides it", () => {
  googleStaticSiteConfigs.push(site());
  expect(one(synthFrontend(), "google_storage_bucket").name).toBe(`${PROJECT_NAME}-frontend-feweb`);

  googleStaticSiteConfigs.splice(0, googleStaticSiteConfigs.length, site({ names: { bucket: "feweb-static-example" } }));
  expect(one(synthFrontend(), "google_storage_bucket").name).toBe("feweb-static-example");
});

test("a bucket name that contains \"google\" stops the synthesis", () => {
  googleStaticSiteConfigs.push(site({ names: { bucket: "my-google-bucket" } }));
  expect(() => synthFrontend()).toThrow(/bucket name "my-google-bucket" is not valid/);
});

test.each([true, false])("forceDestroy follows the config (%s)", (forceDestroy) => {
  googleStaticSiteConfigs.push(site({ forceDestroy }));
  expect(one(synthFrontend(), "google_storage_bucket").force_destroy).toBe(forceDestroy);
});

test("enableCdn follows the config (default off)", () => {
  googleStaticSiteConfigs.push(site());
  expect(one(synthFrontend(), "google_compute_backend_bucket").enable_cdn).toBe(false);
  googleStaticSiteConfigs.splice(0, googleStaticSiteConfigs.length, site({ enableCdn: true }));
  expect(one(synthFrontend(), "google_compute_backend_bucket").enable_cdn).toBe(true);
});

test("spaFallback sets the bucket's not-found page to index.html", () => {
  googleStaticSiteConfigs.push(site({ spaFallback: true }));
  expect(one(synthFrontend(), "google_storage_bucket").website).toEqual({
    main_page_suffix: "index.html",
    not_found_page: "index.html",
  });
});

test("shared LB with two sites: one URL map with two host rules, one certificate map with two entries, one IP", () => {
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, lb());
  googleStaticSiteConfigs.push(
    sharedSite("site-a", "frontend-shared", { hostName: `a.${PUBLIC_DOMAIN}` }),
    sharedSite("site-b", "frontend-shared", { hostName: `b.${PUBLIC_DOMAIN}` }),
  );
  const synth = synthFrontend();

  expect(resourcesOf(synth, "google_compute_global_address")).toHaveLength(1);
  expect(resourcesOf(synth, "google_compute_url_map")).toHaveLength(2); // site URL map + redirect
  const urlMap = urlMapsOf(synth).find((m) => m.name.endsWith("-urlmap-frontend-shared"));
  expect(urlMap.host_rule.map((r: any) => r.hosts)).toEqual([[`a.${PUBLIC_DOMAIN}`], [`b.${PUBLIC_DOMAIN}`]]);
  expect(urlMap.path_matcher).toHaveLength(2);

  const entries = resourcesOf(synth, "google_certificate_manager_certificate_map_entry").map(([, e]) => e.hostname);
  expect(entries.sort()).toEqual([`a.${PUBLIC_DOMAIN}`, `b.${PUBLIC_DOMAIN}`]);
  expect(resourcesOf(synth, "google_certificate_manager_certificate_map")).toHaveLength(1);
  expect(resourcesOf(synth, "google_certificate_manager_certificate")).toHaveLength(1);
  expect(resourcesOf(synth, "google_compute_backend_bucket")).toHaveLength(2);
  expect(resourcesOf(synth, "google_compute_target_https_proxy")).toHaveLength(1);
});

test("shared LB certificate with CERTIFICATE_MANAGER lists every site host name", () => {
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, lb());
  googleStaticSiteConfigs.push(
    sharedSite("site-a", "frontend-shared", { hostName: `a.${PUBLIC_DOMAIN}` }),
    sharedSite("site-b", "frontend-shared", { hostName: `b.${PUBLIC_DOMAIN}` }),
  );
  const cert = one(synthFrontend(), "google_certificate_manager_certificate");
  expect(cert.managed.domains).toEqual([`a.${PUBLIC_DOMAIN}`, `b.${PUBLIC_DOMAIN}`]);
  expect(cert.managed.dns_authorizations).toHaveLength(2);
});

test("shared LB with IMPORT: one uploaded certificate for every site, self-managed", () => {
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, lb({
    certificateConfig: { enabled: true, mode: "IMPORT", certificatePath: "unused-cert.pem", privateKeyPath: "unused-key.pem" },
  }));
  googleStaticSiteConfigs.push(
    sharedSite("site-a", "frontend-shared", { hostName: `a.${PUBLIC_DOMAIN}` }),
    sharedSite("site-b", "frontend-shared", { hostName: `b.${PUBLIC_DOMAIN}` }),
  );
  const read = fs.readFileSync as unknown as jest.Mock;
  read.mockReturnValue("DUMMY");
  try {
    const synth = synthFrontend();
    const cert = one(synth, "google_certificate_manager_certificate");
    expect(cert.self_managed).toEqual({ pem_certificate: "DUMMY", pem_private_key: "DUMMY" });
    expect(cert.managed).toBeUndefined();
    expect(resourcesOf(synth, "google_certificate_manager_dns_authorization")).toHaveLength(0);
    expect(resourcesOf(synth, "google_certificate_manager_certificate_map_entry")).toHaveLength(2);
  } finally {
    read.mockReset();
    read.mockImplementation((...args: any[]) => (jest.requireActual("fs") as any).readFileSync(...args));
  }
});

test("shared LB with certificate disabled: HTTP only, no certificate map", () => {
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, lb({
    certificateConfig: { enabled: false, mode: "CERTIFICATE_MANAGER" },
  }));
  googleStaticSiteConfigs.push(sharedSite("site-a", "frontend-shared", { hostName: `a.${PUBLIC_DOMAIN}` }));
  const synth = synthFrontend(googleOnWithoutDns);
  expect(resourcesOf(synth, "google_certificate_manager_certificate_map")).toHaveLength(0);
  expect(resourcesOf(synth, "google_compute_target_https_proxy")).toHaveLength(0);
  const [[, rule]] = resourcesOf(synth, "google_compute_global_forwarding_rule");
  expect(rule.port_range).toBe("80");
});

test("dedicated site with certificate disabled: HTTP only, no certificate, A record still points to the IP", () => {
  googleStaticSiteConfigs.push(
    site({ entry: { type: "dedicated", certificateConfig: { enabled: false, mode: "CERTIFICATE_MANAGER" } } }),
  );
  const synth = synthFrontend();
  expect(resourcesOf(synth, "google_certificate_manager_certificate")).toHaveLength(0);
  expect(resourcesOf(synth, "google_certificate_manager_certificate_map")).toHaveLength(0);
  expect(resourcesOf(synth, "google_compute_target_https_proxy")).toHaveLength(0);
  const forwarding = resourcesOf(synth, "google_compute_global_forwarding_rule").map(([, r]) => r);
  expect(forwarding.map((r) => r.port_range)).toEqual(["80"]);
  expect(resourcesOf(synth, "google_dns_record_set").length).toBe(1);
});

test("dedicated site with certificate disabled and features.dns off: no zone lookup, outputs only", () => {
  googleStaticSiteConfigs.push(
    site({ entry: { type: "dedicated", certificateConfig: { enabled: false, mode: "CERTIFICATE_MANAGER" } } }),
  );
  const synth = synthFrontend(googleOnWithoutDns);
  expect(resourcesOf(synth, "google_dns_record_set")).toHaveLength(0);
  expect(resourcesOf(synth, "google_storage_bucket")).toHaveLength(1);
  expect(synth.output).toEqual(
    expect.objectContaining({
      "google-static-feweb-bucket-name": expect.any(Object),
      "google-static-feweb-backend-bucket-name": expect.any(Object),
      "google-static-feweb-lb-ip": expect.any(Object),
    }),
  );
});

test("IMPORT (dedicated): the certificate files are uploaded as a self-managed certificate", () => {
  googleStaticSiteConfigs.push(
    site({
      entry: {
        type: "dedicated",
        certificateConfig: { enabled: true, mode: "IMPORT", certificatePath: "unused-cert.pem", privateKeyPath: "unused-key.pem" },
      },
    }),
  );
  const read = fs.readFileSync as unknown as jest.Mock;
  read.mockReturnValue("DUMMY");
  try {
    const synth = synthFrontend();
    const cert = one(synth, "google_certificate_manager_certificate");
    expect(cert.location).toBe("global");
    expect(cert.self_managed).toEqual({ pem_certificate: "DUMMY", pem_private_key: "DUMMY" });
    expect(resourcesOf(synth, "google_certificate_manager_dns_authorization")).toHaveLength(0);
    expect(resourcesOf(synth, "google_dns_record_set")).toHaveLength(1); // A record only
  } finally {
    read.mockReset();
    read.mockImplementation((...args: any[]) => (jest.requireActual("fs") as any).readFileSync(...args));
  }
});

test("a frontend site that refers to an unknown Google static site stops the synthesis", () => {
  googleStaticSiteConfigs.push(site({ name: "other" }));
  frontendSiteConfigs.push(frontendFor("missing"));
  expect(() => synthFrontend()).toThrow(
    /Frontend site "feweb" \(src\/config\/frontend\/sites\.ts\).*clouds\.google\.staticSite "missing"/,
  );
});

test("a frontend site that refers to a build: false Google static site stops the synthesis", () => {
  googleStaticSiteConfigs.push(site({ build: false }));
  frontendSiteConfigs.push(frontendFor("feweb"));
  expect(() => synthFrontend()).toThrow(/clouds\.google\.staticSite "feweb"/);
});

test("a shared site with an unknown load balancer stops the synthesis", () => {
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, lb());
  googleStaticSiteConfigs.push(sharedSite("site-a", "no-such-lb"));
  expect(() => synthFrontend()).toThrow(/entry\.lbName "no-such-lb" is not a built Google frontend load balancer/);
});

test("a shared site with a load balancer that is build: false stops the synthesis", () => {
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, lb({ build: false }));
  googleStaticSiteConfigs.push(sharedSite("site-a", "frontend-shared"));
  expect(() => synthFrontend()).toThrow(/entry\.lbName "frontend-shared" is not a built/);
});

test("a built load balancer that no site uses: a warning, and nothing is created", () => {
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, lb());
  const warnings: string[] = [];
  const synth = synthCase({ name: "frontend-google", overrides: googleOn, onWarn: (m) => warnings.push(m) }, "frontend");
  expect(warnings).toContainEqual(
    expect.stringMatching(/Google frontend load balancer "frontend-shared" .* is built but no built static site uses it/),
  );
  for (const type of ["google_compute_global_forwarding_rule", "google_compute_url_map", "google_compute_target_https_proxy"]) {
    expect(resourcesOf(synth, type)).toHaveLength(0);
  }
});

test("a host name outside the built Google public zones stops the synthesis", () => {
  googleStaticSiteConfigs.push(site({ hostName: "feweb.example.org" }));
  expect(() => synthFrontend()).toThrow(
    /feweb\.example\.org.*not in a built Google public zone.*config\/frontend\/google\/staticsites\.ts/,
  );
});

test("a certificate with features.dns off stops the synthesis (dedicated)", () => {
  googleStaticSiteConfigs.push(site());
  expect(() => synthFrontend(googleOnWithoutDns)).toThrow(
    /features\.dns.*config\/commonsettings\.ts.*config\/frontend\/google\/staticsites\.ts/s,
  );
});

test("a certificate with features.dns off stops the synthesis (shared LB)", () => {
  googleFrontendLbConfigs.splice(0, googleFrontendLbConfigs.length, lb());
  googleStaticSiteConfigs.push(sharedSite("site-a", "frontend-shared"));
  expect(() => synthFrontend(googleOnWithoutDns)).toThrow(/config\/frontend\/google\/loadbalancers\.ts.*features\.dns/s);
});

test("two built sites with the same host name stop the synthesis", () => {
  googleStaticSiteConfigs.push(site({ name: "a", hostName: hostName }), site({ name: "b", hostName: hostName }));
  expect(() => synthFrontend()).toThrow(/host name ".*" is used by two built sites/);
});

test("the frontend stack depends on base only (app.ts)", () => {
  const { BaseStack } = require("../../src/stacks/base/BaseStack");
  const { FrontendStack } = require("../../src/stacks/frontend/FrontendStack");
  const app = Testing.app();
  const base = new BaseStack(app, "base");
  const frontend = new FrontendStack(app, "frontend");
  frontend.addDependency(base);
  expect(frontend.dependencies.map((s: any) => s.node.id)).toEqual(["base"]);
});
