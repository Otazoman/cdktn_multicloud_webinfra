/**
 * CI/CD of the frontend site (src/stacks/frontend/cicd.ts), configured by
 * src/config/frontend/cicd.ts and the frontendCicd flag of each cloud. Uses the
 * committed example site feweb; the configuration is mutated in memory and
 * restored after each test.
 */
import * as fs from "fs";
import * as path from "path";
import { frontendCicdConfig } from "../../src/config/frontend/cicd";
import { frontendSiteConfigs } from "../../src/config/frontend/sites";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";

const savedCicd = structuredClone(frontendCicdConfig);
const savedSites = structuredClone(frontendSiteConfigs);

const CLOUDS = ["aws", "google", "azure"] as const;
type Cloud = (typeof CLOUDS)[number];

const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};
const one = (synth: any, type: string): any => {
  const all = Object.values(resourcesOf(synth, type));
  expect(all).toHaveLength(1);
  return all[0];
};
/** Parsed JSON of an IAM policy document (aws_iam_role_policy or the azure/google equivalents) */
const policiesOf = (synth: any): any[] =>
  Object.values<any>(resourcesOf(synth, "aws_iam_role_policy")).map((p) => JSON.parse(p.policy));

/** Settings of the example with every cloud on and the frontend CI/CD flag on */
const allOn = FEATURE_SETS.allOn.clouds as Record<Cloud, any>;
/** Only `cloud` enabled (with its features as in allOn), the others off */
const onlyCloud = (cloud: Cloud | null, flagOn: boolean = true) => ({
  clouds: Object.fromEntries(
    CLOUDS.map((c) => [
      c,
      {
        ...allOn[c],
        enabled: c === cloud,
        features: { ...allOn[c].features, frontendCicd: flagOn },
      },
    ]),
  ),
});

const synthCicd = (overrides: Record<string, unknown> = FEATURE_SETS.allOn, onWarn?: (m: string) => void) =>
  synthCase({ name: "frontend-cicd", overrides, onWarn }, "frontend");

/** Terraform JSON wraps a single block in an array */
const first = (value: any): any => (Array.isArray(value) ? value[0] : value);
const branchFilterOf = (synth: any): string[] =>
  first(first(first(one(synth, "azuredevops_build_definition").ci_trigger).override).branch_filter).include;

const CICD_TYPES = [
  "aws_codebuild_project",
  "aws_codebuild_webhook",
  "aws_cloudwatch_log_group",
  "google_cloudbuild_trigger",
  "google_cloudbuildv2_repository",
  "azuredevops_build_definition",
  "azuredevops_serviceendpoint_azurerm",
  "azurerm_federated_identity_credential",
];

const hasCicdResources = (synth: any): boolean =>
  CICD_TYPES.some((type) => Object.keys(resourcesOf(synth, type)).length > 0);

afterEach(() => {
  Object.assign(frontendCicdConfig, structuredClone(savedCicd));
  frontendSiteConfigs.splice(0, frontendSiteConfigs.length, ...structuredClone(savedSites));
});

describe("flag off", () => {
  test("no CI/CD resources and no CodeBuild, Cloud Build or Azure DevOps provider", () => {
    const off = { clouds: Object.fromEntries(CLOUDS.map((c) => [c, { ...allOn[c], features: { ...allOn[c].features, frontendCicd: false } }])) };
    const synth = synthCicd(off);
    expect(hasCicdResources(synth)).toBe(false);
    expect(synth.provider?.azuredevops).toBeUndefined();
    expect(Object.keys(resourcesOf(synth, "null_resource")).filter((k) => k.includes("fe-cicd"))).toEqual([]);
    expect(Object.keys(resourcesOf(synth, "aws_iam_role"))).not.toContain("aws-fe-cicd-feweb-role");
  });
});

