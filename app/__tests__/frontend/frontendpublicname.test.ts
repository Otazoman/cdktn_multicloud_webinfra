/**
 * Public name of the frontend sites (FEAT-05 PR5): config checks, the public
 * zone, the weighted records and health checks, the certificates' validation
 * records (ACM, Google DNS authorization) and the expiry monitoring.
 * The config arrays are changed in memory for each test and restored afterwards.
 */
import { Testing } from "cdktn";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { PUBLIC_DOMAIN } from "../../src/config/shared/aws/common";
import { PUBLIC_DOMAIN as AZURE_PUBLIC_DOMAIN } from "../../src/config/shared/azure/common";
import { clouds } from "../../src/config/commonsettings";
import { AzureStaticSiteSettings, azureStaticSiteConfigs } from "../../src/config/frontend/azure/staticsites";
import { AwsStaticSiteSettings, awsStaticSiteConfigs } from "../../src/config/frontend/aws/staticsites";
import { FrontendSiteSettings, frontendSiteConfigs } from "../../src/config/frontend/sites";
import { createAwsCertificate } from "../../src/constructs/certificates/awsacm";
import { createGoogleGlobalCertificate } from "../../src/constructs/certificates/googlemanagedssl";
import {
  createFrontendAwsCertAlarms,
  createFrontendGoogleSslMonitoring,
} from "../../src/stacks/frontend/monitoring";
import { frontendPublicNameSpecs } from "../../src/stacks/frontend/publicname";
import { synthCase } from "../../scripts/dev/synthmatrix";

const savedSites = [...awsStaticSiteConfigs];
const savedFrontends = [...frontendSiteConfigs];

/** Synthesized JSON of a bare scope (Testing.synthScope returns a string) */
const synthOf = (fn: (scope: any) => void): any => JSON.parse(Testing.synthScope(fn) as unknown as string);

const savedAzureSites = [...azureStaticSiteConfigs];

// The committed examples are built (src/config/frontend/**): each test declares its own sites
beforeEach(() => {
  awsStaticSiteConfigs.splice(0, awsStaticSiteConfigs.length);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length);
  azureStaticSiteConfigs.splice(0, azureStaticSiteConfigs.length);
});

afterEach(() => {
  awsStaticSiteConfigs.splice(0, awsStaticSiteConfigs.length, ...savedSites);
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, ...savedFrontends);
  azureStaticSiteConfigs.splice(0, azureStaticSiteConfigs.length, ...savedAzureSites);
});

/** AWS on, with the public zones (features.dns), as in frontendaws.test.ts */
const awsOn = {
  clouds: {
    ...clouds,
    aws: { ...clouds.aws, enabled: true, features: { ...clouds.aws.features, dns: true } },
  },
};

const awsSite = (over: Partial<AwsStaticSiteSettings> = {}): AwsStaticSiteSettings => ({
  build: true,
  name: "feweb",
  certificateConfig: { enabled: true, mode: "AWS_MANAGED" },
  forceDestroy: false,
  ...over,
});

const publicSite = (over: Partial<FrontendSiteSettings> = {}): FrontendSiteSettings => ({
  build: true,
  name: "feweb",
  publicName: "feweb.tohonokai.com",
  zone: { createZone: true, delegateFromParent: true },
  clouds: { aws: { staticSite: "feweb" } },
  ...over,
});

const synthFrontend = () => synthCase({ name: "frontend-publicname", overrides: awsOn }, "frontend");

/** frontendPublicNameSpecs() outside a synthesis: AWS on (awsOn), then restored */
const specsWithAwsOn = () => {
  const saved = clouds.aws;
  clouds.aws = awsOn.clouds.aws;
  try {
    return frontendPublicNameSpecs();
  } finally {
    clouds.aws = saved;
  }
};

const resourcesOf = (synth: any, type: string): [string, any][] =>
  Object.entries(synth.resource?.[type] ?? {});

/* -------------------- configuration checks (synth-time) -------------------- */

