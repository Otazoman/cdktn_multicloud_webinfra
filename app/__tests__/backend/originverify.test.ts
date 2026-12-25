/**
 * Origin check at the AWS load balancer (FEAT-09 §2-§4): with
 * ORIGIN_VERIFY_TOKEN, the primary listener of an ALB whose albs.ts entry has
 * verifyOrigin answers 403 without the X-Origin-Verify header; its priority-1
 * rule (the ECS Blue/Green rule) matches the header. The uptime check of /readyz
 * is not created for such an ALB, since it cannot send the header.
 */
import { Testing } from "cdktn";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { createAwsAlbResources, AlbConfig } from "../../src/constructs/loadbalancer/awsalb";
import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { albConfigs } from "../../src/config/shared/aws/albs";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";

const TOKEN = "0123456789abcdef".repeat(4);
const HEADER = "X-Origin-Verify";
// As synthesized (Terraform argument names)
const FORBIDDEN = { content_type: "application/json", message_body: '{"status":"forbidden"}', status_code: "403" };

const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};
const allOn = FEATURE_SETS.allOn as { clouds: Record<string, any> };

const savedOriginVerify = apiContainerConfig.originVerify;
const savedBuild = albConfigs.map((c) => c.build);
const stageOriginal = process.env.BUILD_STAGE;

beforeAll(() => {
  // Only the plain HTTP ALB is built (the tests do not need a certificate)
  albConfigs.forEach((c) => (c.build = c.name === "plain-http-alb"));
});
afterAll(() => {
  albConfigs.forEach((c, i) => (c.build = savedBuild[i]));
  apiContainerConfig.originVerify = savedOriginVerify;
  process.env.BUILD_STAGE = stageOriginal;
});

/** The construct alone: one ALB with a primary listener, a test listener and config rules */
function synthAlb(config: Partial<AlbConfig> = {}) {
  return JSON.parse(Testing.synthScope((scope) => {
    const provider = new AwsProvider(scope, "aws", { region: "ap-northeast-1" });
    const base: AlbConfig = {
      name: "unit-alb",
      internal: false,
      securityGroupIds: ["sg-1"],
      subnetIds: ["subnet-1", "subnet-2"],
      listenerConfig: {
        name: "production-listener",
        port: 80,
        protocol: "HTTP",
        defaultAction: { type: "forward", targetGroupName: "blue" },
      },
      additionalListeners: [
        {
          name: "test-listener",
          port: 8080,
          protocol: "HTTP",
          defaultAction: { type: "forward", targetGroupName: "green" },
        },
      ],
      targetGroups: [
        { name: "blue", port: 8080, protocol: "HTTP", targetType: "ip", healthCheckPath: "/readyz" },
        { name: "green", port: 8080, protocol: "HTTP", targetType: "ip", healthCheckPath: "/readyz" },
      ],
      listenerRules: [],
      ...config,
    };
    createAwsAlbResources(scope, provider, base, "vpc-1");
  }));
}

const listeners = (synth: any) => Object.values(resourcesOf(synth, "aws_lb_listener")) as any[];