describe("each cloud alone", () => {
  test("AWS: CodeBuild project, webhook and log group; no Google or Azure CI/CD", () => {
    const synth = synthCicd(onlyCloud("aws"));
    expect(one(synth, "aws_codebuild_project").name).toBe("multicloud-aws-frontend-cicd-feweb");
    expect(one(synth, "aws_codebuild_webhook")).toBeDefined();
    expect(one(synth, "aws_cloudwatch_log_group").retention_in_days).toBe(30);
    expect(resourcesOf(synth, "google_cloudbuild_trigger")).toEqual({});
    expect(resourcesOf(synth, "azuredevops_serviceendpoint_azurerm")).toEqual({});
  });

  test("Google: Cloud Build trigger only", () => {
    const synth = synthCicd(onlyCloud("google"));
    expect(one(synth, "google_cloudbuild_trigger")).toBeDefined();
    expect(resourcesOf(synth, "aws_codebuild_project")).toEqual({});
    expect(resourcesOf(synth, "azuredevops_serviceendpoint_azurerm")).toEqual({});
  });

  test("Azure: Azure DevOps pipeline and service connection only", () => {
    const synth = synthCicd(onlyCloud("azure"));
    expect(one(synth, "azuredevops_build_definition")).toBeDefined();
    expect(one(synth, "azuredevops_serviceendpoint_azurerm")).toBeDefined();
    expect(first(first(one(synth, "azuredevops_build_definition").ci_trigger).override).path_filter).toEqual([{}]);
    expect(resourcesOf(synth, "aws_codebuild_project")).toEqual({});
    expect(resourcesOf(synth, "google_cloudbuild_trigger")).toEqual({});
  });
});

test("all three clouds: one CI/CD per cloud", () => {
  const synth = synthCicd();
  expect(one(synth, "aws_codebuild_project")).toBeDefined();
  expect(one(synth, "google_cloudbuild_trigger")).toBeDefined();
  expect(one(synth, "azuredevops_build_definition")).toBeDefined();
});

describe("flag on without a built site", () => {
  test("warns and creates nothing for the cloud whose static site is off", () => {
    const warnings: string[] = [];
    const overrides = {
      clouds: {
        ...allOn,
        aws: { ...allOn.aws, features: { ...allOn.aws.features, frontend: false } },
      },
    };
    const synth = synthCicd(overrides, (m) => warnings.push(m));
    expect(warnings.some((w) => w.includes("clouds.aws") && w.includes('does not build site "feweb"'))).toBe(true);
    expect(resourcesOf(synth, "aws_codebuild_project")).toEqual({});
    expect(resourcesOf(synth, "aws_iam_role")).toEqual({});
    expect(one(synth, "google_cloudbuild_trigger")).toBeDefined();
  });

  test("a cloud with the flag on but no static site entry warns and creates nothing", () => {
    const warnings: string[] = [];
    frontendSiteConfigs[0].clouds = { ...frontendSiteConfigs[0].clouds, google: undefined };
    const synth = synthCicd(FEATURE_SETS.allOn, (m) => warnings.push(m));
    expect(warnings.filter((w) => w.includes("clouds.google"))).toHaveLength(1);
    expect(resourcesOf(synth, "google_cloudbuild_trigger")).toEqual({});
  });
});

test("the site must be a built site when the flag is on", () => {
  frontendCicdConfig.site = "nope";
  expect(() => synthCicd()).toThrow("is not a built site");
});

describe("no VPC", () => {
  test("the CodeBuild project has no vpc_config and no privileged mode", () => {
    const project = one(synthCicd(onlyCloud("aws")), "aws_codebuild_project");
    expect(project.vpc_config).toBeUndefined();
    expect(first(project.environment).privileged_mode).toBe(false);
    expect(first(project.artifacts).type).toBe("NO_ARTIFACTS");
    expect(first(project.source).buildspec).toBe("buildspec.yml");
    expect(first(first(project.source).auth).type).toBe("CODECONNECTIONS");
  });

  test("the environment variables are S3_BUCKET and CLOUDFRONT_DISTRIBUTION_ID", () => {
    const project = one(synthCicd(onlyCloud("aws")), "aws_codebuild_project");
    const variables = first(project.environment).environment_variable;
    expect(variables.map((v: any) => v.name).sort()).toEqual(["CLOUDFRONT_DISTRIBUTION_ID", "S3_BUCKET"]);
    const bucket = variables.find((v: any) => v.name === "S3_BUCKET");
    expect(bucket.value).toContain("aws_s3_bucket.aws-static-feweb-bucket");
  });
});