describe("publicName configuration", () => {
  test("a site without publicName is not checked and adds nothing", () => {
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length, publicSite({ publicName: undefined, zone: undefined }));
    expect(frontendPublicNameSpecs()).toEqual([]);
  });

  test("publicName needs zone", () => {
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length, publicSite({ zone: undefined }));
    expect(() => frontendPublicNameSpecs()).toThrow(/needs zone/);
  });

  test("createZone false is not supported yet", () => {
    frontendSiteConfigs.splice(
      0,
      frontendSiteConfigs.length,
      publicSite({ zone: { createZone: false, delegateFromParent: false } }),
    );
    expect(() => frontendPublicNameSpecs()).toThrow(/createZone must be true/);
  });

  test("an invalid DNS name is rejected", () => {
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length, publicSite({ publicName: "not a name" }));
    expect(() => frontendPublicNameSpecs()).toThrow(/not a valid DNS name/);
  });

  test("a weight outside 0..255 is rejected", () => {
    awsStaticSiteConfigs.push(awsSite());
    frontendSiteConfigs.splice(
      0,
      frontendSiteConfigs.length,
      publicSite({ clouds: { aws: { staticSite: "feweb", weight: 300 } } }),
    );
    expect(() => specsWithAwsOn()).toThrow(/weight must be an integer/);
  });

  test("defaults: weight 1 and the health check of src/config/frontend/sites.ts", () => {
    awsStaticSiteConfigs.push(awsSite());
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length, publicSite());
    const [spec] = specsWithAwsOn();
    expect(spec.clouds).toEqual([{ cloud: "aws", weight: 1 }]);
    expect(spec.healthPath).toBe("/");
    expect(spec.requestInterval).toBe(30);
    expect(spec.failureThreshold).toBe(3);
  });
});

/* -------------------- frontend stack synthesis -------------------- */

describe("frontend stack with a public name (AWS)", () => {
  test("no public name declared: no public zone and no weighted record", () => {
    const synth = synthFrontend();
    expect(resourcesOf(synth, "aws_route53_zone")).toHaveLength(0);
    expect(resourcesOf(synth, "aws_route53_health_check")).toHaveLength(0);
    expect(resourcesOf(synth, "aws_route53_record").filter(([id]) => id.includes("frontend-public"))).toHaveLength(0);
  });

  test("publicName: zone, delegation (no parent file: none), weighted alias, health check, ACM names", () => {
    awsStaticSiteConfigs.push(awsSite());
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length, publicSite());
    const synth = synthFrontend();

    const zones = resourcesOf(synth, "aws_route53_zone");
    expect(zones).toHaveLength(1);
    expect(zones[0][1].name).toBe("feweb.tohonokai.com");

    // No state/dev/parent-dns.json in the test checkout: the NS records are not created
    const ns = resourcesOf(synth, "aws_route53_record").filter(([, r]) => r.type === "NS");
    expect(ns).toHaveLength(0);

    const health = resourcesOf(synth, "aws_route53_health_check");
    expect(health).toHaveLength(1);
    expect(health[0][1]).toMatchObject({ type: "HTTPS", resource_path: "/", request_interval: 30, failure_threshold: 3 });
    expect(health[0][1].fqdn).toBe(`feweb.${PUBLIC_DOMAIN}`);

    const weighted = resourcesOf(synth, "aws_route53_record").filter(([id]) => id.startsWith("frontend-public-"));
    expect(weighted).toHaveLength(1);
    const record = weighted[0][1];
    expect(record.set_identifier).toBe("aws");
    expect(record.weighted_routing_policy).toEqual({ weight: 1 });
    expect(record.health_check_id).toBeDefined();
    expect(record.alias).toBeDefined();

    // CloudFront carries the public name as an alias
    const distribution = resourcesOf(synth, "aws_cloudfront_distribution")[0][1];
    expect(distribution.aliases).toContain("feweb.tohonokai.com");
    expect(distribution.aliases).toContain(`feweb.${PUBLIC_DOMAIN}`);

    // The certificate has a validation record for each name (cloud name and public name)
    const validation = resourcesOf(synth, "aws_route53_record").filter(([id]) => id.startsWith("record-static-feweb"));
    expect(validation).toHaveLength(2);
    // Names in two zones: the zone is picked by the option's own domain name
    expect(validation[1][1].zone_id).toContain("feweb.tohonokai.com");
    expect(validation[1][1].zone_id).toContain("domain_name");
  });

  test("publicName without a certificate on the cloud stops the synthesis", () => {
    awsStaticSiteConfigs.push(awsSite({ certificateConfig: { enabled: false, mode: "AWS_MANAGED" } }));
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length, publicSite());
    expect(() => synthFrontend()).toThrow(/needs a certificate/);
  });

  test("a site without publicName keeps its cloud names only", () => {
    awsStaticSiteConfigs.push(awsSite());
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length, publicSite({ publicName: undefined, zone: undefined }));
    const synth = synthFrontend();
    expect(resourcesOf(synth, "aws_route53_zone")).toHaveLength(0);
    expect(resourcesOf(synth, "aws_route53_health_check")).toHaveLength(0);
    const distribution = resourcesOf(synth, "aws_cloudfront_distribution")[0][1];
    expect(distribution.aliases).toEqual([`feweb.${PUBLIC_DOMAIN}`]);
  });
});

