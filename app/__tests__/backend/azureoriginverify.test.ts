/**
 * Origin check at the Azure Application Gateway (FEAT-09 §2, §4, §7): with
 * ORIGIN_VERIFY_TOKEN, the WAF policy of a WAF_v2 gateway whose
 * azureappgw settings have verifyOrigin answers 403 without the X-Origin-Verify
 * header (or with another value), except the exempt paths
 * (apicontainer.ts originVerify). The WAF log goes to the Log Analytics
 * workspace. The availability test of /readyz is an exempt path, so it stays.
 */
import { Testing } from "cdktn";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import {
  AzureAppGwConfig,
  createAzureAppGwResources,
} from "../../src/constructs/loadbalancer/azureappgw";
import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { azureAppGwConfigs } from "../../src/config/shared/azure/applicationgateways";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";

const TOKEN = "0123456789abcdef".repeat(4);
const HEADER = "X-Origin-Verify";
const EXEMPT_PATHS = ["/", "/healthz", "/readyz", "/api", "/api/", "/api/healthz", "/api/readyz"];
const WORKSPACE_ID = "/subscriptions/unit/resourceGroups/unit-rg/providers/Microsoft.OperationalInsights/workspaces/unit-ws";

// As synthesized (Terraform argument names)
const EXPECTED_RULES = [
  {
    action: "Block",
    match_conditions: [
      { match_variables: [{ variable_name: "RequestHeaders", selector: HEADER }], operator: "Any", negation_condition: true },
      {
        match_variables: [{ variable_name: "RequestUri" }],
        operator: "Equal",
        negation_condition: true,
        match_values: EXEMPT_PATHS,
      },
    ],
    name: "OriginHeaderMissing",
    priority: 1,
    rule_type: "MatchRule",
  },
  {
    action: "Block",
    match_conditions: [
      {
        match_variables: [{ variable_name: "RequestHeaders", selector: HEADER }],
        operator: "Equal",
        negation_condition: true,
        match_values: [TOKEN],
      },
      {
        match_variables: [{ variable_name: "RequestUri" }],
        operator: "Equal",
        negation_condition: true,
        match_values: EXEMPT_PATHS,
      },
    ],
    name: "OriginHeaderWrong",
    priority: 2,
    rule_type: "MatchRule",
  },
];

const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};

const savedOriginVerify = apiContainerConfig.originVerify;
const gatewaySnapshots = azureAppGwConfigs.map((c) => structuredClone(c));
const stageOriginal = process.env.BUILD_STAGE;

afterEach(() => {
  azureAppGwConfigs.forEach((c, i) => {
    Object.keys(c).forEach((k) => delete (c as any)[k]);
    Object.assign(c, structuredClone(gatewaySnapshots[i]));
  });
  apiContainerConfig.originVerify = savedOriginVerify;
  process.env.BUILD_STAGE = stageOriginal;
});

/** The construct alone: one WAF_v2 gateway with an HTTP listener and one backend */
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
      subnetId: "/subscriptions/unit/resourceGroups/unit-rg/providers/Microsoft.Network/virtualNetworks/unit-vnet/subnets/unit-subnet",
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

const policyOf = (synth: any) => resourcesOf(synth, "azurerm_web_application_firewall_policy")["waf-policy-unit-appgw"];
const diagnosticOf = (synth: any) => resourcesOf(synth, "azurerm_monitor_diagnostic_setting")["waf-diagnostic-setting-unit-appgw"];

