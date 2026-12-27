import { Lb } from "@cdktn/provider-aws/lib/lb";
import { LbListener } from "@cdktn/provider-aws/lib/lb-listener";
import { LbListenerRule } from "@cdktn/provider-aws/lib/lb-listener-rule";
import { LbTargetGroup } from "@cdktn/provider-aws/lib/lb-target-group";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Construct } from "constructs";
import { idPart } from "../../utils/naming";

/**
 * Security policy of every HTTPS listener unless the listener sets sslPolicy.
 * TLS 1.2 and 1.3 (AWS's current recommendation).
 */
export const ALB_DEFAULT_SSL_POLICY = "ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09";

/**
 * Configuration for ALB Actions (forward, fixed-response, redirect)
 */
export interface AlbActionConfig {
  type: "forward" | "fixed-response" | "redirect";
  targetGroupName?: string;
  fixedResponse?: {
    contentType: string;
    messageBody: string;
    statusCode: string;
  };
  redirect?: {
    port?: string;
    protocol?: string;
    statusCode: string;
    path?: string;
    query?: string;
  };
}

/**
 * Configuration for Listener Rule Conditions
 */
export interface AlbRuleConditionConfig {
  pathPatterns?: string[];
  hostHeaders?: string[];
  httpHeaders?: { name: string; values: string[] }[];
}

/**
 * Configuration for Listener Rules
 */
export interface AlbRuleConfig {
  priority: number;
  conditions: AlbRuleConditionConfig;
  action: AlbActionConfig;
}

/**
 * Configuration for Target Groups
 */
export interface AlbTargetGroupConfig {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  name: string;
  port: number;
  protocol: string;
  targetType: string; // Passed as a string (e.g., "ip", "instance")
  healthCheckPath: string;
}

/**
 * Configuration for the Listener
 */
export interface AlbListenerConfig {
  /**
   * Construct ID key (Terraform address). Additional listeners only. Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  name?: string; // Logical name for identifying the listener (e.g., "production-listener", "test-listener")
  port: number;
  protocol: string;
  sslPolicy?: string;
  certificateArn?: string;
  defaultAction: AlbActionConfig;
}

export interface AlbConfig {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  name: string;
  internal: boolean;
  securityGroupIds: string[]; // Resolved IDs are passed here
  subnetIds: string[]; // Resolved IDs are passed here
  listenerConfig: AlbListenerConfig;
  additionalListeners?: AlbListenerConfig[]; // Optional additional listeners (e.g., HTTP redirect)
  targetGroups: AlbTargetGroupConfig[];
  listenerRules: AlbRuleConfig[];
  /**
   * Header that every request to the primary listener must carry (FEAT-09 §2).
   * Without it the primary listener answers 403 itself: its default action is
   * a fixed response, and the priority-1 rule of the forward action matches
   * the header instead of every path. config.listenerRules of the primary
   * listener get the header condition too. Unset: no check.
   */
  requiredHeader?: { name: string; value: string };
  tags?: { [key: string]: string };
}

/** Answer of the primary listener to a request without the required header (the API's own 403 body) */
const FORBIDDEN_RESPONSE: NonNullable<AlbActionConfig["fixedResponse"]> = {
  contentType: "application/json",
  messageBody: '{"status":"forbidden"}',
  statusCode: "403",
};

/**
 * Helper to build ALB Action blocks for both Listeners and Rules
 */
function buildAction(
  actionConfig: AlbActionConfig,
  targetGroups: Record<string, LbTargetGroup>,
) {
  if (actionConfig.type === "forward") {
    return {
      type: "forward",
      targetGroupArn: targetGroups[actionConfig.targetGroupName!].arn,
    };
  } else if (actionConfig.type === "fixed-response") {
    return {
      type: "fixed-response",
      fixedResponse: actionConfig.fixedResponse,
    };
  } else if (actionConfig.type === "redirect") {
    return {
      type: "redirect",
      redirect: actionConfig.redirect,
    };
  }
  throw new Error(`Unsupported action type: ${actionConfig.type}`);
}

