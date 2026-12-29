import { apiContainerConfig } from "../../src/config/shared/apicontainer";
import { awsEcsConfigs } from "../../src/config/backend/aws/ecs";
import { gcpRunConfigs } from "../../src/config/backend/google/cloudrun";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";
import { azureAppGwConfigs } from "../../src/config/shared/azure/applicationgateways";
import { replicationMonitoringConfig } from "../../src/config/backend/replicationmonitoring";
import * as commonSettings from "../../src/config/commonsettings";
import {
  apiContainerSettingProblems,
  isExactHttpOrigin,
  validateApiContainerSettings,
} from "../../src/stacks/backend/clouds/apicontainer";

const resourcesOf = (synth: any, type: string): Record<string, any> =>
  synth.resource?.[type] ?? {};

const allFeaturesOn = (FEATURE_SETS.allOn.clouds as any).aws;

/**
 * The build-stage settings of a test, as booleans. The config reads them as
 * functions of the build stage; the tests set them directly.
 */
interface ApiFlags {
  topology?: "cluster" | "independent";
  azureSecretReady?: boolean;
  readinessProbe?: boolean;
  journalPrune?: { enabled?: boolean };
  /** originVerify.token (ORIGIN_VERIFY_TOKEN); unset whatever the environment has */
  originVerifyToken?: string;
  /** session.secret (SESSION_SECRET); unset whatever the environment has */
  sessionSecret?: string;
  /** session.allowedOrigin (ALLOWED_ORIGIN); unset whatever the environment has */
  allowedOrigin?: string;
}

const stageFlag = (on: boolean) => (): boolean => on;

/** Synthesizes every cloud and feature with the given API flags. */
const synthWith = (
  flags: ApiFlags = {},
  overrides: Record<string, unknown> = FEATURE_SETS.allOn,
) => {
  const original = { ...apiContainerConfig };
  const {
    azureSecretReady,
    readinessProbe,
    journalPrune,
    originVerifyToken,
    sessionSecret,
    allowedOrigin,
    ...rest
  } = flags;
  // The tests start from a cluster before the first API deployment (the
  // flags of DEPLOY_ENV may differ) unless they set the values
  Object.assign(
    apiContainerConfig,
    {
      topology: "cluster",
      azureSecretReady: stageFlag(azureSecretReady ?? false),
      readinessProbe: stageFlag(readinessProbe ?? false),
      journalPrune: {
        ...apiContainerConfig.journalPrune,
        enabled: stageFlag(journalPrune?.enabled ?? false),
      },
      originVerify: { ...apiContainerConfig.originVerify, token: originVerifyToken },
      session: {
        ...apiContainerConfig.session,
        secret: sessionSecret,
        allowedOrigin,
      },
    },
    rest,
  );
  // Services that are not CI/CD deploy targets, to check that only the API
  // changes (the configuration has only the API services)
  const ecsCount = awsEcsConfigs.length;
  const runCount = gcpRunConfigs.length;
  awsEcsConfigs.push({
    ...structuredClone(awsEcsConfigs[0]),
    name: "worker-service",
    deploymentStrategy: "ROLLING",
    targetGroupName: undefined,
    targetGroupNameGreen: undefined,
    listenerName: undefined,
    testListenerName: undefined,
    autoScaling: undefined,
  });
  gcpRunConfigs.push({ ...structuredClone(gcpRunConfigs[0]), name: "web-service-standalone", useLb: false });
  try {
    return synthCase({ name: "apicontainer", overrides });
  } finally {
    Object.assign(apiContainerConfig, original);
    awsEcsConfigs.splice(ecsCount);
    gcpRunConfigs.splice(runCount);
  }
};

const ecsContainer = (synth: any, family: string) => {
  const taskDef = Object.values(resourcesOf(synth, "aws_ecs_task_definition")).find(
    (t) => t.family === family,
  );
  return JSON.parse(taskDef.container_definitions)[0];
};

const envOf = (env: { name: string; value?: string }[] | undefined) =>
  Object.fromEntries((env ?? []).filter((e) => e.value !== undefined).map((e) => [e.name, e.value]));

// These tests expect the plain HTTP Application Gateway, whatever the dev
// config builds (src/config/shared/azure/applicationgateways.ts)
const appGwBuild = azureAppGwConfigs.map((c) => c.build);
beforeAll(() => {
  azureAppGwConfigs.forEach((c) => (c.build = c.name === "plain-http-appgw"));
});
afterAll(() => {
  azureAppGwConfigs.forEach((c, i) => (c.build = appGwBuild[i]));
});

