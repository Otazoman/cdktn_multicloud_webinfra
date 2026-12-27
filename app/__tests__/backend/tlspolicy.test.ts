/**
 * TLS 1.2 minimum on every HTTPS entry (no entry without an explicit policy):
 * the AWS ALB listener (ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09 by default),
 * the regional Google LB (MODERN, TLS_1_2), the global Google frontend LB
 * (MODERN, TLS_1_2, dedicated and shared), and the Azure Application Gateways
 * (AppGwSslPolicy20220101; AppGwSslPolicy20170401S on Basic). The API WAF is
 * Microsoft_DefaultRuleSet 2.2 unless its wafConfig says otherwise.
 */
import { Testing } from "cdktn";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { ComputeNetwork } from "@cdktn/provider-google/lib/compute-network";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { createAwsAlbResources, AlbConfig } from "../../src/constructs/loadbalancer/awsalb";
import { AzureAppGwConfig, createAzureAppGwResources } from "../../src/constructs/loadbalancer/azureappgw";
import { createGoogleLbResources, GcpLbConfig } from "../../src/constructs/loadbalancer/googlelb";
import {
  createGoogleStaticLb,
  createGoogleStaticSiteBucket,
} from "../../src/constructs/frontend/googlestaticsite";

const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};

const GOOGLE_TLS = { profile: "MODERN", min_tls_version: "TLS_1_2" };

describe("AWS ALB: HTTPS listener security policy", () => {
  function synthAlb(
    listenerSslPolicy?: string,
    protocol: "HTTP" | "HTTPS" = "HTTPS",
    additionalListeners?: AlbConfig["additionalListeners"],
  ) {
    return JSON.parse(Testing.synthScope((scope) => {
      const provider = new AwsProvider(scope, "aws", { region: "ap-northeast-1" });
      const base: AlbConfig = {
        name: "unit-alb",
        internal: false,
        securityGroupIds: ["sg-1"],
        subnetIds: ["subnet-1", "subnet-2"],
        listenerConfig: {
          name: "production-listener",
          port: protocol === "HTTPS" ? 443 : 80,
          protocol,
          sslPolicy: listenerSslPolicy,
          certificateArn: protocol === "HTTPS" ? "arn:aws:acm:unit:certificate/unit" : undefined,
          defaultAction: { type: "forward", targetGroupName: "blue" },
        },
        targetGroups: [
          { name: "blue", port: 8080, protocol: "HTTP", targetType: "ip", healthCheckPath: "/readyz" },
        ],
        listenerRules: [],
        additionalListeners,
      };
      createAwsAlbResources(scope, provider, base, "vpc-1");
    }));
  }

  test("an HTTPS listener without sslPolicy gets TLS 1.2 and 1.3 (ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09)", () => {
    const listener = resourcesOf(synthAlb(), "aws_lb_listener")["listener-unit-alb"];
    expect(listener.ssl_policy).toBe("ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09");
  });

  test("an sslPolicy set in the configuration is kept", () => {
    const listener = resourcesOf(synthAlb("ELBSecurityPolicy-TLS13-1-2-2021-06"), "aws_lb_listener")["listener-unit-alb"];
    expect(listener.ssl_policy).toBe("ELBSecurityPolicy-TLS13-1-2-2021-06");
  });

  test("additional listeners: the same default for HTTPS, none for HTTP", () => {
    const forward = { type: "forward" as const, targetGroupName: "blue" };
    const listeners = Object.values(
      resourcesOf(
        synthAlb(undefined, "HTTPS", [
          { name: "second", port: 8443, protocol: "HTTPS", certificateArn: "arn:aws:acm:unit:certificate/unit", defaultAction: forward },
          { name: "plain", port: 8080, protocol: "HTTP", defaultAction: forward },
        ]),
        "aws_lb_listener",
      ),
    );
    const policyOn = (port: number) => listeners.find((l: any) => l.port === port).ssl_policy;
    expect(policyOn(8443)).toBe("ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09");
    expect(policyOn(8080)).toBeUndefined();
  });

  test("an HTTP listener has no security policy", () => {
    const listener = resourcesOf(synthAlb(undefined, "HTTP"), "aws_lb_listener")["listener-unit-alb"];
    expect(listener.ssl_policy).toBeUndefined();
  });
});