describe("ALB with requiredHeader (FEAT-09 §2)", () => {
  const required = { name: HEADER, value: TOKEN };

  test("the primary listener answers 403 by itself; the test listener forwards", () => {
    const synth = synthAlb({ requiredHeader: required });
    const [primary] = listeners(synth).filter((l) => l.port === 80);
    expect(primary.default_action).toEqual([{ type: "fixed-response", fixed_response: FORBIDDEN }]);
    const [testListener] = listeners(synth).filter((l) => l.port === 8080);
    expect(testListener.default_action[0].type).toBe("forward");
    expect(testListener.default_action[0].target_group_arn).toContain("aws_lb_target_group.tg-green");
  });

  test("the priority-1 rule of the primary listener matches the header and forwards to its target group", () => {
    const synth = synthAlb({ requiredHeader: required });
    const primaryRule = Object.entries(resourcesOf(synth, "aws_lb_listener_rule")).find(
      ([id]) => id === "default-rule-unit-alb-production-listener",
    )?.[1] as any;
    expect(primaryRule).toBeDefined();
    expect(primaryRule.priority).toBe(1);
    expect(primaryRule.condition).toEqual([{ http_header: { http_header_name: HEADER, values: [TOKEN] } }]);
    expect(primaryRule.action[0].type).toBe("forward");
    expect(primaryRule.action[0].target_group_arn).toContain("aws_lb_target_group.tg-blue");
    expect(primaryRule.lifecycle).toEqual({ ignore_changes: ["action"] });
    expect(primaryRule.listener_arn).toContain("aws_lb_listener.listener-unit-alb.arn");
  });

  test("the test listener's rule keeps the path condition", () => {
    const synth = synthAlb({ requiredHeader: required });
    const testRule = resourcesOf(synth, "aws_lb_listener_rule")["default-rule-unit-alb-test-listener"];
    expect(testRule.condition).toEqual([{ path_pattern: { values: ["/*"] } }]);
    expect(testRule.lifecycle).toEqual({ ignore_changes: ["action"] });
  });

  test("config.listenerRules of the primary listener get the header condition too", () => {
    const synth = synthAlb({
      requiredHeader: required,
      listenerRules: [
        {
          priority: 10,
          conditions: { pathPatterns: ["/admin/*"] },
          action: { type: "fixed-response", fixedResponse: { contentType: "text/plain", messageBody: "x", statusCode: "404" } },
        },
      ],
    });
    const extra = resourcesOf(synth, "aws_lb_listener_rule")["rule-unit-alb-10"];
    expect(extra.priority).toBe(10);
    expect(extra.condition).toEqual([
      { path_pattern: { values: ["/admin/*"] } },
      { http_header: { http_header_name: HEADER, values: [TOKEN] } },
    ]);
  });

  test("the primary default action must be forward", () => {
    expect(() =>
      synthAlb({
        requiredHeader: required,
        listenerConfig: {
          name: "production-listener",
          port: 80,
          protocol: "HTTP",
          defaultAction: { type: "redirect", redirect: { statusCode: "HTTP_301", port: "443", protocol: "HTTPS" } },
        },
      }),
    ).toThrow(/requiredHeader needs the forward default action/);
  });
});

describe("ALB without requiredHeader: as before", () => {
  test("the primary listener forwards and the priority-1 rule matches every path", () => {
    const synth = synthAlb();
    const [primary] = listeners(synth).filter((l) => l.port === 80);
    expect(primary.default_action[0].type).toBe("forward");
    const primaryRule = resourcesOf(synth, "aws_lb_listener_rule")["default-rule-unit-alb-production-listener"];
    expect(primaryRule.condition).toEqual([{ path_pattern: { values: ["/*"] } }]);
    expect(JSON.stringify(synth)).not.toContain(HEADER);
  });
});

