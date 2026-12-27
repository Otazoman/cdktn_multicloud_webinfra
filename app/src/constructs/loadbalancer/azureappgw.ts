import { ApplicationGateway } from "@cdktn/provider-azurerm/lib/application-gateway";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { PublicIp } from "@cdktn/provider-azurerm/lib/public-ip";
import { WebApplicationFirewallPolicy } from "@cdktn/provider-azurerm/lib/web-application-firewall-policy";
import { MonitorDiagnosticSetting } from "@cdktn/provider-azurerm/lib/monitor-diagnostic-setting";
import { Construct } from "constructs";
import { resourceName } from "../../utils/naming";
import * as fs from "fs";

/**
 * Listener configuration for different ports/protocols
 */

/**
 * Certificate of a listener: a PFX (`data`: file path or base64, with
 * `password`), or a Key Vault secret ID read with the gateway's identity
 * (without a version: the gateway picks up new versions).
 */
export type AzureAppGwSslCertificate =
  | { name: string; data: string; password: string }
  | { name: string; keyVaultSecretId: string };

export interface AzureAppGwListenerConfig {
  name: string;
  /** Sub-resource names. Default: <project>-azure-appgw-<kind>-<gateway>-<listener> */
  names?: {
    listener?: string;
    rule?: string;
    redirect?: string;
    urlPathMap?: string;
  };
  port: number;
  protocol: "Http" | "Https";
  defaultBackendName?: string;
  sslCertificateName?: string;
  redirectToListener?: string;
  /**
   * Host names the listener accepts (multi-site listeners, Host header).
   * Default: every host name
   */
  hostNames?: string[];
  /** Path rules of this listener only (default: the gateway's pathRules) */
  pathRules?: AzureAppGwPathRule[];
  /**
   * Rewrite rule set of the listener's default route (the requests that no
   * path rule takes): the routing rule without path rules, the URL path map's
   * default with them. Not for a redirect listener.
   */
  rewriteRuleSetName?: string;
}

/**
 * Backend pool and settings configuration
 */
export interface AzureAppGwBackendConfig {
  name: string;
  /** Sub-resource names. Default: <project>-azure-appgw-<pool|setting|probe>-<backend> */
  names?: { pool?: string; setting?: string; probe?: string };
  port: number;
  protocol: "Http" | "Https";
  requestTimeout: number;
  hostName?: string;
  targetFqdns?: string[];
  pickHostNameFromBackendAddress?: boolean;
  /**
   * Health probe of the backend (default: none). Its host is `hostName`
   * (pickHostNameFromBackendHttpSettings is false), so `hostName` is required.
   */
  probe?: {
    path: string;
    interval: number;
    timeout: number;
    unhealthyThreshold: number;
  };
}

/**
 * URL Path map rule for Path-based routing
 */
export interface AzureAppGwPathRule {
  name: string;
  paths: string[];
  backendName: string;
  /** Rewrite rule set applied to the matching requests (rewriteRuleSets) */
  rewriteRuleSetName?: string;
}

/** Rewrite rule set that sets request headers and/or response headers (fixed values) */
export interface AzureAppGwRewriteRuleSet {
  name: string;
  requestHeaders: { name: string; value: string }[];
  /** Response headers set on the answers (responseHeaderConfiguration); default: none */
  responseHeaders?: { name: string; value: string }[];
}

/**
 * Custom WAF Rule definition
 */
export interface AzureWafCustomRule {
  name: string;
  priority: number;
  ruleType: "MatchRule" | "RateLimitRule";
  action: "Allow" | "Block" | "Log";
  /** RateLimitRule only (FEAT-11): length of the window and requests allowed in it */
  rateLimitDuration?: "OneMin" | "FiveMins";
  rateLimitThreshold?: number;
  /** RateLimitRule only: what the requests are counted by (ClientAddrXFFHeader: the X-Forwarded-For address) */
  groupRateLimitBy?: "ClientAddr" | "ClientAddrXFFHeader" | "GeoLocation" | "None";
  matchConditions: {
    /** selector: the header name for RequestHeaders (other variables: none) */
    matchVariables: { variableName: string; selector?: string }[];
    operator: string;
    negationCondition?: boolean;
    /** Transforms applied before the match (e.g. Lowercase). Default: none */
    transforms?: string[];
    /** Omitted for the operator Any */
    matchValues?: string[];
  }[];
}