export function createAwsAlbResources(
  scope: Construct,
  provider: AwsProvider,
  config: AlbConfig,
  vpcId: string,
) {
  // 1. Create Load Balancer
  const alb = new Lb(scope, `alb-${config.key ?? config.name}`, {
    provider,
    name: config.name,
    internal: config.internal,
    loadBalancerType: "application",
    securityGroups: config.securityGroupIds,
    subnets: config.subnetIds,
    tags: config.tags,
  });

  // 2. Create Target Groups
  const targetGroups: Record<string, LbTargetGroup> = {};
  config.targetGroups.forEach((tg) => {
    targetGroups[tg.name] = new LbTargetGroup(scope, `tg-${tg.key ?? tg.name}`, {
      provider,
      name: tg.name,
      port: tg.port,
      protocol: tg.protocol,
      targetType: tg.targetType,
      vpcId: vpcId,
      healthCheck: { path: tg.healthCheckPath },
      tags: config.tags,
    });
  });

  // 3. Create primary Listener
  const primaryListenerName = config.listenerConfig.name ?? "primary";
  const requiredHeader = config.requiredHeader;
  if (requiredHeader && config.listenerConfig.defaultAction.type !== "forward") {
    throw new Error(
      `ALB "${config.name}": requiredHeader needs the forward default action of the primary listener ` +
        `(src/config/shared/aws/albs.ts), not "${config.listenerConfig.defaultAction.type}".`,
    );
  }
  const listener = new LbListener(scope, `listener-${config.key ?? config.name}`, {
    provider,
    loadBalancerArn: alb.arn,
    port: config.listenerConfig.port,
    protocol: config.listenerConfig.protocol,
    sslPolicy:
      config.listenerConfig.protocol === "HTTPS"
        ? config.listenerConfig.sslPolicy || ALB_DEFAULT_SSL_POLICY
        : undefined,
    certificateArn: config.listenerConfig.certificateArn,
    defaultAction: requiredHeader
      ? [{ type: "fixed-response", fixedResponse: FORBIDDEN_RESPONSE }]
      : [buildAction(config.listenerConfig.defaultAction, targetGroups)],
  });

  // 3b. Create additional Listeners (e.g., HTTP redirect listener, test listener for Blue/Green)
  // All listeners are stored in a Record keyed by their logical name for easy lookup
  const listeners: Record<string, LbListener> = {
    [primaryListenerName]: listener,
  };

  // Track each listener's defaultAction config for rule creation below
  const listenerActionConfigs: Record<string, AlbActionConfig> = {
    [primaryListenerName]: config.listenerConfig.defaultAction,
  };

  if (config.additionalListeners) {
    config.additionalListeners.forEach((listenerConfig, index) => {
      const listenerName = listenerConfig.name ?? `additional-${index}`;
      const additionalListener = new LbListener(
        scope,
        `listener-${config.key ?? config.name}-additional-${idPart(listenerConfig.key ?? listenerName)}`,
        {
          provider,
          loadBalancerArn: alb.arn,
          port: listenerConfig.port,
          protocol: listenerConfig.protocol,
          sslPolicy:
            listenerConfig.protocol === "HTTPS"
              ? listenerConfig.sslPolicy || ALB_DEFAULT_SSL_POLICY
              : undefined,
          certificateArn: listenerConfig.certificateArn,
          defaultAction: [
            buildAction(listenerConfig.defaultAction, targetGroups),
          ],
        },
      );
      listeners[listenerName] = additionalListener;
      listenerActionConfigs[listenerName] = listenerConfig.defaultAction;
    });
  }

  // 3c. Create a catch-all Listener Rule for each named "forward" listener.
  // ECS Native Blue/Green advancedConfiguration.productionListenerRule / testListenerRule
  // requires a Listener Rule ARN (not a Listener ARN). We create a priority-1 rule that
  // matches all traffic ("/*") so it can be referenced by ECS during Blue/Green deployments.
  // With requiredHeader, the primary listener's rule matches the header instead.
  const namedListenerRules: Record<string, LbListenerRule> = {};
  Object.entries(listeners).forEach(([name, lsnr]) => {
    const actionConfig = listenerActionConfigs[name];
    // Only create rules for forward actions (redirect/fixed-response listeners don't need it)
    if (actionConfig?.type === "forward") {
      const headerCheck = requiredHeader && name === primaryListenerName;
      const rule = new LbListenerRule(
        scope,
        `default-rule-${config.key ?? config.name}-${name}`,
        {
          provider,
          listenerArn: lsnr.arn,
          priority: 1,
          action: [buildAction(actionConfig, targetGroups)],
          condition: headerCheck
            ? [
                {
                  httpHeader: {
                    httpHeaderName: requiredHeader.name,
                    values: [requiredHeader.value],
                  },
                },
              ]
            : [{ pathPattern: { values: ["/*"] } }],
        },
      );
      // ECS Blue/Green moves the traffic by rewriting this rule's action
      // (target groups and weights): Terraform keeps the action it created,
      // otherwise each deploy would send the traffic back to the first
      // target group, which may have no tasks.
      rule.addOverride("lifecycle", { ignore_changes: ["action"] });
      namedListenerRules[name] = rule;
    }
  });

  // 4. Create additional Listener Rules from config
  config.listenerRules.forEach((rule) => {
    const conditions: any[] = [];
    if (rule.conditions.pathPatterns) {
      conditions.push({
        pathPattern: { values: rule.conditions.pathPatterns },
      });
    }
    if (rule.conditions.hostHeaders) {
      conditions.push({ hostHeader: { values: rule.conditions.hostHeaders } });
    }
    if (rule.conditions.httpHeaders) {
      rule.conditions.httpHeaders.forEach((h) => {
        conditions.push({
          httpHeader: { httpHeaderName: h.name, values: h.values },
        });
      });
    }
    // The primary listener's rules must check the header too (requiredHeader)
    if (requiredHeader) {
      conditions.push({
        httpHeader: { httpHeaderName: requiredHeader.name, values: [requiredHeader.value] },
      });
    }

    new LbListenerRule(scope, `rule-${config.key ?? config.name}-${rule.priority}`, {
      provider,
      listenerArn: listener.arn,
      priority: rule.priority,
      action: [buildAction(rule.action, targetGroups)],
      condition: conditions,
    });
  });

  return { alb, targetGroups, listener, listeners, namedListenerRules };
}