describe("stack: origin check on the AWS API (plain-http-alb, verifyOrigin)", () => {
  const synthStack = (token: string | undefined, stage: string, overrides: Record<string, unknown> = {}) => {
    apiContainerConfig.originVerify = { ...savedOriginVerify, token };
    process.env.BUILD_STAGE = stage;
    try {
      return synthCase({ name: `originverify-${stage}`, overrides: { ...FEATURE_SETS.allOn, ...overrides } }, "backend");
    } finally {
      apiContainerConfig.originVerify = savedOriginVerify;
      process.env.BUILD_STAGE = stageOriginal;
    }
  };

  test("with the token: 403 by default, the rule matches the header, ECS references that rule", () => {
    const synth = synthStack(TOKEN, "1");
    const [primary] = listeners(synth).filter((l) => l.port === 80);
    expect(primary.default_action).toEqual([{ type: "fixed-response", fixed_response: FORBIDDEN }]);
    const rule = resourcesOf(synth, "aws_lb_listener_rule")["default-rule-plain-http-alb-production-listener"];
    expect(rule.priority).toBe(1);
    expect(rule.condition).toEqual([{ http_header: { http_header_name: HEADER, values: [TOKEN] } }]);
    // ECS Blue/Green: the production rule's ARN is still the primary rule
    expect(JSON.stringify(synth)).toContain("${aws_lb_listener_rule.default-rule-plain-http-alb-production-listener.arn}");
    // The test listener (8080) and its rule are unchanged
    const testRule = resourcesOf(synth, "aws_lb_listener_rule")["default-rule-plain-http-alb-test-listener"];
    expect(testRule.condition).toEqual([{ path_pattern: { values: ["/*"] } }]);
    const testListener = listeners(synth).find((l) => l.port === 8080);
    expect(testListener.default_action[0].type).toBe("forward");
    // The construct does not receive verifyOrigin (not a Terraform argument anywhere)
    expect(JSON.stringify(synth)).not.toContain("verify_origin");
  }, 120000);

  test("the uptime check of the header-protected ALB is not created at stage 3", () => {
    const synth = synthStack(TOKEN, "3");
    expect(Object.keys(resourcesOf(synth, "aws_route53_health_check"))).toHaveLength(0);
    const alarms = Object.values(resourcesOf(synth, "aws_cloudwatch_metric_alarm")) as any[];
    expect(alarms.find((a) => a.alarm_name === "plain-http-alb-uptime")).toBeUndefined();
    const topics = Object.values(resourcesOf(synth, "aws_sns_topic")) as any[];
    expect(topics.filter((t) => t.provider === "aws.us-east-1")).toHaveLength(0);
  }, 120000);

  test("the API health URL output says the check is on", () => {
    const synth = synthStack(TOKEN, "3");
    expect(synth.output["api-health-urls"].description).toMatch(/answers 403 without the X-Origin-Verify header/);
    expect(synth.output["api-health-urls"].description).toContain('curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN"');
  }, 120000);

  test("without the token: no origin check, the uptime check is created as before", () => {
    const synth = synthStack(undefined, "3");
    const [primary] = listeners(synth).filter((l) => l.port === 80);
    expect(primary.default_action[0].type).toBe("forward");
    expect(Object.keys(resourcesOf(synth, "aws_route53_health_check"))).toHaveLength(1);
    expect(synth.output["api-health-urls"].description).toBe("Health check URL of the API behind each load balancer");
    expect(JSON.stringify(synth)).not.toContain(HEADER);
  }, 120000);

  test("verifyOrigin off: no origin check even with the token", () => {
    const saved = albConfigs.find((c) => c.name === "plain-http-alb")!.verifyOrigin;
    albConfigs.find((c) => c.name === "plain-http-alb")!.verifyOrigin = false;
    try {
      const synth = synthStack(TOKEN, "3");
      const [primary] = listeners(synth).filter((l) => l.port === 80);
      expect(primary.default_action[0].type).toBe("forward");
      expect(Object.keys(resourcesOf(synth, "aws_route53_health_check"))).toHaveLength(1);
    } finally {
      albConfigs.find((c) => c.name === "plain-http-alb")!.verifyOrigin = saved;
    }
  }, 120000);

  test("the header-protected ALB and the AWS frontend off: a warning that nothing watches the AWS API", () => {
    const warnings: string[] = [];
    const awsOff = {
      clouds: {
        ...allOn.clouds,
        aws: { ...allOn.clouds.aws, features: { ...allOn.clouds.aws.features, frontend: false } },
      },
    };
    apiContainerConfig.originVerify = { ...savedOriginVerify, token: TOKEN };
    process.env.BUILD_STAGE = "3";
    try {
      synthCase({ name: "originverify-warn", overrides: { ...FEATURE_SETS.allOn, ...awsOff }, onWarn: (m: string) => warnings.push(m) }, "backend");
    } finally {
      apiContainerConfig.originVerify = savedOriginVerify;
      process.env.BUILD_STAGE = stageOriginal;
    }
    expect(warnings.join("\n")).toMatch(/nothing watches the AWS API from the internet/);
  }, 120000);
});