describe("API container (src/config/shared/apicontainer.ts)", () => {
  describe("defaults", () => {
    let synth: any;
    beforeAll(() => {
      synth = synthWith();
    });

    test("ECS: the CI/CD deploy target gets every node and the password secret", () => {
      const container = ecsContainer(synth, "api-service");
      expect(envOf(container.environment)).toEqual({
        CLOUD_ID: "aws",
        // Its own database by the database's endpoint, the others by private DNS
        DB_HOST: "${aws_rds_cluster.auroraCluster-aurora-postgres-cluster.endpoint}",
        DB_NAME: "appdb",
        DB_USER: "app_api",
        DB_SSLMODE: "require",
        PEER_NODES: "google,azure",
        DB_GOOGLE_HOST: "cloudsql-postgres.google.inner",
        DB_AZURE_HOST: "postgres-prod.azure.inner",
      });
      expect(container.secrets).toEqual(
        ["DB_PASSWORD", "DB_GOOGLE_PASSWORD", "DB_AZURE_PASSWORD"].map((name) => ({
          name,
          valueFrom: "${aws_secretsmanager_secret.aws-secret-db-api-password.arn}",
        })),
      );
      // Other services are unchanged
      expect(envOf(ecsContainer(synth, "worker-service").environment)).not.toHaveProperty("CLOUD_ID");

      const policies = Object.values(resourcesOf(synth, "aws_iam_role_policy")).filter((p) =>
        p.policy.includes("secretsmanager:GetSecretValue"),
      );
      expect(policies).toHaveLength(1);
      expect(policies[0].policy).toContain("aws-secret-db-api-password");
    });

    test("ECS: CodeBuild knows the task definition family", () => {
      const project = Object.values(resourcesOf(synth, "aws_codebuild_project"))[0];
      expect(project.environment.environment_variable).toContainEqual({
        name: "TASK_FAMILY",
        value: "api-service",
        type: "PLAINTEXT",
      });
    });

    test("ALB: the API target groups check / until readinessProbe", () => {
      const groups = Object.values(resourcesOf(synth, "aws_lb_target_group")).filter((g) =>
        String(g.name).includes("managed-api-tg"),
      );
      expect(groups.length).toBeGreaterThan(0);
      groups.forEach((g) => expect(g.health_check.path).toBe("/"));
      // ECS Blue/Green owns the forwarding of the rules it switches
      const rules = Object.values(resourcesOf(synth, "aws_lb_listener_rule")).filter(
        (r) => r.priority === 1,
      );
      expect(rules.length).toBeGreaterThan(0);
      rules.forEach((r) => expect(r.lifecycle).toEqual({ ignore_changes: ["action"] }));
    });

    test("Cloud Run: env, the secret and access for the runtime service account; no probes", () => {
      const service = resourcesOf(synth, "google_cloud_run_v2_service")["run-web-service-with-lb"];
      const container = service.template.containers[0];
      expect(envOf(container.env)).toMatchObject({
        CLOUD_ID: "google",
        DB_HOST: expect.stringMatching(/^\$\{google_sql_database_instance\..*\.private_ip_address\}$/),
        PEER_NODES: "aws,azure",
        DB_AWS_HOST: "aurora-postgres.aws.inner",
        DB_AZURE_HOST: "postgres-prod.azure.inner",
      });
      const secretEnv = container.env.filter((e: any) => e.value_source);
      expect(secretEnv.map((e: any) => e.name)).toEqual([
        "DB_PASSWORD",
        "DB_AWS_PASSWORD",
        "DB_AZURE_PASSWORD",
      ]);
      expect(secretEnv[0].value_source.secret_key_ref.version).toBe("latest");
      expect(container.startup_probe).toBeUndefined();
      expect(container.liveness_probe).toBeUndefined();

      const access = resourcesOf(synth, "google_secret_manager_secret_iam_member")[
        "run-api-secret-access-web-service-with-lb"
      ];
      expect(access.role).toBe("roles/secretmanager.secretAccessor");
      expect(access.member).toContain("-compute@developer.gserviceaccount.com");
      expect(service.depends_on).toContain(
        "google_secret_manager_secret_iam_member.run-api-secret-access-web-service-with-lb",
      );

      // Services not deployed by CI/CD are unchanged
      const standalone = resourcesOf(synth, "google_cloud_run_v2_service")["run-web-service-standalone"];
      expect(standalone.template.containers[0].env).toBeUndefined();
    });

    test("Container Apps: env, but no Key Vault secret before azureSecretReady", () => {
      const app = resourcesOf(synth, "azurerm_container_app")["aca-app-backend-api-service"];
      const container = app.template.container[0];
      expect(envOf(container.env)).toMatchObject({
        CLOUD_ID: "azure",
        DB_HOST: expect.stringMatching(/^\$\{azurerm_postgresql_flexible_server\..*\.fqdn\}$/),
        PEER_NODES: "aws,google",
      });
      expect(app.secret).toBeUndefined();
      expect(container.env.some((e: any) => e.secret_name)).toBe(false);
      expect(container.readiness_probe).toBeUndefined();
    });
  });

  test("azureSecretReady: the Container App reads the password from Key Vault", () => {
    const synth = synthWith({ azureSecretReady: true });
    const app = resourcesOf(synth, "azurerm_container_app")["aca-app-backend-api-service"];
    expect(app.secret).toHaveLength(1);
    expect(app.secret[0].name).toBe("db-api-password");
    expect(app.secret[0].key_vault_secret_id).toMatch(/vault_uri}secrets\/db-api-password$/);
    expect(app.identity.identity_ids).toContain(app.secret[0].identity);
    expect(app.identity.identity_ids).toHaveLength(2); // + AcrPull
    expect(
      app.template.container[0].env.filter((e: any) => e.secret_name).map((e: any) => e.name),
    ).toEqual(["DB_PASSWORD", "DB_AWS_PASSWORD", "DB_GOOGLE_PASSWORD"]);

    const roles = Object.values(resourcesOf(synth, "azurerm_role_assignment")).filter(
      (r) => r.role_definition_name === "Key Vault Secrets User",
    );
    expect(roles).toHaveLength(1);
  });

  describe("originVerify (API-23): ORIGIN_VERIFY_TOKEN set", () => {
    const TOKEN = "0123456789abcdef".repeat(2); // a valid ORIGIN_VERIFY_TOKEN
    let synth: any;
    beforeAll(() => {
      synth = synthWith({ azureSecretReady: true, journalPrune: { enabled: true }, originVerifyToken: TOKEN });
    });

    test("AWS: a secret with the value (kept up to date), read by the API task", () => {
      const version = resourcesOf(synth, "aws_secretsmanager_secret_version")[
        "aws-secret-version-origin-verify-token"
      ];
      expect(version.secret_string).toBe(TOKEN);
      expect(version.lifecycle).toBeUndefined();
      // The password secrets keep their dummy value, changed outside cdktn
      expect(
        resourcesOf(synth, "aws_secretsmanager_secret_version")["aws-secret-version-db-api-password"]
          .lifecycle,
      ).toEqual({ ignore_changes: ["secret_string"] });
      expect(ecsContainer(synth, "api-service").secrets).toContainEqual({
        name: "ORIGIN_VERIFY_TOKEN",
        valueFrom: "${aws_secretsmanager_secret.aws-secret-origin-verify-token.arn}",
      });
      const policy = Object.values(resourcesOf(synth, "aws_iam_role_policy")).find((p) =>
        p.policy.includes("secretsmanager:GetSecretValue"),
      );
      expect(JSON.parse(policy.policy).Statement[0].Resource).toEqual([
        "${aws_secretsmanager_secret.aws-secret-db-api-password.arn}",
        "${aws_secretsmanager_secret.aws-secret-origin-verify-token.arn}",
      ]);
    });

    test("Google Cloud: a secret with the value for the service only, not the job", () => {
      expect(
        resourcesOf(synth, "google_secret_manager_secret_version")[
          "google-secret-version-origin-verify-token"
        ].secret_data,
      ).toBe(TOKEN);
      const service = resourcesOf(synth, "google_cloud_run_v2_service")["run-web-service-with-lb"];
      const tokenEnv = service.template.containers[0].env.find(
        (e: any) => e.name === "ORIGIN_VERIFY_TOKEN",
      );
      expect(tokenEnv.value_source.secret_key_ref.secret).toBe(
        "${google_secret_manager_secret.google-secret-origin-verify-token.secret_id}",
      );
      expect(service.depends_on).toContain(
        "google_secret_manager_secret_iam_member.run-api-token-access-web-service-with-lb",
      );
      for (const job of Object.values(resourcesOf(synth, "google_cloud_run_v2_job"))) {
        const names = job.template.template.containers[0].env.map((e: any) => e.name);
        expect(names).not.toContain("ORIGIN_VERIFY_TOKEN");
      }
    });

    test("Azure: a secret of the Container App with the value, not of the jobs", () => {
      const app = resourcesOf(synth, "azurerm_container_app")["aca-app-backend-api-service"];
      expect(app.secret).toContainEqual({ name: "origin-verify-token", value: TOKEN });
      expect(app.secret).toHaveLength(2); // + the Key Vault password
      expect(app.template.container[0].env).toContainEqual({
        name: "ORIGIN_VERIFY_TOKEN",
        secret_name: "origin-verify-token",
      });
      for (const job of Object.values(resourcesOf(synth, "azurerm_container_app_job"))) {
        expect(job.secret.map((x: any) => x.name)).not.toContain("origin-verify-token");
      }
    });

    test("Azure before azureSecretReady: the token alone", () => {
      const early = synthWith({ originVerifyToken: TOKEN });
      const app = resourcesOf(early, "azurerm_container_app")["aca-app-backend-api-service"];
      expect(app.secret).toEqual([{ name: "origin-verify-token", value: TOKEN }]);
      expect(app.template.container[0].env.filter((e: any) => e.secret_name)).toEqual([
        { name: "ORIGIN_VERIFY_TOKEN", secret_name: "origin-verify-token" },
      ]);
    });
  });

  test("originVerify unset: no token secret or variable", () => {
    const synth = synthWith({ azureSecretReady: true });
    const text = JSON.stringify(synth);
    expect(text).not.toContain("origin-verify-token");
    expect(text).not.toContain("ORIGIN_VERIFY_TOKEN");
  });

  test("readinessProbe: Cloud Run and Container Apps probe /readyz and /healthz", () => {
    const synth = synthWith({ readinessProbe: true });
    const run = resourcesOf(synth, "google_cloud_run_v2_service")["run-web-service-with-lb"]
      .template.containers[0];
    expect(run.startup_probe.http_get.path).toBe("/readyz");
    expect(run.liveness_probe.http_get.path).toBe("/healthz");

    const aca = resourcesOf(synth, "azurerm_container_app")["aca-app-backend-api-service"]
      .template.container[0];
    expect(aca.readiness_probe).toEqual([{ transport: "HTTP", port: 8080, path: "/readyz" }]);
    expect(aca.liveness_probe).toEqual([{ transport: "HTTP", port: 8080, path: "/healthz" }]);
  });

  test("two clouds: only the clouds with a database are nodes", () => {
    const synth = synthWith({}, {
      ...FEATURE_SETS.allOn,
      clouds: {
        aws: allFeaturesOn,
        google: allFeaturesOn,
        azure: { ...allFeaturesOn, features: { ...allFeaturesOn.features, dbs: false } },
      },
    });
    const container = ecsContainer(synth, "api-service");
    expect(envOf(container.environment).PEER_NODES).toBe("google");
    expect(container.secrets.map((s: any) => s.name)).toEqual(["DB_PASSWORD", "DB_GOOGLE_PASSWORD"]);

    const app = resourcesOf(synth, "azurerm_container_app")["aca-app-backend-api-service"];
    expect(envOf(app.template.container[0].env)).not.toHaveProperty("CLOUD_ID");
  });

  describe("journalPrune", () => {
    const enabled = () => ({ journalPrune: { enabled: true } });

    test("Azure needs azureSecretReady", () => {
      expect(() => synthWith(enabled())).toThrow("azureSecretReady");
    });

    describe("enabled", () => {
      let synth: any;
      beforeAll(() => {
        synth = synthWith({ ...enabled(), azureSecretReady: true });
      });

      test("AWS: EventBridge Scheduler runs the latest API task definition with the prune command", () => {
        const schedules = Object.values(resourcesOf(synth, "aws_scheduler_schedule"));
        expect(schedules).toHaveLength(1);
        const [schedule] = schedules;
        expect(schedule.schedule_expression).toBe("cron(0 3 * * ? *)");
        expect(schedule.schedule_expression_timezone).toBe("Asia/Tokyo");
        expect(schedule.target.ecs_parameters.task_definition_arn).toBe(
          "${aws_ecs_task_definition.task-def-api-service.arn_without_revision}",
        );
        expect(JSON.parse(schedule.target.input)).toEqual({
          containerOverrides: [
            {
              name: "api-container",
              command: ["node", "dist/prune.js"],
              environment: [{ name: "JOURNAL_RETENTION_DAYS", value: "30" }],
            },
          ],
        });
        const policy = Object.values(resourcesOf(synth, "aws_iam_role_policy")).find((p) =>
          p.policy.includes("ecs:RunTask"),
        );
        expect(policy.policy).toContain("iam:PassRole");
      });

      test("Google Cloud: a Cloud Run job with the API settings, Cloud Scheduler and CI/CD access", () => {
        const job = Object.values(resourcesOf(synth, "google_cloud_run_v2_job"))[0];
        const container = job.template.template.containers[0];
        expect(container.command).toEqual(["node", "dist/prune.js"]);
        expect(container.image).toContain("data.google_cloud_run_v2_service");
        expect(envOf(container.env)).toMatchObject({ CLOUD_ID: "google", JOURNAL_RETENTION_DAYS: "30" });
        expect(container.env.filter((e: any) => e.value_source).map((e: any) => e.name)).toEqual([
          "DB_PASSWORD",
          "DB_AWS_PASSWORD",
          "DB_AZURE_PASSWORD",
        ]);
        expect(job.template.template.vpc_access.network_interfaces).toHaveLength(1);

        const scheduler = Object.values(resourcesOf(synth, "google_cloud_scheduler_job"))[0];
        expect(scheduler.http_target.uri).toMatch(/^https:\/\/run\.googleapis\.com\/v2\/.*:run$/);
        expect(scheduler.time_zone).toBe("Asia/Tokyo");

        const trigger = Object.values(resourcesOf(synth, "google_cloudbuild_trigger"))[0];
        expect(trigger.substitutions._PRUNE_JOB).toBeDefined();
        const roles = Object.values(resourcesOf(synth, "google_cloud_run_v2_job_iam_member")).map(
          (m) => m.role,
        );
        expect(roles.sort()).toEqual(["roles/run.developer", "roles/run.invoker"]);
      });

      test("Azure: a scheduled Container Apps job with the Key Vault secret and CI/CD access", () => {
        const job = Object.values(resourcesOf(synth, "azurerm_container_app_job"))[0];
        expect(job.schedule_trigger_config.cron_expression).toBe("40 18 * * *");
        expect(job.secret).toHaveLength(1);
        const container = job.template.container[0];
        expect(container.command).toEqual(["node", "dist/prune.js"]);
        expect(container.image).toContain("data.azurerm_container_app");
        expect(container.env.filter((e: any) => e.secret_name)).toHaveLength(3);

        const pipeline = Object.values(resourcesOf(synth, "azuredevops_build_definition"))[0];
        expect(JSON.stringify(pipeline.variable)).toContain("PRUNE_JOB_NAME");

        for (const job of Object.values(resourcesOf(synth, "azurerm_container_app_job"))) {
          expect((job as any).name.length).toBeLessThanOrEqual(32);
        }
      });
    });
  });

  describe("replicationCheck (src/config/backend/replicationmonitoring.ts)", () => {
    const originalJob = { ...replicationMonitoringConfig.job };
    afterEach(() => {
      Object.assign(replicationMonitoringConfig.job, originalJob);
    });

    test("Azure needs azureSecretReady", () => {
      replicationMonitoringConfig.job.enabled = () => true;
      expect(() => synthWith({ azureSecretReady: false })).toThrow("replication check job");
    });

    test("not created while the job is disabled (build stage 1 and 2)", () => {
      replicationMonitoringConfig.job.enabled = () => false;
      const synth = synthWith({ azureSecretReady: true });
      const jobs = JSON.stringify([
        resourcesOf(synth, "azurerm_container_app_job"),
        resourcesOf(synth, "google_cloud_run_v2_job"),
        resourcesOf(synth, "aws_scheduler_schedule"),
      ]);
      expect(jobs).not.toContain("replication-check");
      expect(jobs).not.toContain("repl-check");
    });

    describe("enabled", () => {
      let synth: any;
      beforeAll(() => {
        replicationMonitoringConfig.job.enabled = () => true;
        synth = synthWith({ azureSecretReady: true });
      });
      afterAll(() => {
        Object.assign(replicationMonitoringConfig.job, originalJob);
      });

      test("the job runs on every cloud with the check command and the thresholds", () => {
        const expectedEnv = {
          REPLICATION_MAX_SLOT_WAL_BYTES: "1073741824",
          REPLICATION_MAX_RECEIVE_DELAY_MINUTES: "10",
        };
        // AWS: EventBridge Scheduler, every 5 minutes, the API task definition
        const schedule = Object.values(resourcesOf(synth, "aws_scheduler_schedule")).find((s: any) =>
          s.name.includes("replication-check"),
        ) as any;
        expect(schedule.schedule_expression).toBe("cron(0/5 * * * ? *)");
        expect(schedule.schedule_expression_timezone).toBe("Etc/UTC");
        const input = JSON.parse(schedule.target.input);
        expect(input.containerOverrides[0].command).toEqual(["node", "dist/replication-check.js"]);
        expect(input.containerOverrides[0].environment).toEqual(
          Object.entries(expectedEnv).map(([name, value]) => ({ name, value })),
        );

        // Google Cloud: a Cloud Run job started by Cloud Scheduler
        const job = Object.values(resourcesOf(synth, "google_cloud_run_v2_job")).find((j: any) =>
          j.name.includes("replication-check"),
        ) as any;
        const container = job.template.template.containers[0];
        expect(container.command).toEqual(["node", "dist/replication-check.js"]);
        expect(envOf(container.env)).toMatchObject({ CLOUD_ID: "google", ...expectedEnv });
        const scheduler = Object.values(resourcesOf(synth, "google_cloud_scheduler_job")).find((s: any) =>
          s.name.includes("replication-check"),
        ) as any;
        expect(scheduler.schedule).toBe("*/5 * * * *");
        expect(scheduler.time_zone).toBe("Etc/UTC");
        expect(scheduler.http_target.uri).toContain("replication-check");

        // Azure: a scheduled Container Apps job with the Key Vault secret
        const aca = Object.values(resourcesOf(synth, "azurerm_container_app_job")).find((j: any) =>
          j.name.includes("repl-check"),
        ) as any;
        // Azure refuses longer job names at plan time
        expect(aca.name.length).toBeLessThanOrEqual(32);
        expect(aca.schedule_trigger_config.cron_expression).toBe("*/5 * * * *");
        expect(aca.template.container[0].command).toEqual(["node", "dist/replication-check.js"]);
        expect(aca.template.container[0].env.map((e: any) => e.name)).toEqual(
          expect.arrayContaining(["REPLICATION_MAX_SLOT_WAL_BYTES", "REPLICATION_MAX_RECEIVE_DELAY_MINUTES"]),
        );
      });

      test("CI/CD: the pipelines update the replication check job's image too (like the prune job)", () => {
        const trigger = Object.values(resourcesOf(synth, "google_cloudbuild_trigger"))[0] as any;
        expect(trigger.substitutions._REPLICATION_CHECK_JOB).toContain("replication-check");
        const pipeline = Object.values(resourcesOf(synth, "azuredevops_build_definition"))[0] as any;
        expect(JSON.stringify(pipeline.variable)).toContain("REPLICATION_CHECK_JOB_NAME");
        const roles = Object.values(resourcesOf(synth, "azurerm_role_assignment")).map((r: any) => r.role_definition_name);
        expect(roles.filter((r) => r === "Contributor").length).toBeGreaterThanOrEqual(2);
        const googleRoles = Object.values(resourcesOf(synth, "google_cloud_run_v2_job_iam_member")).map((m: any) => m.role);
        // Only the replication check job here (the prune job is off): one grant for the CI/CD
        expect(googleRoles.filter((r) => r === "roles/run.developer")).toHaveLength(1);
      });

      test("Google Cloud: its own invoker service account and the run.invoker role", () => {
        const sa = Object.values(resourcesOf(synth, "google_service_account")).find((s: any) =>
          s.account_id === "replication-check-scheduler",
        );
        expect(sa).toBeDefined();
        const invoker = Object.values(resourcesOf(synth, "google_cloud_run_v2_job_iam_member")).find(
          (m: any) => m.name.includes("replication-check") && m.role === "roles/run.invoker",
        ) as any;
        expect(invoker.role).toBe("roles/run.invoker");
      });
    });
  });

  describe("topology", () => {
    const noVpn = { ...FEATURE_SETS.allOn, useVpn: false, hostZones: false };

    test("cluster: several clouds with a database need the VPN", () => {
      expect(() => synthWith({}, noVpn)).toThrow(/Enable useVpn and VPN connections/);
      // ... and every one of them connected
      expect(() =>
        synthWith({}, { ...FEATURE_SETS.allOn, awsToGoogle: false, awsToAzure: false }),
      ).toThrow("not connected: aws");
    });

    describe("cluster without the private DNS (hostZones off)", () => {
      const noDns = { ...FEATURE_SETS.allOn, hostZones: false };
      const database = apiContainerConfig.database;
      const azureEnv = (synth: any) =>
        envOf(
          Object.values(resourcesOf(synth, "azurerm_container_app")).find(
            (a) => a.name === "backend-api-service",
          ).template.container[0].env,
        );
      const googleEnv = (synth: any) =>
        envOf(
          resourcesOf(synth, "google_cloud_run_v2_service")["run-web-service-with-lb"].template.containers[0].env,
        );
      afterEach(() => {
        database.azurePrivateIp = undefined;
        process.env.BUILD_STAGE = "1";
      });

      test("the endpoints of AWS and Google Cloud, the recorded IP for Azure", () => {
        database.azurePrivateIp = "10.2.32.4";
        const synth = synthWith({}, noDns);
        const aurora = "${aws_rds_cluster.auroraCluster-aurora-postgres-cluster.endpoint}";
        const cloudSql = expect.stringMatching(/^\$\{google_sql_database_instance\..*\.private_ip_address\}$/);
        expect(envOf(ecsContainer(synth, "api-service").environment)).toMatchObject({
          DB_GOOGLE_HOST: cloudSql,
          DB_AZURE_HOST: "10.2.32.4",
        });
        expect(googleEnv(synth)).toMatchObject({ DB_AWS_HOST: aurora, DB_AZURE_HOST: "10.2.32.4" });
        expect(azureEnv(synth)).toMatchObject({ DB_AWS_HOST: aurora, DB_GOOGLE_HOST: cloudSql });
        // The addresses for scripts/cluster-setup.sh
        const output = synth.output["cluster-setup-hosts"].value;
        expect(output).toContain(`NODE_AWS_HOST=${aurora}`);
        expect(output).toMatch(/NODE_GOOGLE_HOST=\$\{google_sql_database_instance\./);
        expect(output).toContain("NODE_AZURE_HOST=10.2.32.4");
        // No peered DNS domains without the private DNS
        expect(resourcesOf(synth, "google_service_networking_peered_dns_domain")).toEqual({});
      });

      test("Azure's address is required from build stage 2", () => {
        // Stage 1: the database does not exist yet
        expect(envOf(ecsContainer(synthWith({}, noDns), "api-service").environment).DB_AZURE_HOST).toBe(
          "azure-db-ip-not-recorded",
        );
        process.env.BUILD_STAGE = "2";
        expect(() => synthWith({}, noDns)).toThrow(/--azure-db-ip <ip>/);
      });

      test("with the private DNS: no addresses output", () => {
        expect(synthWith().output?.["cluster-setup-hosts"]).toBeUndefined();
      });
    });

    test("cluster: one cloud with a database needs neither", () => {
      const synth = synthWith({}, {
        ...noVpn,
        clouds: {
          aws: allFeaturesOn,
          google: { ...allFeaturesOn, features: { ...allFeaturesOn.features, dbs: false } },
          azure: { ...allFeaturesOn, features: { ...allFeaturesOn.features, dbs: false } },
        },
      });
      const container = ecsContainer(synth, "api-service");
      expect(envOf(container.environment).PEER_NODES).toBe("");
      expect(container.secrets.map((s: any) => s.name)).toEqual(["DB_PASSWORD"]);
    });

    test("independent: every cloud alone, without the VPN or private DNS", () => {
      const synth = synthWith({ topology: "independent" }, noVpn);
      const aws = envOf(ecsContainer(synth, "api-service").environment);
      expect(aws.PEER_NODES).toBe("");
      expect(aws).not.toHaveProperty("DB_GOOGLE_HOST");
      const run = resourcesOf(synth, "google_cloud_run_v2_service")["run-web-service-with-lb"]
        .template.containers[0];
      expect(envOf(run.env).PEER_NODES).toBe("");
      expect(run.env.filter((e: any) => e.value_source).map((e: any) => e.name)).toEqual([
        "DB_PASSWORD",
      ]);
      const aca = resourcesOf(synth, "azurerm_container_app")["aca-app-backend-api-service"]
        .template.container[0];
      expect(envOf(aca.env)).toMatchObject({ CLOUD_ID: "azure", PEER_NODES: "" });
    });
  });
});

