/**
 * API health of the frontend through its public name (FEAT-09 §4): with
 * ORIGIN_VERIFY_TOKEN from build stage 3, an alarm on the AWS health check of
 * /api/readyz (us-east-1) for each site with the API route, and a warning for
 * an AWS API without a public name. Uses the committed example site feweb.
 */
import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { frontendNotifications } from "../../src/config/frontend/notification";
import { frontendSiteConfigs } from "../../src/config/frontend/sites";
import { clouds } from "../../src/config/commonsettings";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";

const TOKEN = "0123456789abcdef".repeat(4);
const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};

const savedOriginVerify = apiContainerConfig.originVerify;
const savedFeweb = structuredClone(frontendSiteConfigs[0]);
const savedApiHealth = { ...frontendNotifications.aws.apiHealth };
const stageOriginal = process.env.BUILD_STAGE;

afterEach(() => {
  frontendSiteConfigs[0] = structuredClone(savedFeweb);
  Object.assign(frontendNotifications.aws.apiHealth, savedApiHealth);
  apiContainerConfig.originVerify = savedOriginVerify;
  process.env.BUILD_STAGE = stageOriginal;
});

/** Synthesizes the frontend with every cloud on, the token and the build stage given */
const synthWith = (token: string | undefined, stage: string, warnings?: string[]) => {
  apiContainerConfig.originVerify = { ...savedOriginVerify, token };
  process.env.BUILD_STAGE = stage;
  return synthCase(
    {
      name: `frontend-api-health-${stage}-${token ? "token" : "none"}`,
      overrides: FEATURE_SETS.allOn,
      onWarn: warnings ? (m: string) => warnings.push(m) : undefined,
    },
    "frontend",
  );
};

const apiHealthAlarms = (synth: any) =>
  Object.values(resourcesOf(synth, "aws_cloudwatch_metric_alarm")).filter((a: any) =>
    String(a.alarm_name).includes("frontend-api-health"),
  ) as any[];

test("the example site feweb has the API route and a public name", () => {
  expect(savedFeweb.api?.enabled).toBe(true);
  expect(savedFeweb.publicName).toBeDefined();
});

describe("with ORIGIN_VERIFY_TOKEN at build stage 3", () => {
  let synth: any;
  beforeAll(() => {
    synth = synthWith(TOKEN, "3");
  });

  test("one alarm on the AWS health check of /api/readyz, in us-east-1", () => {
    const alarms = apiHealthAlarms(synth);
    expect(alarms).toHaveLength(1);
    const [alarm] = alarms;
    expect(alarm).toMatchObject({
      provider: "aws.us-east-1",
      alarm_name: expect.stringMatching(/-frontend-api-health-feweb$/),
      namespace: "AWS/Route53",
      metric_name: "HealthCheckStatus",
      statistic: "Minimum",
      comparison_operator: "LessThanThreshold",
      threshold: 1,
      period: 60,
      evaluation_periods: 1,
    });
    // The health check of the AWS cloud of the public name (/api/readyz through the entry)
    const checkKey = Object.keys(resourcesOf(synth, "aws_route53_health_check")).find((k) => k.endsWith("-aws"));
    expect(checkKey).toBeDefined();
    expect(resourcesOf(synth, "aws_route53_health_check")[checkKey as string].resource_path).toBe("/api/readyz");
    expect(alarm.dimensions.HealthCheckId).toBe(`\${aws_route53_health_check.${checkKey}.id}`);
  });

  test("its SNS topic is in us-east-1, with the frontend recipients, and is the alarm and OK action", () => {
    const topicKeys = Object.keys(resourcesOf(synth, "aws_sns_topic")).filter(
      (k) => resourcesOf(synth, "aws_sns_topic")[k].name === frontendNotifications.aws.apiHealth.topicName,
    );
    expect(topicKeys).toHaveLength(1);
    const topic = resourcesOf(synth, "aws_sns_topic")[topicKeys[0]];
    expect(topic.provider).toBe("aws.us-east-1");
    const subscriptions = Object.values(resourcesOf(synth, "aws_sns_topic_subscription")).filter(
      (s: any) => s.topic_arn === `\${aws_sns_topic.${topicKeys[0]}.arn}`,
    ) as any[];
    expect(subscriptions.map((s) => s.endpoint).sort()).toEqual([...frontendNotifications.emails].sort());
    const [alarm] = apiHealthAlarms(synth);
    expect(alarm.alarm_actions).toEqual([`\${aws_sns_topic.${topicKeys[0]}.arn}`]);
    expect(alarm.ok_actions).toEqual(alarm.alarm_actions);
  });
});

test("without ORIGIN_VERIFY_TOKEN: no API health alarm", () => {
  expect(apiHealthAlarms(synthWith(undefined, "3"))).toHaveLength(0);
});

test("before build stage 3: no API health alarm (the API answers /readyz from stage 3)", () => {
  expect(apiHealthAlarms(synthWith(TOKEN, "2"))).toHaveLength(0);
});

test("a site without the API route: no API health alarm", () => {
  frontendSiteConfigs[0] = { ...frontendSiteConfigs[0], api: { enabled: false } };
  expect(apiHealthAlarms(synthWith(TOKEN, "3"))).toHaveLength(0);
});

test("the topic and alarm are off with apiHealth.enabled false", () => {
  frontendNotifications.aws.apiHealth.enabled = false;
  expect(apiHealthAlarms(synthWith(TOKEN, "3"))).toHaveLength(0);
});

describe("an AWS API without a public name", () => {
  test("warns that the AWS API is not watched through the entry", () => {
    const { publicName: _p, ...withoutName } = savedFeweb;
    frontendSiteConfigs[0] = withoutName as typeof savedFeweb;
    const warnings: string[] = [];
    synthWith(TOKEN, "3", warnings);
    expect(warnings.join("\n")).toMatch(/serves the AWS API but has no publicName/);
    expect(apiHealthAlarms(synthWith(TOKEN, "3"))).toHaveLength(0);
  });

  test("no warning when the AWS frontend is off", () => {
    const { publicName: _p, ...withoutName } = savedFeweb;
    frontendSiteConfigs[0] = withoutName as typeof savedFeweb;
    const awsOff = {
      ...FEATURE_SETS.allOn,
      clouds: {
        ...clouds,
        aws: { ...clouds.aws, features: { ...clouds.aws.features, frontend: false } },
      },
    };
    const warnings: string[] = [];
    apiContainerConfig.originVerify = { ...savedOriginVerify, token: TOKEN };
    process.env.BUILD_STAGE = "3";
    synthCase({ name: "frontend-aws-off", overrides: awsOff, onWarn: (m: string) => warnings.push(m) }, "frontend");
    expect(warnings.join("\n")).not.toMatch(/serves the AWS API but has no publicName/);
  });
});