describe("Google global LB (googlelb.ts): SSL policy on the HTTPS proxy", () => {
  test("a global SSL policy with the MODERN profile and TLS 1.2 minimum, used by the proxy", () => {
    const synth = JSON.parse(Testing.synthScope((scope) => {
      const provider = new GoogleProvider(scope, "google", { project: "unit-project", region: "asia-northeast1" });
      const vpc = new ComputeNetwork(scope, "vpc", { provider, name: "unit-vpc" });
      createGoogleLbResources(scope, provider, {
        name: "unit-lb",
        project: "unit-project",
        loadBalancerType: "GLOBAL",
        region: "asia-northeast1",
        backends: [
          { name: "run-backend", protocol: "HTTP", loadBalancingScheme: "EXTERNAL_MANAGED", cloudRunServiceName: "unit-service" },
        ],
        defaultBackendName: "run-backend",
        reserveStaticIp: false,
        protocol: "HTTPS",
        port: 443,
        networkTier: "PREMIUM",
        loadBalancingScheme: "EXTERNAL_MANAGED",
        sslCertificateNames: ["unit-cert"],
      }, vpc);
    }));
    expect(resourcesOf(synth, "google_compute_ssl_policy")["ssl-policy-unit-lb"]).toMatchObject(GOOGLE_TLS);
    expect(resourcesOf(synth, "google_compute_target_https_proxy")["proxy-unit-lb"].ssl_policy).toBe(
      "${google_compute_ssl_policy.ssl-policy-unit-lb.id}",
    );
  });
});

describe("Google regional LB: SSL policy on the regional HTTPS proxy", () => {
  function synthRegionalLb(protocol: "HTTP" | "HTTPS") {
    return JSON.parse(Testing.synthScope((scope) => {
      const provider = new GoogleProvider(scope, "google", { project: "unit-project", region: "asia-northeast1" });
      const vpc = new ComputeNetwork(scope, "vpc", { provider, name: "unit-vpc" });
      const base: GcpLbConfig = {
        name: "unit-lb",
        project: "unit-project",
        loadBalancerType: "REGIONAL",
        region: "asia-northeast1",
        backends: [
          {
            name: "run-backend",
            protocol: "HTTP",
            loadBalancingScheme: "EXTERNAL_MANAGED",
            cloudRunServiceName: "unit-service",
          },
        ],
        defaultBackendName: "run-backend",
        reserveStaticIp: false,
        protocol,
        port: protocol === "HTTPS" ? 443 : 80,
        networkTier: "PREMIUM",
        loadBalancingScheme: "EXTERNAL_MANAGED",
        sslCertificateNames: protocol === "HTTPS" ? ["unit-cert"] : undefined,
      };
      createGoogleLbResources(scope, provider, base, vpc);
    }));
  }

  test("an SSL policy with the MODERN profile and TLS 1.2 minimum, in the LB's region", () => {
    const policy = resourcesOf(synthRegionalLb("HTTPS"), "google_compute_region_ssl_policy")["ssl-policy-unit-lb"];
    expect(policy).toMatchObject({ region: "asia-northeast1", ...GOOGLE_TLS });
  });

  test("the regional HTTPS proxy uses that policy", () => {
    const proxy = resourcesOf(synthRegionalLb("HTTPS"), "google_compute_region_target_https_proxy")["proxy-unit-lb"];
    expect(proxy.ssl_policy).toBe("${google_compute_region_ssl_policy.ssl-policy-unit-lb.id}");
  });

  test("an HTTP LB gets no SSL policy", () => {
    const synth = synthRegionalLb("HTTP");
    expect(Object.keys(resourcesOf(synth, "google_compute_region_ssl_policy"))).toHaveLength(0);
    expect(resourcesOf(synth, "google_compute_region_target_http_proxy")["proxy-unit-lb"]).toBeDefined();
  });
});

describe("Google frontend LB (global): SSL policy on the HTTPS proxy", () => {
  function synthGlobalLb(certificateMap: boolean) {
    return JSON.parse(Testing.synthScope((scope) => {
      const provider = new GoogleProvider(scope, "google", { project: "unit-project", region: "asia-northeast1" });
      const { backendBucket } = createGoogleStaticSiteBucket(scope, provider, {
        id: "site",
        bucketName: "unit-bucket",
        location: "ASIA1",
        forceDestroy: false,
        projectNumber: "123456789",
        backendBucketName: "unit-backend-bucket",
        enableCdn: false,
        mainPageSuffix: "index.html",
      });
      createGoogleStaticLb(scope, provider, {
        id: "unit",
        staticIpName: "unit-ip",
        urlMapName: "unit-urlmap",
        httpsProxyName: "unit-https-proxy",
        httpProxyName: "unit-http-proxy",
        httpsForwardingRuleName: "unit-https-fw",
        httpForwardingRuleName: "unit-http-fw",
        hostRules: false,
        sites: [{ key: "site", hostName: "unit.example.com", backendBucket }],
        sslPolicyName: "unit-ssl-policy",
        certificateMap: certificateMap ? ({ id: "unit-map" } as any) : undefined,
      });
    }));
  }

  test("a global SSL policy with the MODERN profile and TLS 1.2 minimum", () => {
    const policy = resourcesOf(synthGlobalLb(true), "google_compute_ssl_policy")["google-lb-unit-ssl-policy"];
    expect(policy).toMatchObject({ name: "unit-ssl-policy", ...GOOGLE_TLS });
  });

  test("the global HTTPS proxy uses that policy", () => {
    const proxy = resourcesOf(synthGlobalLb(true), "google_compute_target_https_proxy")["google-lb-unit-https-proxy"];
    expect(proxy.ssl_policy).toBe("${google_compute_ssl_policy.google-lb-unit-ssl-policy.id}");
  });

  test("HTTP only (no certificate map): no SSL policy", () => {
    const synth = synthGlobalLb(false);
    expect(Object.keys(resourcesOf(synth, "google_compute_ssl_policy"))).toHaveLength(0);
    expect(Object.keys(resourcesOf(synth, "google_compute_target_https_proxy"))).toHaveLength(0);
  });
});