describe("branch filter per environment", () => {
  test("dev: webhook and Cloud Build trigger use the exact branch", () => {
    const synth = synthCicd();
    const filters = one(synth, "aws_codebuild_webhook").filter_group[0].filter;
    expect(filters).toContainEqual({ type: "HEAD_REF", pattern: "^refs/heads/(dev)$" });
    expect(first(first(one(synth, "google_cloudbuild_trigger").repository_event_config).push).branch).toBe("^(dev)$");
    expect(branchFilterOf(synth)).toEqual(["dev"]);
  });

  test("another environment's branch list is used", () => {
    frontendCicdConfig.branches = ["staging"];
    const synth = synthCicd();
    const filters = one(synth, "aws_codebuild_webhook").filter_group[0].filter;
    expect(filters).toContainEqual({ type: "HEAD_REF", pattern: "^refs/heads/(staging)$" });
    expect(branchFilterOf(synth)).toEqual(["staging"]);
  });
});

describe("policies are limited to the site's resources", () => {
  test("AWS role: the log group, the connection, the bucket and the distribution only", () => {
    const synth = synthCicd(onlyCloud("aws"));
    const policy = policiesOf(synth)[0];
    const resources: string[] = policy.Statement.flatMap((s: any) => s.Resource);
    expect(resources.some((r) => r.includes("aws_s3_bucket.aws-static-feweb-bucket"))).toBe(true);
    expect(resources.some((r) => r.includes("aws_cloudfront_distribution."))).toBe(true);
    expect(resources.some((r) => r.includes("aws_cloudwatch_log_group."))).toBe(true);
    expect(resources.some((r) => r.includes("data.aws_codestarconnections_connection."))).toBe(true);
    expect(resources).not.toContain("*");
    const actions: string[] = policy.Statement.flatMap((s: any) => s.Action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "codeconnections:GetConnection",
        "codeconnections:GetConnectionToken",
        "codeconnections:UseConnection",
        "s3:ListBucket",
        "s3:GetBucketLocation",
        "s3:PutObject",
        "s3:GetObject",
        "s3:DeleteObject",
        "cloudfront:CreateInvalidation",
      ]),
    );
    expect(actions.some((a) => a.startsWith("s3:") && !["s3:ListBucket", "s3:GetBucketLocation", "s3:PutObject", "s3:GetObject", "s3:DeleteObject"].includes(a))).toBe(false);
  });

  test("Google: the project logWriter, and objectAdmin and legacyBucketReader on the site's bucket only", () => {
    const synth = synthCicd(onlyCloud("google"));
    const member = "google-fe-cicd-feweb-sa";
    const project = Object.values<any>(resourcesOf(synth, "google_project_iam_member")).find((m) =>
      m.member.includes(member),
    );
    expect(project.role).toBe("roles/logging.logWriter");
    expect(project.project).toBe("multicloud-sitevpn-project");
    const buckets = Object.values<any>(resourcesOf(synth, "google_storage_bucket_iam_member")).filter((m) =>
      m.member.includes(member),
    );
    for (const bucket of buckets) {
      expect(bucket.bucket).toContain("google_storage_bucket.google-static-feweb-bucket");
    }
    // gcloud storage rsync needs storage.buckets.get, which objectAdmin does not include
    expect(buckets.map((b) => b.role).sort()).toEqual(["roles/storage.legacyBucketReader", "roles/storage.objectAdmin"]);
    expect(first(one(synth, "google_cloudbuild_trigger").substitutions)._GCS_BUCKET ?? one(synth, "google_cloudbuild_trigger").substitutions._GCS_BUCKET).toContain(
      "google_storage_bucket.google-static-feweb-bucket",
    );
  });

  test("Azure: Storage Blob Data Contributor on the site's storage account only", () => {
    const synth = synthCicd(onlyCloud("azure"));
    const role = Object.values<any>(resourcesOf(synth, "azurerm_role_assignment")).find((r) =>
      r.principal_id.includes("azure-fe-cicd-feweb-identity"),
    );
    expect(role.scope).toContain("azurerm_storage_account.azure-static-feweb-storage");
    expect(role.role_definition_name).toBe("Storage Blob Data Contributor");
  });
});

