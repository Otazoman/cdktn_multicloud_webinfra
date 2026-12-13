/**
 * Delivery of a frontend site from GitHub Actions (FE-01 PR6b):
 * src/stacks/frontend/delivery.ts, configured by src/config/frontend/delivery.ts.
 * Uses the committed example site feweb with every cloud on, and the
 * configuration mutated in memory (restored after each test).
 */
import { frontendDeliveryConfig } from "../../src/config/frontend/delivery";
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";

const savedDelivery = structuredClone(frontendDeliveryConfig);

const resourcesOf = (synth: any, type: string): Record<string, any> => synth.resource?.[type] ?? {};
const dataOf = (synth: any, type: string): Record<string, any> => synth.data?.[type] ?? {};
const one = (synth: any, type: string): any => {
  const all = Object.values(resourcesOf(synth, type));
  expect(all).toHaveLength(1);
  return all[0];
};

/** Name of the environment variable in a github_actions_environment_variable resource */
const variablesOf = (synth: any): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const variable of Object.values<any>(resourcesOf(synth, "github_actions_environment_variable"))) {
    result[variable.variable_name] = variable.value;
  }
  return result;
};

const synthDelivery = (overrides: Record<string, unknown> = FEATURE_SETS.allOn) =>
  synthCase({ name: "frontend-delivery", overrides }, "frontend");

const enable = () => {
  frontendDeliveryConfig.enabled = true;
};

const SUBJECT = "repo:Otazoman/multipleclouds-frontend-app:environment:dev";

afterEach(() => {
  Object.assign(frontendDeliveryConfig, structuredClone(savedDelivery));
});

describe("default (enabled: false)", () => {
  test("creates no GitHub, AWS OIDC or Google workload identity resources", () => {
    expect(frontendDeliveryConfig.enabled).toBe(false);
    const synth = synthDelivery();
    const json = JSON.stringify(synth);
    expect(json).not.toContain('"github_');
    expect(synth.provider?.github).toBeUndefined();
    expect(resourcesOf(synth, "aws_iam_openid_connect_provider")).toEqual({});
    expect(resourcesOf(synth, "google_iam_workload_identity_pool")).toEqual({});
    expect(resourcesOf(synth, "github_repository_environment")).toEqual({});
  });
});

