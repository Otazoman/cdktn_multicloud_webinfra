/**
 * Unit checks of the API WAF (FEAT-11): the CloudFront function's code, the
 * Azure gateway SKU per environment, the CEL quoting of the Google rules, and
 * the name / priority collision check of the Azure custom rules.
 */
import { Testing } from "cdktn";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { createAzureAppGwResources, AzureAppGwConfig, AzureWafCustomRule } from "../../src/constructs/loadbalancer/azureappgw";
import { CLIENT_IP_FUNCTION_CODE } from "../../src/constructs/waf/awswafv2";
import { celString } from "../../src/constructs/waf/googlearmor";
import { apiWafProblems } from "../../src/shared/waf";
import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { wafSettings } from "../../src/config/shared/waf";

const savedWaf = structuredClone(wafSettings.api);
const savedOriginVerify = apiContainerConfig.originVerify;
const savedDeployEnv = process.env.DEPLOY_ENV;

afterEach(() => {
  wafSettings.api = structuredClone(savedWaf);
  apiContainerConfig.originVerify = savedOriginVerify;
  process.env.DEPLOY_ENV = savedDeployEnv ?? "dev";
});

describe("CloudFront function (X-Client-Ip)", () => {
  /** Runs the function code as CloudFront does: it returns the request */
  const run = (viewerIp: string, headers: Record<string, { value: string }>) => {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const handler = new Function(`${CLIENT_IP_FUNCTION_CODE}\nreturn handler;`)();
    return handler({ request: { headers, uri: "/api/auth/login" }, viewer: { ip: viewerIp } });
  };

  test("sets X-Client-Ip to the viewer's address, whatever the client sent", () => {
    const request = run("203.0.113.7", { "x-client-ip": { value: "1.2.3.4" } });
    expect(request.headers["x-client-ip"]).toEqual({ value: "203.0.113.7" });
  });

  test("adds the header when the client sent none, and keeps the other headers", () => {
    const request = run("2001:db8::1", { "x-origin-verify": { value: "t" } });
    expect(request.headers["x-client-ip"]).toEqual({ value: "2001:db8::1" });
    expect(request.headers["x-origin-verify"]).toEqual({ value: "t" });
    expect(request.uri).toBe("/api/auth/login");
  });

  test("the code is small and uses only ES5 syntax", () => {
    expect(CLIENT_IP_FUNCTION_CODE.length).toBeLessThan(300);
    expect(CLIENT_IP_FUNCTION_CODE).not.toMatch(/\b(const|let|=>)\b/);
  });
});

describe("Azure gateway SKU (src/config/shared/azure/applicationgateways.ts)", () => {
  /** Loads the Azure gateway settings for one environment */
  const skuOf = (env: string): string => {
    process.env.DEPLOY_ENV = env;
    let sku: string | undefined;
    jest.isolateModules(() => {
      const { azureAppGwConfigs } = require("../../src/config/shared/azure/applicationgateways");
      sku = azureAppGwConfigs[0].sku.name;
    });
    return sku!;
  };

  test("dev: WAF_v2 (the Azure switch is on)", () => {
    expect(skuOf("dev")).toBe("WAF_v2");
  });

  test("stg and prod: Standard_v2 (the Azure switch is off)", () => {
    expect(skuOf("stg")).toBe("Standard_v2");
    expect(skuOf("prod")).toBe("Standard_v2");
  });
});

describe("Google CEL quoting", () => {
  test("wraps the value in single quotes and escapes backslashes and quotes", () => {
    expect(celString("abc123")).toBe("'abc123'");
    expect(celString("a'b")).toBe("'a\\'b'");
    expect(celString("a\\b")).toBe("'a\\\\b'");
  });
});

describe("settings problems (src/shared/waf.ts)", () => {
  test("the default settings have no problems", () => {
    expect(apiWafProblems()).toEqual([]);
  });

  test("a non-integer window and a bad managed rules mode are reported", () => {
    wafSettings.api.rateLimits.windowSeconds = 90;
    wafSettings.api.managedRules = "warn" as any;
    const problems = apiWafProblems();
    expect(problems.some((p) => p.includes("windowSeconds must be 60 or 300"))).toBe(true);
    expect(problems.some((p) => p.includes('managedRules must be "log" or "block"'))).toBe(true);
  });
});

describe("Azure custom rule collisions (src/constructs/loadbalancer/azureappgw.ts)", () => {
  const rule = (name: string, priority: number): AzureWafCustomRule => ({
    name,
    priority,
    ruleType: "RateLimitRule",
    action: "Block",
    rateLimitDuration: "OneMin",
    rateLimitThreshold: 10,
    groupRateLimitBy: "ClientAddrXFFHeader",
    matchConditions: [{ matchVariables: [{ variableName: "RemoteAddr" }], operator: "IPMatch", matchValues: ["0.0.0.0/0"] }],
  });

  /** One WAF_v2 gateway with the given custom rules (the construct alone) */
  const build = (wafCustomRules: AzureWafCustomRule[]) => {
    const config: AzureAppGwConfig = {
      name: "unit-appgw",
      location: "japaneast",
      resourceGroupName: "unit-rg",
      build: true,
      useAutoscale: false,
      sku: { name: "WAF_v2", tier: "WAF_v2", capacity: 1 },
      wafConfig: { enabled: true, firewallMode: "Prevention" },
      subnetId: "/subscriptions/unit/resourceGroups/unit-rg/providers/Microsoft.Network/virtualNetworks/unit-vnet/subnets/unit-subnet",
      listeners: [{ name: "http", port: 80, protocol: "Http", defaultBackendName: "api" }],
      backends: [{ name: "api", port: 80, protocol: "Http", requestTimeout: 30, targetFqdns: ["api.example.test"] }],
      wafCustomRules,
    };
    return Testing.synthScope((scope) => {
      const provider = new AzurermProvider(scope, "azure", { features: [{}] });
      createAzureAppGwResources(scope, provider, config);
    });
  };

  test("two rules with the same priority stop the construct", () => {
    expect(() => build([rule("first", 3), rule("second", 3)])).toThrow(/has the name or priority of another custom rule/);
  });

  test("two rules with the same name stop the construct", () => {
    expect(() => build([rule("same", 3), rule("same", 4)])).toThrow(/has the name or priority of another custom rule/);
  });

  test("distinct names and priorities are accepted", () => {
    expect(() => build([rule("first", 3), rule("second", 4)])).not.toThrow();
  });
});