describe("AWS IAM propagation wait", () => {
  test("a null_resource waits 30 seconds after the role policy, and the CodeBuild project depends on it", () => {
    const synth = synthCicd(onlyCloud("aws"));
    const wait = resourcesOf(synth, "null_resource")["aws-fe-cicd-policy-wait-feweb"];
    expect(wait).toBeDefined();
    expect(wait.triggers.policy).toContain("aws_iam_role_policy.aws-fe-cicd-feweb-policy");
    expect(first(wait.provisioner)["local-exec"].command).toBe("sleep 30");
    expect(one(synth, "aws_codebuild_project").depends_on).toContain("null_resource.aws-fe-cicd-policy-wait-feweb");
  });
});

test("the Azure federated credential is wired to the service connection, with no secret", () => {
  const synth = synthCicd(onlyCloud("azure"));
  const endpoint = one(synth, "azuredevops_serviceendpoint_azurerm");
  expect(endpoint.service_endpoint_authentication_scheme).toBe("WorkloadIdentityFederation");
  expect(endpoint.service_endpoint_name).toBe("frontend-deploy");
  expect(endpoint.credentials.serviceprincipalid).toContain("azurerm_user_assigned_identity.");
  const credential = one(synth, "azurerm_federated_identity_credential");
  expect(credential.issuer).toContain("azuredevops_serviceendpoint_azurerm.");
  expect(credential.issuer).toContain("workload_identity_federation_issuer");
  expect(credential.subject).toContain("workload_identity_federation_subject");
  expect(credential.audience).toEqual(["api://AzureADTokenExchange"]);
  expect(JSON.stringify(synth)).not.toMatch(/serviceprincipalkey|client_secret/);
});

test("the Azure pipeline gets STORAGE_ACCOUNT and the hosted pool, and the endpoint is authorized for it", () => {
  const synth = synthCicd(onlyCloud("azure"));
  const pipeline = one(synth, "azuredevops_build_definition");
  expect(pipeline.agent_pool_name).toBe("Azure Pipelines");
  expect(pipeline.variable).toContainEqual(
    expect.objectContaining({ name: "STORAGE_ACCOUNT", value: expect.stringContaining("azurerm_storage_account.azure-static-feweb-storage") }),
  );
  const auths = Object.values<any>(resourcesOf(synth, "azuredevops_pipeline_authorization"));
  expect(auths.some((a) => a.type === "endpoint" && a.resource_id.includes("azuredevops_serviceendpoint_azurerm."))).toBe(true);
});

test("the Google trigger runs as its own service account", () => {
  const synth = synthCicd(onlyCloud("google"));
  const sa = one(synth, "google_service_account");
  expect(sa.account_id).toBe("multicloud-google-fe-cicd-fewe");
  expect(one(synth, "google_cloudbuild_trigger").service_account).toContain("google_service_account.");
  expect(one(synth, "google_cloudbuild_trigger").filename).toBe("cloudbuild.yaml");
});

test("the frontend stack synthesizes without the backend (CDKTN_STACKS=base,frontend)", () => {
  const synth = synthCicd();
  expect(synth.terraform.backend.local.path).toContain("frontend.tfstate");
  expect(Object.keys(resourcesOf(synth, "aws_codebuild_project")).length).toBeGreaterThan(0);
  const source = fs.readFileSync(path.join(__dirname, "../../src/stacks/frontend/cicd.ts"), "utf8");
  expect(source).not.toMatch(/stacks\/backend|config\/backend/);
  for (const file of fs.readdirSync(path.join(__dirname, "../../src/config/frontend")).filter((f) => f.endsWith(".ts"))) {
    const text = fs.readFileSync(path.join(__dirname, "../../src/config/frontend", file), "utf8");
    expect(text).not.toMatch(/config\/backend/);
  }
});