describe("API session settings (FEAT-09 §11): SESSION_SECRET and ALLOWED_ORIGIN", () => {
  const TOKEN = "0123456789abcdef".repeat(2); // a valid ORIGIN_VERIFY_TOKEN (32 letters and digits)
  const SECRET = "s".repeat(64);
  const ORIGIN = "https://feweb.example.com";
  let synth: any;
  beforeAll(() => {
    synth = synthWith({
      azureSecretReady: true,
      journalPrune: { enabled: true },
      originVerifyToken: TOKEN,
      sessionSecret: SECRET,
      allowedOrigin: ORIGIN,
    });
  });

  test("AWS: a secret with the value, read by the API task; ALLOWED_ORIGIN in its environment", () => {
    expect(
      resourcesOf(synth, "aws_secretsmanager_secret_version")["aws-secret-version-session-secret"]
        .secret_string,
    ).toBe(SECRET);
    expect(resourcesOf(synth, "aws_secretsmanager_secret")["aws-secret-session-secret"]).toBeDefined();
    const container = ecsContainer(synth, "api-service");
    expect(container.secrets).toContainEqual({
      name: "SESSION_SECRET",
      valueFrom: "${aws_secretsmanager_secret.aws-secret-session-secret.arn}",
    });
    expect(envOf(container.environment).ALLOWED_ORIGIN).toBe(ORIGIN);
    const policy = Object.values(resourcesOf(synth, "aws_iam_role_policy")).find((p) =>
      p.policy.includes("secretsmanager:GetSecretValue"),
    );
    expect(JSON.parse(policy.policy).Statement[0].Resource).toEqual([
      "${aws_secretsmanager_secret.aws-secret-db-api-password.arn}",
      "${aws_secretsmanager_secret.aws-secret-origin-verify-token.arn}",
      "${aws_secretsmanager_secret.aws-secret-session-secret.arn}",
    ]);
  });

  test("Google Cloud: a secret with the value; the service reads it, the jobs do not", () => {
    expect(
      resourcesOf(synth, "google_secret_manager_secret_version")[
        "google-secret-version-session-secret"
      ].secret_data,
    ).toBe(SECRET);
    const service = resourcesOf(synth, "google_cloud_run_v2_service")["run-web-service-with-lb"];
    const container = service.template.containers[0];
    const sessionEnv = container.env.find((e: any) => e.name === "SESSION_SECRET");
    expect(sessionEnv.value_source.secret_key_ref.secret).toBe(
      "${google_secret_manager_secret.google-secret-session-secret.secret_id}",
    );
    expect(envOf(container.env).ALLOWED_ORIGIN).toBe(ORIGIN);
    expect(service.depends_on).toContain(
      "google_secret_manager_secret_iam_member.run-api-session-access-web-service-with-lb",
    );
    // The token keeps its own access binding and address
    expect(service.depends_on).toContain(
      "google_secret_manager_secret_iam_member.run-api-token-access-web-service-with-lb",
    );
    expect(
      resourcesOf(synth, "google_secret_manager_secret_iam_member")[
        "run-api-session-access-web-service-with-lb"
      ].role,
    ).toBe("roles/secretmanager.secretAccessor");
    for (const job of Object.values(resourcesOf(synth, "google_cloud_run_v2_job"))) {
      const env = job.template.template.containers[0].env;
      expect(env.map((e: any) => e.name)).not.toContain("SESSION_SECRET");
      expect(env.map((e: any) => e.name)).not.toContain("ALLOWED_ORIGIN");
    }
  });

  test("Azure: a secret of the Container App with the value; the jobs get neither", () => {
    const app = resourcesOf(synth, "azurerm_container_app")["aca-app-backend-api-service"];
    expect(app.secret).toContainEqual({ name: "session-secret", value: SECRET });
    expect(app.template.container[0].env).toContainEqual({
      name: "SESSION_SECRET",
      secret_name: "session-secret",
    });
    expect(envOf(app.template.container[0].env).ALLOWED_ORIGIN).toBe(ORIGIN);
    for (const job of Object.values(resourcesOf(synth, "azurerm_container_app_job"))) {
      expect(job.secret.map((x: any) => x.name)).not.toContain("session-secret");
      const names = job.template.container.flatMap((c: any) => c.env.map((e: any) => e.name));
      expect(names).not.toContain("SESSION_SECRET");
      expect(names).not.toContain("ALLOWED_ORIGIN");
    }
  });

  test("unset: no session secret, no ALLOWED_ORIGIN (the token alone is unchanged)", () => {
    const token = synthWith({ originVerifyToken: TOKEN });
    const text = JSON.stringify(token);
    expect(text).not.toContain("session-secret");
    expect(text).not.toContain("SESSION_SECRET");
    expect(text).not.toContain("ALLOWED_ORIGIN");
    expect(text).toContain("origin-verify-token");
    expect(
      Object.keys(resourcesOf(token, "google_secret_manager_secret_iam_member")).sort(),
    ).toEqual(["run-api-secret-access-web-service-with-lb", "run-api-token-access-web-service-with-lb"]);
  });

  test("ALLOWED_ORIGIN alone: a plain variable, no secret", () => {
    const origin = synthWith({ allowedOrigin: ORIGIN });
    const text = JSON.stringify(origin);
    expect(text).not.toContain("session-secret");
    expect(text).not.toContain("SESSION_SECRET");
    expect(envOf(ecsContainer(origin, "api-service").environment).ALLOWED_ORIGIN).toBe(ORIGIN);
    const app = resourcesOf(origin, "azurerm_container_app")["aca-app-backend-api-service"];
    expect(envOf(app.template.container[0].env).ALLOWED_ORIGIN).toBe(ORIGIN);
  });

  test("a short SESSION_SECRET stops the synthesis without printing the value", () => {
    expect(() => synthWith({ sessionSecret: "short-value-x" })).toThrow(/shorter than 32 bytes/);
    try {
      synthWith({ sessionSecret: "short-value-x" });
    } catch (e) {
      expect(String(e)).not.toContain("short-value-x");
    }
  });

  test("an invalid ALLOWED_ORIGIN stops the synthesis", () => {
    expect(() => synthWith({ allowedOrigin: "https://feweb.example.com/" })).toThrow(
      /not an exact http\(s\) origin/,
    );
  });
});