/**
 * FEAT-09 §2, §7: header every request must carry (X-Origin-Verify). The
 * gateway answers 403 itself without it (or with another value), except the
 * exempt paths (GET answers of the API, src/config/shared/apicontainer.ts).
 * Needs a WAF_v2 gateway with wafConfig: the rules go into its WAF policy.
 */
export interface AzureAppGwRequiredHeader {
  name: string;
  value: string;
  exemptPaths: string[];
}

/**
 * Main configuration for Azure Application Gateway
 */
export interface AzureAppGwConfig {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  name: string;
  /** Resource / sub-resource names. Default: <project>-azure-appgw-<kind>-<gateway> */
  names?: {
    publicIp?: string;
    wafPolicy?: string;
    gatewayIpConfiguration?: string;
    frontendIpConfiguration?: string;
    /** Frontend port name per port number */
    frontendPorts?: Record<number, string>;
    wafDiagnosticSetting?: string;
  };
  location: string;
  resourceGroupName: string;
  /**
   * Predefined TLS security policy of the gateway. Default: by SKU
   * (AZURE_SSL_POLICY_BASIC for Basic, AZURE_SSL_POLICY_V2 otherwise).
   */
  sslPolicyName?: string;
  build: boolean;
  useAutoscale: boolean;
  sku: {
    /** Basic: v2-based preview SKU with a fixed capacity (no autoscale, no WAF) */
    name: "Standard_v2" | "WAF_v2" | "Basic";
    tier: "Standard_v2" | "WAF_v2" | "Basic";
    capacity?: number;
    minCapacity?: number;
    maxCapacity?: number;
  };
  enableHttp2?: boolean;
  enableFips?: boolean;
  subnetId: string;
  listeners: AzureAppGwListenerConfig[];
  backends: AzureAppGwBackendConfig[];
  pathRules?: AzureAppGwPathRule[];
  rewriteRuleSets?: AzureAppGwRewriteRuleSet[];
  wafConfig?: {
    enabled: boolean;
    firewallMode: "Detection" | "Prevention";
    ruleSetType?: "OWASP" | "Microsoft_DefaultRuleSet";
    ruleSetVersion?: "3.2" | "2.2";
    /**
     * Managed rules to turn off (false positives): rule IDs per rule group,
     * with the names of the rule set above. Default: none
     */
    disabledRules?: Record<string, string[]>;
    /** Policy settings (WAF policy policySettings), passed on only when set */
    requestBodyCheck?: boolean;
    maxRequestBodySizeInKb?: number;
    requestBodyInspectLimitInKb?: number;
    fileUploadLimitInMb?: number;
  };
  /**
   * Header every request must carry (FEAT-09 §2). Needs sku WAF_v2 and
   * wafConfig. Unset: no check. Its two Block rules use the priorities 1 and 2
   * and the names OriginHeaderMissing and OriginHeaderWrong.
   */
  requiredHeader?: AzureAppGwRequiredHeader;
  wafCustomRules?: AzureWafCustomRule[];
  /**
   * Log Analytics workspace of the WAF log: creates a diagnostic setting that
   * sends only the category ApplicationGatewayFirewallLog (table AGWFirewallLogs).
   * Needs WAF_v2. Unset: no diagnostic setting.
   */
  wafLogWorkspaceId?: string;
  sslCertificates?: AzureAppGwSslCertificate[];
  /** User-assigned identities of the gateway (Key Vault certificates) */
  identityIds?: string[];
  tags?: { [key: string]: string };
}

/** Predefined TLS policy for Standard_v2 and WAF_v2 gateways (TLS 1.2 and 1.3) */
export const AZURE_SSL_POLICY_V2 = "AppGwSslPolicy20220101";
/** Predefined TLS policy for the Basic SKU (TLS 1.2; the 2022 policies need Standard_v2 or WAF_v2) */
export const AZURE_SSL_POLICY_BASIC = "AppGwSslPolicy20170401S";
/** Managed rule set of the WAF policy when wafConfig does not set one (Microsoft DRS 2.2) */
export const DEFAULT_WAF_RULE_SET_TYPE = "Microsoft_DefaultRuleSet";
export const DEFAULT_WAF_RULE_SET_VERSION = "2.2";

/**
 * Construct to create Azure Application Gateway with Multi-Listener and Custom WAF Policy support
 */