describe("Azure Application Gateway: predefined SSL policy and API WAF rule set", () => {
  const SUBNET_ID = "/subscriptions/unit/resourceGroups/unit-rg/providers/Microsoft.Network/virtualNetworks/unit-vnet/subnets/unit-subnet";

  function synthGateway(config: Partial<AzureAppGwConfig> = {}) {
    return JSON.parse(Testing.synthScope((scope) => {
      const provider = new AzurermProvider(scope, "azure", { features: [{}] });
      const base: AzureAppGwConfig = {
        name: "unit-appgw",
        location: "japaneast",
        resourceGroupName: "unit-rg",
        build: true,
        useAutoscale: false,
        sku: { name: "WAF_v2", tier: "WAF_v2", capacity: 1 },
        wafConfig: { enabled: true, firewallMode: "Prevention" },
        subnetId: SUBNET_ID,
        listeners: [{ name: "http", port: 80, protocol: "Http", defaultBackendName: "api" }],
        backends: [
          {
            name: "api",
            port: 80,
            protocol: "Http",
            requestTimeout: 30,
            pickHostNameFromBackendAddress: true,
            targetFqdns: ["unit-api"],
          },
        ],
        ...config,
      };
      createAzureAppGwResources(scope, provider, base);
    }));
  }

  const gatewayOf = (synth: any) => resourcesOf(synth, "azurerm_application_gateway")["appgw-unit-appgw"];
  const policyOf = (synth: any) => resourcesOf(synth, "azurerm_web_application_firewall_policy")["waf-policy-unit-appgw"];

  test("Standard_v2 and WAF_v2: AppGwSslPolicy20220101 (TLS 1.2 and 1.3)", () => {
    const wafGateway = gatewayOf(synthGateway());
    expect(wafGateway.ssl_policy).toEqual({ policy_type: "Predefined", policy_name: "AppGwSslPolicy20220101" });
    const standard = gatewayOf(synthGateway({ sku: { name: "Standard_v2", tier: "Standard_v2", capacity: 1 }, wafConfig: undefined }));
    expect(standard.ssl_policy).toEqual({ policy_type: "Predefined", policy_name: "AppGwSslPolicy20220101" });
  });

  test("Basic: AppGwSslPolicy20170401S (TLS 1.2), and no WAF policy", () => {
    const synth = synthGateway({ sku: { name: "Basic", tier: "Basic", capacity: 1 }, wafConfig: undefined });
    expect(gatewayOf(synth).ssl_policy).toEqual({ policy_type: "Predefined", policy_name: "AppGwSslPolicy20170401S" });
    expect(policyOf(synth)).toBeUndefined();
  });

  test("sslPolicyName in the configuration overrides the default of the SKU", () => {
    const synth = synthGateway({ sslPolicyName: "AppGwSslPolicy20150501" });
    expect(gatewayOf(synth).ssl_policy).toEqual({ policy_type: "Predefined", policy_name: "AppGwSslPolicy20150501" });
  });

  test("WAF_v2 without wafConfig.ruleSetType or ruleSetVersion: Microsoft_DefaultRuleSet 2.2", () => {
    const policy = policyOf(synthGateway());
    expect(policy.managed_rules.managed_rule_set).toEqual([{ type: "Microsoft_DefaultRuleSet", version: "2.2" }]);
  });

  test("the rule set stays switchable: OWASP 3.2 when the configuration says so", () => {
    const policy = policyOf(
      synthGateway({
        wafConfig: { enabled: true, firewallMode: "Prevention", ruleSetType: "OWASP", ruleSetVersion: "3.2" },
      }),
    );
    expect(policy.managed_rules.managed_rule_set).toEqual([{ type: "OWASP", version: "3.2" }]);
  });

  test("disabledRules use the DRS 2.2 rule group names", () => {
    const policy = policyOf(
      synthGateway({
        wafConfig: { enabled: true, firewallMode: "Prevention", disabledRules: { SQLI: ["942100"] } },
      }),
    );
    expect(policy.managed_rules.managed_rule_set).toEqual([
      {
        type: "Microsoft_DefaultRuleSet",
        version: "2.2",
        rule_group_override: [{ rule_group_name: "SQLI", rule: [{ id: "942100", enabled: false }] }],
      },
    ]);
  });
});