describe("API settings validation (src/stacks/backend/clouds/apicontainer.ts)", () => {
  const LONG = "x".repeat(32);
  // A valid ORIGIN_VERIFY_TOKEN: 32 letters and digits (FEAT-09 §3)
  const TOKEN32 = "0123456789abcdef".repeat(2);
  const GOOD = { originVerifyToken: TOKEN32, sessionSecret: LONG, allowedOrigin: "https://feweb.example.com" };

  test("a complete set has no problems in any environment", () => {
    for (const env of ["dev", "stg", "prod"] as const) {
      expect(apiContainerSettingProblems(env, GOOD)).toEqual({ errors: [], warnings: [] });
    }
  });

  test("missing values: warnings in dev, errors in stg and prod", () => {
    const none = {};
    const dev = apiContainerSettingProblems("dev", none);
    expect(dev.errors).toEqual([]);
    expect(dev.warnings).toHaveLength(3);
    expect(dev.warnings.join("\n")).toMatch(/SESSION_SECRET is not set: the API does not start without it/);
    expect(dev.warnings.join("\n")).toMatch(/ORIGIN_VERIFY_TOKEN is not set/);
    expect(dev.warnings.join("\n")).toMatch(/ALLOWED_ORIGIN is not set/);
    for (const env of ["stg", "prod"] as const) {
      const r = apiContainerSettingProblems(env, none);
      expect(r.warnings).toEqual([]);
      expect(r.errors).toHaveLength(3);
      expect(r.errors.join("\n")).toMatch(/SESSION_SECRET is not set: the API does not start without it/);
    }
  });

  test("SESSION_SECRET shorter than 32 bytes: an error in every environment, value not printed", () => {
    const short = "a".repeat(31);
    for (const env of ["dev", "stg", "prod"] as const) {
      const r = apiContainerSettingProblems(env, { ...GOOD, sessionSecret: short });
      expect(r.errors).toHaveLength(1);
      expect(r.errors[0]).toMatch(/shorter than 32 bytes/);
      expect(r.errors.join("\n")).not.toContain(short);
    }
    // 32 bytes counts bytes, not characters
    expect(
      apiContainerSettingProblems("prod", { ...GOOD, sessionSecret: "é".repeat(16) }).errors,
    ).toEqual([]);
    expect(
      apiContainerSettingProblems("prod", { ...GOOD, sessionSecret: "é".repeat(15) }).errors,
    ).toHaveLength(1);
  });

  test("ORIGIN_VERIFY_TOKEN missing: a warning in dev, an error in stg and prod", () => {
    const { originVerifyToken: _t, ...rest } = GOOD;
    expect(apiContainerSettingProblems("dev", rest).warnings).toHaveLength(1);
    expect(apiContainerSettingProblems("stg", rest).errors).toHaveLength(1);
    expect(apiContainerSettingProblems("prod", rest).errors).toHaveLength(1);
  });

  test("ORIGIN_VERIFY_TOKEN: 32 to 128 letters and digits, an error in every environment, value not printed", () => {
    const bad = [
      "a".repeat(31),
      "a".repeat(129),
      "a".repeat(31) + "-",
      "a".repeat(31) + "*",
      "a".repeat(31) + "?",
      "a".repeat(31) + "é",
      "a".repeat(31) + " ",
    ];
    for (const env of ["dev", "stg", "prod"] as const) {
      for (const token of bad) {
        const r = apiContainerSettingProblems(env, { ...GOOD, originVerifyToken: token });
        expect(r.errors).toHaveLength(1);
        expect(r.errors[0]).toMatch(/ORIGIN_VERIFY_TOKEN must be 32 to 128 letters and digits/);
        expect(r.errors.join("\n")).not.toContain(token);
      }
    }
    for (const token of ["a".repeat(32), "A".repeat(128), "0123456789abcdefABCDEF0123456789", "a1".repeat(64)]) {
      expect(apiContainerSettingProblems("prod", { ...GOOD, originVerifyToken: token }).errors).toEqual([]);
    }
  });

  test("ALLOWED_ORIGIN must be exactly an http(s) origin", () => {
    const bad = [
      "feweb.example.com",
      "https://feweb.example.com/",
      "https://feweb.example.com/path",
      "ftp://feweb.example.com",
      "https://feweb.example.com:443/",
      "not a url",
    ];
    for (const value of bad) {
      expect(apiContainerSettingProblems("prod", { ...GOOD, allowedOrigin: value }).errors).toHaveLength(1);
    }
    expect(apiContainerSettingProblems("prod", { ...GOOD, allowedOrigin: "http://localhost:8080" }).errors).toEqual([]);
    expect(isExactHttpOrigin("https://feweb.example.com")).toBe(true);
    expect(isExactHttpOrigin("https://feweb.example.com/")).toBe(false);
  });

  test("validateApiContainerSettings: errors stop the stack in stg, dev warns", () => {
    const saved = { ...apiContainerConfig.session };
    const savedOrigin = apiContainerConfig.originVerify;
    const savedEnv = process.env.DEPLOY_ENV;
    // A cloud with a database (the dev defaults have none): the check runs
    const savedSettings = { ...commonSettings };
    Object.assign(commonSettings, FEATURE_SETS.allOn);
    try {
      Object.assign(apiContainerConfig.session, { secret: undefined, allowedOrigin: "https://x.example.com" });
      apiContainerConfig.originVerify = { ...savedOrigin, token: "0123456789abcdef".repeat(2) };
      process.env.DEPLOY_ENV = "stg";
      expect(() => validateApiContainerSettings()).toThrow(/SESSION_SECRET is not set/);
      process.env.DEPLOY_ENV = "dev";
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      expect(() => validateApiContainerSettings()).not.toThrow();
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/SESSION_SECRET is not set/));
      warn.mockRestore();
    } finally {
      Object.assign(apiContainerConfig.session, saved);
      apiContainerConfig.originVerify = savedOrigin;
      process.env.DEPLOY_ENV = savedEnv;
      Object.assign(commonSettings, savedSettings);
    }
  });
});
