/**
 * Google GitHub deploy identity (FE-01 PR6b): keyless deployment from a GitHub
 * environment through a workload identity pool, scoped to one repository and
 * environment, with objectAdmin on the static site bucket.
 */
import { Testing } from "cdktn";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { createGoogleGithubDeployIdentity } from "../../src/constructs/frontend/googlegithubdeploy";
import { GITHUB_OIDC_ISSUER } from "../../src/constructs/frontend/deliverytypes";

/** Synthesized JSON of a bare scope (Testing.synthScope returns a string) */
const synthOf = (fn: (scope: any) => void): any => JSON.parse(Testing.synthScope(fn) as unknown as string);

const resourcesOf = (synth: any, type: string): [string, any][] =>
  Object.entries(synth.resource?.[type] ?? {});

const deploySynth = () =>
  synthOf((scope) => {
    const google = new GoogleProvider(scope, "google", { project: "p", region: "asia-northeast1" });
    createGoogleGithubDeployIdentity(scope, google, {
      id: "feweb",
      project: "p",
      poolId: "gh-pool",
      providerId: "gh-provider",
      serviceAccountId: "gh-deploy-feweb",
      owner: "o",
      repository: "r",
      environment: "dev",
      target: { bucketName: "feweb-bucket" },
    });
  });

describe("createGoogleGithubDeployIdentity", () => {
  test("creates one pool, one provider and one service account", () => {
    const synth = deploySynth();
    expect(resourcesOf(synth, "google_iam_workload_identity_pool")).toHaveLength(1);
    expect(resourcesOf(synth, "google_iam_workload_identity_pool_provider")).toHaveLength(1);
    expect(resourcesOf(synth, "google_service_account")).toHaveLength(1);
  });

  test("pool and provider IDs, and the provider points at the pool", () => {
    const synth = deploySynth();
    const [poolId, pool] = resourcesOf(synth, "google_iam_workload_identity_pool")[0];
    const [, provider] = resourcesOf(synth, "google_iam_workload_identity_pool_provider")[0];
    expect(pool.workload_identity_pool_id).toBe("gh-pool");
    expect(poolId).toContain("google-gh-deploy-feweb");
    expect(provider.workload_identity_pool_provider_id).toBe("gh-provider");
    expect(provider.workload_identity_pool_id).toContain(poolId);
  });

  test("OIDC issuer, attribute mapping and attribute condition", () => {
    const [, provider] = resourcesOf(deploySynth(), "google_iam_workload_identity_pool_provider")[0];
    expect(provider.oidc.issuer_uri).toBe(GITHUB_OIDC_ISSUER);
    expect(provider.attribute_mapping).toEqual({
      "google.subject": "assertion.sub",
      "attribute.repository": "assertion.repository",
      "attribute.environment": "assertion.environment",
    });
    expect(provider.attribute_condition).toBe(
      'assertion.repository == "o/r" && assertion.environment == "dev"',
    );
  });

  test("workloadIdentityUser member is the environment subject of the pool", () => {
    const synth = deploySynth();
    const [, member] = resourcesOf(synth, "google_service_account_iam_member").find(
      ([, m]) => m.role === "roles/iam.workloadIdentityUser",
    )!;
    expect(member.member).toMatch(/^principal:\/\/iam\.googleapis\.com\/.+\/subject\/repo:o\/r:environment:dev$/);
    expect(member.member).toContain("/subject/repo:o/r:environment:dev");
    expect(member.member).toContain("google_iam_workload_identity_pool.");
  });

  test("bucket objectAdmin binding for the service account on the target bucket", () => {
    const synth = deploySynth();
    const [, binding] = resourcesOf(synth, "google_storage_bucket_iam_member")[0];
    expect(binding.bucket).toBe("feweb-bucket");
    expect(binding.role).toBe("roles/storage.objectAdmin");
    expect(binding.member).toMatch(/^serviceAccount:.+/);
    expect(binding.member).toContain("google_service_account.");
  });

  test("returns the provider name and the service account email", () => {
    let result: { workloadIdentityProviderName: string; serviceAccountEmail: string } | undefined;
    synthOf((scope) => {
      const google = new GoogleProvider(scope, "google", { project: "p", region: "asia-northeast1" });
      result = createGoogleGithubDeployIdentity(scope, google, {
        id: "feweb",
        project: "p",
        poolId: "gh-pool",
        providerId: "gh-provider",
        serviceAccountId: "gh-deploy-feweb",
        owner: "o",
        repository: "r",
        environment: "dev",
        target: { bucketName: "feweb-bucket" },
      });
    });
    // Outside a resolved stack the values are unresolved Terraform tokens
    expect(result!.workloadIdentityProviderName).toMatch(/^\$\{TfToken\[/);
    expect(result!.serviceAccountEmail).toMatch(/^\$\{TfToken\[/);
  });
});