export function createAzureAppGwResources(
  scope: Construct,
  provider: AzurermProvider,
  config: AzureAppGwConfig,
) {
  const names = appGwNames(config);
  const pathRulesOf = (l: AzureAppGwListenerConfig): AzureAppGwPathRule[] =>
    l.pathRules ?? config.pathRules ?? [];

  // 1. Public IP creation (Standard SKU is mandatory for v2)
  const publicIp = new PublicIp(scope, `pip-${config.key ?? config.name}`, {
    provider,
    name: names.publicIp,
    location: config.location,
    resourceGroupName: config.resourceGroupName,
    allocationMethod: "Static",
    sku: "Standard",
    tags: config.tags,
  });

  // 2. Create WAF Policy if SKU is WAF_v2
  // Custom rules must be defined in a WebApplicationFirewallPolicy resource, not inside ApplicationGateway
  let wafPolicyId: string | undefined = undefined;

  if (config.requiredHeader && (config.sku.name !== "WAF_v2" || !config.wafConfig)) {
    throw new Error(
      `Application Gateway "${config.name}": requiredHeader needs sku WAF_v2 and wafConfig ` +
        `(its rules go into the WAF policy; src/config/shared/azure/applicationgateways.ts).`,
    );
  }
  const customRules: AzureWafCustomRule[] = [
    ...(config.requiredHeader ? originHeaderRules(config.requiredHeader) : []),
    ...(config.wafCustomRules ?? []),
  ];
  if (config.requiredHeader) {
    const clash = (config.wafCustomRules ?? []).find(
      (rule) => ORIGIN_HEADER_RULE_NAMES.includes(rule.name) || ORIGIN_HEADER_PRIORITIES.includes(rule.priority),
    );
    if (clash) {
      throw new Error(
        `Application Gateway "${config.name}": WAF custom rule "${clash.name}" (priority ${clash.priority}) ` +
          `collides with the requiredHeader rules (${ORIGIN_HEADER_RULE_NAMES.join(", ")}; priorities 1 and 2).`,
      );
    }
  }
  // Every custom rule needs its own name and priority (the requiredHeader rules included)
  const ruleNames = customRules.map((rule) => rule.name);
  const rulePriorities = customRules.map((rule) => rule.priority);
  const duplicate = customRules.find(
    (rule, i) => ruleNames.indexOf(rule.name) !== i || rulePriorities.indexOf(rule.priority) !== i,
  );
  if (duplicate) {
    throw new Error(
      `Application Gateway "${config.name}": WAF custom rule "${duplicate.name}" (priority ${duplicate.priority}) ` +
        "has the name or priority of another custom rule (src/config/shared/azure/applicationgateways.ts, src/stacks/backend/clouds/azure/waf.ts).",
    );
  }

  if (config.sku.name === "WAF_v2" && config.wafConfig) {
    const wafPolicy = new WebApplicationFirewallPolicy(
      scope,
      `waf-policy-${config.key ?? config.name}`,
      {
        provider,
        name: names.wafPolicy,
        location: config.location,
        resourceGroupName: config.resourceGroupName,
        policySettings: {
          enabled: config.wafConfig.enabled,
          mode: config.wafConfig.firewallMode,
          requestBodyCheck: config.wafConfig.requestBodyCheck,
          maxRequestBodySizeInKb: config.wafConfig.maxRequestBodySizeInKb,
          requestBodyInspectLimitInKb: config.wafConfig.requestBodyInspectLimitInKb,
          fileUploadLimitInMb: config.wafConfig.fileUploadLimitInMb,
        },
        managedRules: {
          managedRuleSet: [
            {
              type: config.wafConfig.ruleSetType ?? DEFAULT_WAF_RULE_SET_TYPE,
              version: config.wafConfig.ruleSetVersion ?? DEFAULT_WAF_RULE_SET_VERSION,
              ruleGroupOverride: disabledRuleOverrides(config),
            },
          ],
        },
        customRules: customRules.length > 0 ? customRules.map((rule) => ({
          name: rule.name,
          priority: rule.priority,
          ruleType: rule.ruleType,
          action: rule.action,
          rateLimitDuration: rule.rateLimitDuration,
          rateLimitThreshold: rule.rateLimitThreshold,
          groupRateLimitBy: rule.groupRateLimitBy,
          matchConditions: rule.matchConditions.map((mc) => ({
            matchVariables: mc.matchVariables,
            operator: mc.operator,
            negationCondition: mc.negationCondition ?? false,
            transforms: mc.transforms,
            matchValues: mc.matchValues,
          })),
        })) : undefined,
        tags: config.tags,
      },
    );
    wafPolicyId = wafPolicy.id;
  }

  const frontendIpConfigName = names.frontendIpConfiguration;

  // 3. Define Application Gateway
  const appGw = new ApplicationGateway(scope, `appgw-${config.key ?? config.name}`, {
    provider,
    name: config.name,
    location: config.location,
    resourceGroupName: config.resourceGroupName,
    fipsEnabled: config.enableFips,
    http2Enabled: config.enableHttp2,
    tags: config.tags,

    // TLS 1.2 minimum (the 2022 policy needs Standard_v2 or WAF_v2; Basic has its own)
    sslPolicy: {
      policyType: "Predefined",
      policyName:
        config.sslPolicyName ??
        (config.sku.name === "Basic" ? AZURE_SSL_POLICY_BASIC : AZURE_SSL_POLICY_V2),
    },

    // Link the external WAF Policy
    firewallPolicyId: wafPolicyId,

    sku: {
      name: config.sku.name,
      tier: config.sku.tier,
      capacity: config.useAutoscale ? undefined : config.sku.capacity,
    },

    autoscaleConfiguration: config.useAutoscale
      ? {
          minCapacity: config.sku.minCapacity ?? 1,
          maxCapacity: config.sku.maxCapacity ?? 3,
        }
      : undefined,

    // When using firewallPolicyId, the inline wafConfiguration block should be undefined
    wafConfiguration: undefined,

    gatewayIpConfiguration: [
      {
        name: names.gatewayIpConfiguration,
        subnetId: config.subnetId,
      },
    ],

    frontendPort: uniqueListenerPorts(config.listeners).map((port) => ({
      name: names.frontendPort(port),
      port,
    })),

    frontendIpConfiguration: [
      {
        name: frontendIpConfigName,
        publicIpAddressId: publicIp.id,
      },
    ],

    backendAddressPool: config.backends.map((be) => ({
      name: names.pool(be.name),
      fqdns: be.targetFqdns,
    })),

    backendHttpSettings: config.backends.map((be) => ({
      name: names.setting(be.name),
      cookieBasedAffinity: "Disabled",
      port: be.port,
      protocol: be.protocol,
      requestTimeout: be.requestTimeout,
      hostName: be.pickHostNameFromBackendAddress
        ? undefined
        : be.hostName ?? publicIp.ipAddress,
      probeName: be.probe ? names.probe(be.name) : undefined,
      pickHostNameFromBackendAddress:
        be.pickHostNameFromBackendAddress ?? false,
    })),

    probe: config.backends.some((be) => be.probe)
      ? config.backends
          .filter((be) => be.probe)
          .map((be) => {
            if (!be.hostName) {
              throw new Error(
                `Application Gateway "${config.name}": backend "${be.name}" has a probe, which needs hostName`,
              );
            }
            return {
              name: names.probe(be.name),
              protocol: be.protocol,
              host: be.hostName,
              path: be.probe!.path,
              interval: be.probe!.interval,
              timeout: be.probe!.timeout,
              unhealthyThreshold: be.probe!.unhealthyThreshold,
              pickHostNameFromBackendHttpSettings: false,
            };
          })
      : undefined,

    //  SSL Certificates
    sslCertificate: config.sslCertificates?.map((cert) => {
      if ("keyVaultSecretId" in cert) {
        return { name: cert.name, keyVaultSecretId: cert.keyVaultSecretId };
      }
      let base64Data: string;
      if (fs.existsSync(cert.data)) {
        const fileBuffer = fs.readFileSync(cert.data);
        base64Data = fileBuffer.toString("base64");
      } else {
        base64Data = cert.data;
      }
      return {
        name: cert.name,
        data: base64Data,
        password: cert.password,
      };
    }),

    identity: config.identityIds?.length
      ? { type: "UserAssigned", identityIds: config.identityIds }
      : undefined,

    httpListener: config.listeners.map((l) => ({
      name: names.listener(l.name),
      frontendIpConfigurationName: frontendIpConfigName,
      frontendPortName: names.frontendPort(l.port),
      protocol: l.protocol,
      sslCertificateName:
        l.protocol === "Https" ? l.sslCertificateName : undefined,
      hostNames: l.hostNames,
    })),

    // Redirect Configurations
    redirectConfiguration: config.listeners
      .filter((l) => l.redirectToListener)
      .map((l) => ({
        name: names.redirect(l),
        redirectType: "Permanent",
        targetListenerName: names.listener(l.redirectToListener!),
        includePath: true,
        includeQueryString: true,
      })),

    // --- Request Routing Rules ---
    rewriteRuleSet: config.rewriteRuleSets?.map((set) => ({
      name: set.name,
      rewriteRule: [
        {
          name: `${set.name}-headers`,
          ruleSequence: 100,
          requestHeaderConfiguration:
            set.requestHeaders.length > 0
              ? set.requestHeaders.map((h) => ({
                  headerName: h.name,
                  headerValue: h.value,
                }))
              : undefined,
          responseHeaderConfiguration: set.responseHeaders?.length
            ? set.responseHeaders.map((h) => ({
                headerName: h.name,
                headerValue: h.value,
              }))
            : undefined,
        },
      ],
    })),

    requestRoutingRule: config.listeners.map((l, index) => {
      const hasPathRules = pathRulesOf(l).length > 0;
      const isRedirect = !!l.redirectToListener;

      return {
        name: names.rule(l),
        ruleType: hasPathRules && !isRedirect ? "PathBasedRouting" : "Basic",
        httpListenerName: names.listener(l.name),
        priority: 10 + index,

        redirectConfigurationName: isRedirect ? names.redirect(l) : undefined,

        urlPathMapName:
          !isRedirect && hasPathRules ? names.urlPathMap(l) : undefined,
        rewriteRuleSetName:
          !isRedirect && !hasPathRules ? l.rewriteRuleSetName : undefined,
        backendAddressPoolName:
          !isRedirect && !hasPathRules
            ? names.pool(l.defaultBackendName!)
            : undefined,
        backendHttpSettingsName:
          !isRedirect && !hasPathRules
            ? names.setting(l.defaultBackendName!)
            : undefined,
      };
    }),

    // Every listener with path rules (the gateway's apply to all of them)
    urlPathMap: config.listeners
      .filter((l) => pathRulesOf(l).length > 0)
      .map((l) => ({
            name: names.urlPathMap(l),
            // Default backend from listener config if no path matches
            defaultBackendAddressPoolName: names.pool(l.defaultBackendName!),
            defaultBackendHttpSettingsName: names.setting(
              l.defaultBackendName!,
            ),
            defaultRewriteRuleSetName: l.rewriteRuleSetName,
            pathRule: pathRulesOf(l).map((rule) => ({
              name: rule.name,
              paths: rule.paths,
              backendAddressPoolName: names.pool(rule.backendName),
              backendHttpSettingsName: names.setting(rule.backendName),
              rewriteRuleSetName: rule.rewriteRuleSetName,
            })),
          })),
  });

  // 4. WAF log of the gateway (FEAT-09 §7): one diagnostic setting, WAF log only
  if (config.wafLogWorkspaceId) {
    new MonitorDiagnosticSetting(scope, `waf-diagnostic-setting-${config.key ?? config.name}`, {
      provider,
      name: names.wafDiagnosticSetting,
      targetResourceId: appGw.id,
      logAnalyticsWorkspaceId: config.wafLogWorkspaceId,
      logAnalyticsDestinationType: "Dedicated",
      enabledLog: [{ category: "ApplicationGatewayFirewallLog" }],
    });
  }

  return { appGw, publicIp };
}