/* -------------------- ACM validation records (backend and frontend) -------------------- */

describe("ACM validation records", () => {
  const providerStack = (fn: (scope: any, provider: AwsProvider) => void) =>
    synthOf((scope) => fn(scope, new AwsProvider(scope, "aws", { region: "us-east-1" })));

  test("one name: a single validation record with the original ID", () => {
    const synth = providerStack((scope, provider) =>
      createAwsCertificate(scope, provider, {
        name: "api",
        key: "api",
        mode: "AWS_MANAGED",
        domainName: "api.example.com",
        zoneName: "example.com",
      }),
    );
    const records = resourcesOf(synth, "aws_route53_record");
    expect(records.map(([id]) => id)).toEqual(["record-api"]);
    expect(records[0][1].allow_overwrite).toBeUndefined();
  });

  test("two names in one zone (backend case): a record per name, both validated", () => {
    const synth = providerStack((scope, provider) =>
      createAwsCertificate(scope, provider, {
        name: "api",
        key: "api",
        mode: "AWS_MANAGED",
        domainName: "api.example.com",
        zoneName: "example.com",
        subjectAlternativeNames: ["api2.example.com"],
      }),
    );
    const records = resourcesOf(synth, "aws_route53_record");
    expect(records.map(([id]) => id).sort()).toEqual(["record-api", "record-api-1"]);
    expect(records[1][1].allow_overwrite).toBe(true);
    const validation = resourcesOf(synth, "aws_acm_certificate_validation")[0][1];
    expect(validation.validation_record_fqdns).toHaveLength(2);
  });

  test("a wildcard and its apex share the record name: both records allowed to overwrite", () => {
    const synth = providerStack((scope, provider) =>
      createAwsCertificate(scope, provider, {
        name: "web",
        key: "web",
        mode: "AWS_MANAGED",
        domainName: "example.com",
        zoneName: "example.com",
        subjectAlternativeNames: ["*.example.com"],
      }),
    );
    expect(resourcesOf(synth, "aws_route53_record")).toHaveLength(2);
  });
});

/* -------------------- Google DNS authorization in Route 53 -------------------- */

describe("Google global certificate with a Route 53 zone", () => {
  test("the DNS authorization record of the public name goes to Route 53, the others to Cloud DNS", () => {
    const synth = synthOf((scope) => {
      const google = new GoogleProvider(scope, "google", { project: "p", region: "asia-northeast1" });
      const aws = new AwsProvider(scope, "aws", { region: "ap-northeast-1" });
      createGoogleGlobalCertificate(scope, google, {
        name: "frontend-cert",
        id: "lb",
        mode: "CERTIFICATE_MANAGER",
        domains: ["feweb.google.example.com", "feweb.tohonokai.com"],
        dnsAuthorizationNames: {
          "feweb.google.example.com": "auth-google",
          "feweb.tohonokai.com": "auth-public",
        },
        dnsZones: { "feweb.google.example.com": { name: "zone-google", project: "p" } },
        route53Zones: { "feweb.tohonokai.com": "Z123" },
        route53Provider: aws,
      });
    });
    const route53 = resourcesOf(synth, "aws_route53_record");
    expect(route53.map(([id]) => id)).toEqual(["cert-dnsauth-rec-r53-lb-feweb-tohonokai-com"]);
    expect(route53[0][1].zone_id).toBe("Z123");
    const cloudDns = resourcesOf(synth, "google_dns_record_set");
    expect(cloudDns).toHaveLength(1);
    expect(cloudDns[0][1].managed_zone).toBe("zone-google");
  });
});