describe("WAF policy with requiredHeader (FEAT-09 §2, §7)", () => {
  const requiredHeader = { name: HEADER, value: TOKEN, exemptPaths: EXEMPT_PATHS };

  test("two Block rules: a missing header, then another value, each outside the exempt paths", () => {
    const policy = policyOf(synthGateway({ requiredHeader }));
    expect(policy.custom_rules).toEqual(EXPECTED_RULES);
  });

  test("the rules come before the wafCustomRules of the configuration, which keep working", () => {
    const policy = policyOf(
      synthGateway({
        requiredHeader,
        wafCustomRules: [
          {
            name: "BlockAdmin",
            priority: 10,
            ruleType: "MatchRule",
            action: "Block",
            matchConditions: [
              {
                matchVariables: [{ variableName: "RequestUri" }],
                operator: "Contains",
                transforms: ["Lowercase"],
                matchValues: ["/admin"],
              },
            ],
          },
        ],
      }),
    );
    expect(policy.custom_rules.map((r: any) => r.name)).toEqual([
      "OriginHeaderMissing",
      "OriginHeaderWrong",
      "BlockAdmin",
    ]);
    expect(policy.custom_rules[2].match_conditions[0]).toEqual({
      match_variables: [{ variable_name: "RequestUri" }],
      operator: "Contains",
      negation_condition: false,
      transforms: ["Lowercase"],
      match_values: ["/admin"],
    });
  });

  test("the token is in the WAF policy only, and the gateway keeps its name and its policy link", () => {
    const synth = synthGateway({ requiredHeader });
    expect(JSON.stringify(synth).split(TOKEN)).toHaveLength(2);
    expect(Object.keys(resourcesOf(synth, "azurerm_application_gateway"))).toEqual(["appgw-unit-appgw"]);
    expect(resourcesOf(synth, "azurerm_application_gateway")["appgw-unit-appgw"].firewall_policy_id).toBe(
      "${azurerm_web_application_firewall_policy.waf-policy-unit-appgw.id}",
    );
  });
});

describe("WAF policy without requiredHeader: as before", () => {
  test("no custom rule; the managed rules and the policy settings are still created", () => {
    const policy = policyOf(synthGateway());
    expect(policy.custom_rules).toBeUndefined();
    expect(policy.managed_rules.managed_rule_set).toEqual([{ type: "Microsoft_DefaultRuleSet", version: "2.2" }]);
    expect(policy.policy_settings).toEqual({ enabled: true, mode: "Prevention" });
    expect(JSON.stringify(synthGateway())).not.toContain(HEADER);
  });

  test("policy settings are passed on only when set", () => {
    const policy = policyOf(
      synthGateway({
        wafConfig: {
          enabled: true,
          firewallMode: "Prevention",
          requestBodyCheck: true,
          maxRequestBodySizeInKb: 128,
          requestBodyInspectLimitInKb: 128,
          fileUploadLimitInMb: 100,
        },
      }),
    );
    expect(policy.policy_settings).toEqual({
      enabled: true,
      mode: "Prevention",
      request_body_check: true,
      max_request_body_size_in_kb: 128,
      request_body_inspect_limit_in_kb: 128,
      file_upload_limit_in_mb: 100,
    });
  });
});

describe("WAF policy: disabledRules (managed rules turned off)", () => {
  const GROUP = "SQLI";
  const synthWith = (disabledRules?: Record<string, string[]>) =>
    policyOf(synthGateway({ wafConfig: { enabled: true, firewallMode: "Prevention", disabledRules } }));

  test("only the listed rules are turned off; the rule set stays", () => {
    const policy = synthWith({ [GROUP]: ["942100", "942430"], "PROTOCOL-ENFORCEMENT": ["920300"] });
    expect(policy.managed_rules.managed_rule_set).toEqual([
      {
        type: "Microsoft_DefaultRuleSet",
        version: "2.2",
        rule_group_override: [
          { rule_group_name: GROUP, rule: [{ id: "942100", enabled: false }, { id: "942430", enabled: false }] },
          { rule_group_name: "PROTOCOL-ENFORCEMENT", rule: [{ id: "920300", enabled: false }] },
        ],
      },
    ]);
  });

  test("unset, empty or an empty group: no override, as before", () => {
    const nothing: (Record<string, string[]> | undefined)[] = [undefined, {}, { [GROUP]: [] }];
    for (const none of nothing) {
      expect(synthWith(none).managed_rules.managed_rule_set).toEqual([{ type: "Microsoft_DefaultRuleSet", version: "2.2" }]);
    }
  });

  test("a rule ID that is not a number or is written twice stops the synthesis", () => {
    expect(() => synthWith({ [GROUP]: ["SQLI"] })).toThrow(/disabledRules.*"SQLI"/);
    expect(() => synthWith({ [GROUP]: ["942100", "942100"] })).toThrow(/disabledRules.*"942100"/);
  });
});