/** Overrides that turn off wafConfig.disabledRules (undefined: none) */
function disabledRuleOverrides(config: AzureAppGwConfig) {
  const groups = Object.entries(config.wafConfig?.disabledRules ?? {}).filter(([, ids]) => ids.length > 0);
  for (const [group, ids] of groups) {
    const bad = ids.find((id, i) => !/^\d+$/.test(id) || ids.indexOf(id) !== i);
    if (bad !== undefined) {
      throw new Error(
        `Application Gateway "${config.name}": wafConfig.disabledRules["${group}"] has "${bad}"; ` +
          "write each rule ID once, digits only (src/config/shared/azure/applicationgateways.ts).",
      );
    }
  }
  return groups.length > 0
    ? groups.map(([ruleGroupName, ids]) => ({
        ruleGroupName,
        rule: ids.map((id) => ({ id, enabled: false })),
      }))
    : undefined;
}

/** Names of the two Block rules that check the header (FEAT-09 §7) */
const ORIGIN_HEADER_RULE_NAMES = ["OriginHeaderMissing", "OriginHeaderWrong"];
const ORIGIN_HEADER_PRIORITIES = [1, 2];

/**
 * The two Block rules that answer 403 without the header (FEAT-09 §2, §7).
 * Two rules, because Microsoft does not document whether a negated Equal
 * matches a missing header: the first rule matches a missing header (negated Any), the
 * second a header with another value (negated Equal). Both need the path not
 * to be an exempt path (negated Equal on RequestUri). No Allow rule: an Allow
 * would skip the managed rules.
 */