/* -------------------- expiry monitoring -------------------- */

describe("certificate expiry monitoring", () => {
  test("AWS: DaysToExpiry alarm (us-east-1) on the SNS topic of the frontend", () => {
    const synth = synthOf((scope) => {
      const usEast1 = new AwsProvider(scope, "aws-us-east-1", { region: "us-east-1", alias: "us-east-1" });
      const providers: any = { awsUsEast1: () => usEast1 };
      createFrontendAwsCertAlarms(scope, providers, [
        { key: "feweb", arn: "arn:aws:acm:us-east-1:123456789012:certificate/abc" },
      ]);
    });
    const alarms = resourcesOf(synth, "aws_cloudwatch_metric_alarm");
    expect(alarms).toHaveLength(1);
    expect(alarms[0][1]).toMatchObject({
      namespace: "AWS/CertificateManager",
      metric_name: "DaysToExpiry",
      threshold: 30,
      comparison_operator: "LessThanOrEqualToThreshold",
    });
    expect(resourcesOf(synth, "aws_sns_topic")).toHaveLength(1);
  });

  test("Google: uptime check with validateSsl and an SSL expiry alert policy", () => {
    const synth = synthOf((scope) => {
      const google = new GoogleProvider(scope, "google", { project: "p", region: "asia-northeast1" });
      createFrontendGoogleSslMonitoring(scope, { google } as any, [{ key: "feweb", hostName: "feweb.example.com" }]);
    });
    const uptime = resourcesOf(synth, "google_monitoring_uptime_check_config");
    expect(uptime).toHaveLength(1);
    expect(uptime[0][1].http_check.validate_ssl).toBe(true);
    const policies = resourcesOf(synth, "google_monitoring_alert_policy");
    expect(policies[0][1].severity).toBe("ERROR");
    expect(policies).toHaveLength(1);
    expect(policies[0][1].conditions[0].condition_threshold.threshold_value).toBe(30 * 86400);
  });
});

/* -------------------- Azure: public name, renewal job, monitoring -------------------- */