describe("WAF log: diagnostic setting (FEAT-09 §7)", () => {
  test("with a workspace: one setting that sends only the firewall log, to the dedicated table", () => {
    const synth = synthGateway({
      wafLogWorkspaceId: WORKSPACE_ID,
      names: { wafDiagnosticSetting: "unit-waf-diagnostic-setting" },
    });
    expect(Object.keys(resourcesOf(synth, "azurerm_monitor_diagnostic_setting"))).toEqual([
      "waf-diagnostic-setting-unit-appgw",
    ]);
    expect(diagnosticOf(synth)).toEqual({
      name: "unit-waf-diagnostic-setting",
      provider: "azurerm",
      target_resource_id: "${azurerm_application_gateway.appgw-unit-appgw.id}",
      log_analytics_workspace_id: WORKSPACE_ID,
      log_analytics_destination_type: "Dedicated",
      enabled_log: [{ category: "ApplicationGatewayFirewallLog" }],
    });
  });

  test("without a workspace: no diagnostic setting", () => {
    expect(resourcesOf(synthGateway(), "azurerm_monitor_diagnostic_setting")).toEqual({});
  });
});

describe("WAF policy: configuration errors", () => {
  const requiredHeader = { name: HEADER, value: TOKEN, exemptPaths: EXEMPT_PATHS };

  test("requiredHeader needs sku WAF_v2", () => {
    expect(() =>
      synthGateway({ requiredHeader, sku: { name: "Standard_v2", tier: "Standard_v2", capacity: 1 } }),
    ).toThrow(/requiredHeader needs sku WAF_v2 and wafConfig \(its rules go into the WAF policy/);
  });

  test("requiredHeader needs wafConfig", () => {
    expect(() => synthGateway({ requiredHeader, wafConfig: undefined })).toThrow(
      /requiredHeader needs sku WAF_v2 and wafConfig/,
    );
  });

  test("a custom rule with the name of one of the two rules collides", () => {
    expect(() =>
      synthGateway({
        requiredHeader,
        wafCustomRules: [
          { name: "OriginHeaderWrong", priority: 10, ruleType: "MatchRule", action: "Log", matchConditions: [] },
        ],
      }),
    ).toThrow(/collides with the requiredHeader rules/);
  });

  test("a custom rule with the priority 1 or 2 collides", () => {
    for (const priority of [1, 2]) {
      expect(() =>
        synthGateway({
          requiredHeader,
          wafCustomRules: [
            { name: "Other", priority, ruleType: "MatchRule", action: "Log", matchConditions: [] },
          ],
        }),
      ).toThrow(/collides with the requiredHeader rules/);
    }
  });
});

describe("stack: origin check on the Azure API gateway (verifyOrigin, wafLogs)", () => {
  /** The API gateway (plain-https-appgw) with every feature on, as the alerting tests */
  const synthStack = (token: string | undefined, stage: string, overrides: Record<string, unknown> = {}) => {
    apiContainerConfig.originVerify = { ...savedOriginVerify, token };
    process.env.BUILD_STAGE = stage;
    const warnings: string[] = [];
    const synth = synthCase(
      { name: `azureoriginverify-${stage}`, overrides: { ...FEATURE_SETS.allOn, ...overrides }, onWarn: (m) => warnings.push(m) },
      "backend",
    );
    return { synth, warnings };
  };
  const gatewayOf = (synth: any) => resourcesOf(synth, "azurerm_application_gateway")["appgw-plain-https-appgw"];
  const policyOfApi = (synth: any) => resourcesOf(synth, "azurerm_web_application_firewall_policy")["waf-policy-plain-https-appgw"];
  const diagnosticOfApi = (synth: any) =>
    resourcesOf(synth, "azurerm_monitor_diagnostic_setting")["waf-diagnostic-setting-plain-https-appgw"];

  describe("dev with the token at build stage 3", () => {
    let result: { synth: any; warnings: string[] };
    beforeAll(() => {
      result = synthStack(TOKEN, "3");
    }, 120000);

    test("the API gateway is WAF_v2 with a policy in Prevention mode, and the two rules are there", () => {
      expect(gatewayOf(result.synth).sku).toMatchObject({ name: "WAF_v2", tier: "WAF_v2" });
      expect(policyOfApi(result.synth).policy_settings).toMatchObject({ mode: "Prevention", enabled: true });
      expect(policyOfApi(result.synth).custom_rules).toEqual(EXPECTED_RULES);
      expect(result.warnings.filter((w) => w.includes('"plain-https-appgw"'))).toEqual([]);
    });

    test("the WAF log goes to the Log Analytics workspace of azureMonitorConfig", () => {
      const diagnostic = diagnosticOfApi(result.synth);
      expect(diagnostic.enabled_log).toEqual([{ category: "ApplicationGatewayFirewallLog" }]);
      expect(diagnostic.log_analytics_destination_type).toBe("Dedicated");
      expect(diagnostic.log_analytics_workspace_id).toContain("${azurerm_log_analytics_workspace.");
      expect(diagnostic.metric).toBeUndefined();
    });

    test("the availability test of /readyz is still created (its path is exempt)", () => {
      const [test] = Object.values(resourcesOf(result.synth, "azurerm_application_insights_standard_web_test")) as any[];
      expect(test.request.url).toMatch(/^https:\/\/.+\/readyz$/);
    });

    test("the frontend gateways get no WAF policy and no WAF log", () => {
      const frontend = synthCase({ name: "azureoriginverify-frontend", overrides: { ...FEATURE_SETS.allOn } }, "frontend");
      expect(resourcesOf(frontend, "azurerm_web_application_firewall_policy")).toEqual({});
      expect(JSON.stringify(resourcesOf(frontend, "azurerm_monitor_diagnostic_setting"))).not.toContain(
        "ApplicationGatewayFirewallLog",
      );
      expect(JSON.stringify(frontend)).not.toContain(HEADER);
    }, 120000);
  });

  test("without the token: no custom rule, the WAF and the WAF log stay as configured", () => {
    const { synth, warnings } = synthStack(undefined, "3");
    expect(policyOfApi(synth).custom_rules).toBeUndefined();
    expect(gatewayOf(synth).sku).toMatchObject({ name: "WAF_v2" });
    expect(diagnosticOfApi(synth).enabled_log).toEqual([{ category: "ApplicationGatewayFirewallLog" }]);
    expect(warnings.filter((w) => w.includes('"plain-https-appgw"'))).toEqual([]);
    expect(JSON.stringify(synth)).not.toContain(HEADER);
  }, 120000);

  test("Standard_v2 (stg and prod): no WAF policy, no WAF log, and a warning that only the API checks", () => {
    const apiGateway = azureAppGwConfigs.find((c) => c.name === "plain-https-appgw")!;
    apiGateway.sku = { name: "Standard_v2", tier: "Standard_v2", capacity: 1 };
    const { synth, warnings } = synthStack(TOKEN, "3");
    expect(gatewayOf(synth).sku).toMatchObject({ name: "Standard_v2", tier: "Standard_v2" });
    expect(gatewayOf(synth).firewall_policy_id).toBeUndefined();
    expect(policyOfApi(synth)).toBeUndefined();
    expect(diagnosticOfApi(synth)).toBeUndefined();
    expect(warnings.filter((w) => w.includes('"plain-https-appgw"'))).toEqual([
      expect.stringContaining('uses sku Standard_v2, which does not check the X-Origin-Verify header'),
    ]);
  }, 120000);

  test("WAF_v2 in Detection mode: a warning that the custom rules only log", () => {
    const apiGateway = azureAppGwConfigs.find((c) => c.name === "plain-https-appgw")!;
    apiGateway.wafConfig = { ...apiGateway.wafConfig!, firewallMode: "Detection" };
    const { synth, warnings } = synthStack(TOKEN, "3");
    expect(policyOfApi(synth).policy_settings).toMatchObject({ mode: "Detection" });
    expect(policyOfApi(synth).custom_rules).toEqual(EXPECTED_RULES);
    expect(warnings.filter((w) => w.includes('"plain-https-appgw"'))).toEqual([
      expect.stringContaining("is in Detection mode"),
    ]);
  }, 120000);

  test("the exempt paths are the list of the API's own check (FEAT-09 §4)", () => {
    expect(apiContainerConfig.originVerify.exemptPaths).toEqual(EXEMPT_PATHS);
  });
});