function originHeaderRules(requiredHeader: AzureAppGwRequiredHeader): AzureWafCustomRule[] {
  const notExemptPath = {
    matchVariables: [{ variableName: "RequestUri" }],
    operator: "Equal",
    negationCondition: true,
    matchValues: requiredHeader.exemptPaths,
  };
  const header = { variableName: "RequestHeaders", selector: requiredHeader.name };
  return [
    {
      name: ORIGIN_HEADER_RULE_NAMES[0],
      priority: ORIGIN_HEADER_PRIORITIES[0],
      ruleType: "MatchRule",
      action: "Block",
      matchConditions: [
        { matchVariables: [header], operator: "Any", negationCondition: true },
        notExemptPath,
      ],
    },
    {
      name: ORIGIN_HEADER_RULE_NAMES[1],
      priority: ORIGIN_HEADER_PRIORITIES[1],
      ruleType: "MatchRule",
      action: "Block",
      matchConditions: [
        {
          matchVariables: [header],
          operator: "Equal",
          negationCondition: true,
          matchValues: [requiredHeader.value],
        },
        notExemptPath,
      ],
    },
  ];
}

/**
 * Names of the gateway's resources and sub-resources, from config (or the
 * default name). Sub-resources reference each other through these functions
 * (by listener / backend key), so renaming one keeps references consistent.
 */