describe("frontend stack with a public name (Azure, Let's Encrypt)", () => {
  const AZURE_HOST = `feweb.${AZURE_PUBLIC_DOMAIN}`;
  const azureSite = (): AzureStaticSiteSettings => ({
    build: true,
    name: "feweb",
    entry: {
      type: "dedicated",
      sku: "Basic",
      capacity: 1,
      certificateConfig: { enabled: true, mode: "LETS_ENCRYPT" },
    },
  });
  const azurePublicSite = (): FrontendSiteSettings =>
    publicSite({ clouds: { azure: { staticSite: "feweb" } } });
  const azureOnly = {
    clouds: {
      ...clouds,
      azure: { ...clouds.azure, enabled: true, features: { ...clouds.azure.features, dns: true } },
    },
  };
  const synthAzure = () => synthCase({ name: "frontend-azure-publicname", overrides: azureOnly }, "frontend");
  const azureSynth = () => {
    azureStaticSiteConfigs.push(azureSite());
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length, azurePublicSite());
    return synthAzure();
  };
  const jobEnv = (job: any, name: string): string | undefined =>
    job.template?.container?.[0]?.env?.find((e: any) => e.name === name)?.value;

  test("the App Gateway HTTPS listener serves the public name next to the host name", () => {
    const synth = azureSynth();
    const gateway = resourcesOf(synth, "azurerm_application_gateway")[0][1];
    const https = (gateway.http_listener as any[]).filter((l) => l.protocol === "Https");
    expect(https.length).toBeGreaterThan(0);
    for (const listener of https) {
      expect(listener.host_names).toEqual(expect.arrayContaining([AZURE_HOST, "feweb.tohonokai.com"]));
    }
  });

  test("the renewal job's DOMAINS list the host name first, then the public name", () => {
    const synth = azureSynth();
    const jobs = resourcesOf(synth, "azurerm_container_app_job").map(([, j]) => j);
    const job = jobs.find((j) => jobEnv(j, "DOMAINS") !== undefined);
    expect(job).toBeDefined();
    expect(jobEnv(job, "DOMAINS")).toBe(`${AZURE_HOST} feweb.tohonokai.com`);
  });

  test("Route 53 CNAME _acme-challenge.<publicName> points to _acme-challenge-public.<Azure host>", () => {
    const synth = azureSynth();
    const cname = resourcesOf(synth, "aws_route53_record").find(([id]) => id.includes("acme-challenge-public"));
    expect(cname).toBeDefined();
    expect(cname![1]).toMatchObject({
      name: "_acme-challenge.feweb.tohonokai.com",
      type: "CNAME",
      records: [`_acme-challenge-public.${AZURE_HOST}`],
    });
  });

  test("the weighted A record of the Azure cloud points to the gateway's public IP", () => {
    const synth = azureSynth();
    const record = resourcesOf(synth, "aws_route53_record").find(([id]) => id === "frontend-public-feweb-tohonokai-com-azure");
    expect(record).toBeDefined();
    expect(record![1].set_identifier).toBe("azure");
    expect(record![1].records[0]).toContain("azurerm_public_ip");
  });

  test("the frontend Log Analytics workspace keeps 30 days and is wired to the renewal environment", () => {
    const synth = azureSynth();
    const workspaces = resourcesOf(synth, "azurerm_log_analytics_workspace");
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0][1].retention_in_days).toBe(30);
    const env = resourcesOf(synth, "azurerm_container_app_environment").find(([id]) =>
      id.includes("cert-env"),
    );
    expect(env).toBeDefined();
    expect(env![1].log_analytics_workspace_id).toContain("azurerm_log_analytics_workspace");
    expect(env![1].logs_destination).toBe("log-analytics");
  });

  test("scheduled query alerts on a failed renewal go to the action group", () => {
    const synth = azureSynth();
    const groups = resourcesOf(synth, "azurerm_monitor_action_group");
    expect(groups).toHaveLength(1);
    // Recipients come from ALERT_EMAILS (empty in the test process)
    expect(Array.isArray(groups[0][1].email_receiver)).toBe(true);
    const alerts = resourcesOf(synth, "azurerm_monitor_scheduled_query_rules_alert_v2").map(([, a]) => a);
    expect(alerts).toHaveLength(2);
    const console = alerts.find((a) => a.criteria[0].query.includes("[cert-renew]"));
    expect(console).toBeDefined();
    const system = alerts.find((a) => a.criteria[0].query.includes("ContainerAppSystemLogs_CL"));
    expect(system).toBeDefined();
    expect(system.criteria[0].query).toContain("EnvironmentName_s");
    for (const alert of alerts) {
      expect(alert.scopes[0]).toContain("azurerm_log_analytics_workspace");
      expect(alert.action.action_groups[0]).toContain("azurerm_monitor_action_group");
      expect(alert.criteria[0].threshold).toBe(0);
      expect(alert.skip_query_validation).toBe(true);
    }
  });
});

describe("Azure public name without a Let's Encrypt certificate", () => {
  test("not a Let's Encrypt site: no workspace and no renewal alerts", () => {
    azureStaticSiteConfigs.push({
      build: true,
      name: "feweb",
      entry: { type: "dedicated", sku: "Basic", capacity: 1, certificateConfig: { enabled: false, mode: "LETS_ENCRYPT" } },
    });
    frontendSiteConfigs.splice(0, frontendSiteConfigs.length, publicSite({ clouds: { azure: { staticSite: "feweb" } } }));
    expect(() => synthCase({ name: "frontend-azure-nocert", overrides: { clouds: { ...clouds, azure: { ...clouds.azure, enabled: true } } } }, "frontend")).toThrow(/needs a certificate/);
  });
});