describe("enabled with every cloud on", () => {
  let synth: any;
  beforeAll(() => {
    Object.assign(frontendDeliveryConfig, structuredClone(savedDelivery), { enabled: true });
    synth = synthDelivery();
  });
  afterAll(() => {
    Object.assign(frontendDeliveryConfig, structuredClone(savedDelivery));
  });

  test("the GitHub provider is for the configured owner, signed in by the App (no key in the output)", () => {
    expect(synth.provider.github).toEqual([{ owner: "Otazoman", app_auth: {} }]);
    expect(synth.terraform.required_providers.github.source).toBe("integrations/github");
  });

  test("one environment with custom branch policies and the deployment policy of the branch", () => {
    const environment = one(synth, "github_repository_environment");
    expect(environment.environment).toBe("dev");
    expect(environment.repository).toBe("multipleclouds-frontend-app");
    expect(environment.deployment_branch_policy).toEqual({ protected_branches: false, custom_branch_policies: true });
    const policy = one(synth, "github_repository_environment_deployment_policy");
    expect(policy.branch_pattern).toBe("dev");
    expect(policy.environment).toContain("github_repository_environment.");
  });

  test("the 12 variables reference the resources of each cloud", () => {
    const variables = variablesOf(synth);
    expect(Object.keys(variables).sort()).toEqual(
      [
        "AWS_ROLE_ARN",
        "AWS_REGION",
        "AWS_S3_BUCKET",
        "AWS_CLOUDFRONT_DISTRIBUTION_ID",
        "GCP_PROJECT",
        "GCP_WORKLOAD_IDENTITY_PROVIDER",
        "GCP_SERVICE_ACCOUNT",
        "GCS_BUCKET",
        "AZURE_CLIENT_ID",
        "AZURE_TENANT_ID",
        "AZURE_SUBSCRIPTION_ID",
        "AZURE_STORAGE_ACCOUNT",
      ].sort(),
    );
    expect(variables.AWS_ROLE_ARN).toContain("aws_iam_role.");
    expect(variables.AWS_S3_BUCKET).toContain("aws_s3_bucket.aws-static-feweb-bucket");
    expect(variables.AWS_CLOUDFRONT_DISTRIBUTION_ID).toContain("aws_cloudfront_distribution.");
    expect(variables.GCS_BUCKET).toContain("google_storage_bucket.google-static-feweb-bucket");
    expect(variables.GCP_WORKLOAD_IDENTITY_PROVIDER).toContain("google_iam_workload_identity_pool_provider.");
    expect(variables.GCP_SERVICE_ACCOUNT).toContain("google_service_account.");
    expect(variables.AZURE_CLIENT_ID).toContain("azurerm_user_assigned_identity.");
    expect(variables.AZURE_TENANT_ID).toContain("azurerm_user_assigned_identity.");
    expect(variables.AZURE_SUBSCRIPTION_ID).toContain("data.azurerm_client_config.");
    expect(variables.AZURE_STORAGE_ACCOUNT).toContain("azurerm_storage_account.azure-static-feweb-storage");
  });

  test("the AWS role trusts only the environment's subject", () => {
    const role = one(synth, "aws_iam_role");
    const trust = JSON.parse(role.assume_role_policy);
    expect(trust.Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"]).toBe(SUBJECT);
  });

  test("the Google pool has the configured ID", () => {
    expect(one(synth, "google_iam_workload_identity_pool").workload_identity_pool_id).toBe(
      frontendDeliveryConfig.google.workloadIdentityPoolId,
    );
    expect(frontendDeliveryConfig.google.workloadIdentityPoolId).toBe("fe-github-2026-1213");
  });

  test("the Azure federated credential uses the same subject", () => {
    expect(one(synth, "azurerm_federated_identity_credential").subject).toBe(SUBJECT);
  });
});

test("aws.oidcProvider existing: the provider is looked up, not created", () => {
  Object.assign(frontendDeliveryConfig, structuredClone(savedDelivery), { enabled: true });
  frontendDeliveryConfig.aws.oidcProvider = "existing";
  const synth = synthDelivery();
  expect(resourcesOf(synth, "aws_iam_openid_connect_provider")).toEqual({});
  const lookup = Object.values<any>(dataOf(synth, "aws_iam_openid_connect_provider"));
  expect(lookup).toHaveLength(1);
  expect(lookup[0].url).toBe("https://token.actions.githubusercontent.com");
});

test("a site that is not built throws", () => {
  enable();
  frontendDeliveryConfig.site = "nope";
  expect(() => synthDelivery()).toThrow("is not a built site");
});

describe("invalid Google workload identity pool ID", () => {
  test.each(["GCP-bad", "abc", "gcp-something"])("%s throws", (poolId) => {
    enable();
    frontendDeliveryConfig.google.workloadIdentityPoolId = poolId;
    expect(() => synthDelivery()).toThrow("must be 4-32");
  });
});

test("only AWS builds the site: only the AWS_* variables are set", () => {
  enable();
  const allOn = FEATURE_SETS.allOn.clouds as Record<string, any>;
  const synth = synthDelivery({
    ...FEATURE_SETS.allOn,
    clouds: {
      aws: allOn.aws,
      google: { ...allOn.google, enabled: false },
      azure: { ...allOn.azure, enabled: false },
    },
  });
  const names = Object.keys(variablesOf(synth));
  expect(names.sort()).toEqual(["AWS_CLOUDFRONT_DISTRIBUTION_ID", "AWS_REGION", "AWS_ROLE_ARN", "AWS_S3_BUCKET"]);
  expect(resourcesOf(synth, "google_iam_workload_identity_pool")).toEqual({});
  expect(resourcesOf(synth, "azurerm_federated_identity_credential")).toEqual({});
});