function appGwNames(config: AzureAppGwConfig) {
  const gw = config.name;
  const name = (value: string | undefined, kind: string, key: string) =>
    resourceName(value, "azure", `appgw-${kind}`, key);
  const listenerOf = (key: string) =>
    config.listeners.find((l) => l.name === key);
  const backendOf = (key: string) =>
    config.backends.find((b) => b.name === key);

  return {
    publicIp: name(config.names?.publicIp, "pip", gw),
    wafPolicy: name(config.names?.wafPolicy, "waf-policy", gw),
    wafDiagnosticSetting: name(config.names?.wafDiagnosticSetting, "diagnostic-setting", gw),
    gatewayIpConfiguration: name(
      config.names?.gatewayIpConfiguration,
      "gw-ip-config",
      gw,
    ),
    frontendIpConfiguration: name(
      config.names?.frontendIpConfiguration,
      "feip",
      gw,
    ),
    frontendPort: (port: number) =>
      name(config.names?.frontendPorts?.[port], "port", `${gw}-${port}`),
    listener: (key: string) =>
      name(listenerOf(key)?.names?.listener, "listener", `${gw}-${key}`),
    rule: (l: AzureAppGwListenerConfig) =>
      name(l.names?.rule, "rule", `${gw}-${l.name}`),
    redirect: (l: AzureAppGwListenerConfig) =>
      name(l.names?.redirect, "redirect", `${gw}-${l.name}`),
    urlPathMap: (l: AzureAppGwListenerConfig) =>
      name(l.names?.urlPathMap, "url-path-map", `${gw}-${l.name}`),
    pool: (key: string) => name(backendOf(key)?.names?.pool, "pool", key),
    setting: (key: string) =>
      name(backendOf(key)?.names?.setting, "setting", key),
    probe: (key: string) => name(backendOf(key)?.names?.probe, "probe", key),
  };
}

/** Port numbers of the listeners, once each (listeners on one port share a frontend port) */
function uniqueListenerPorts(listeners: AzureAppGwListenerConfig[]): number[] {
  return [...new Set(listeners.map((l) => l.port))];
}
