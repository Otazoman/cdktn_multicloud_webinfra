/**
 * GitHub deploy environment of the frontend delivery (FE-01 PR6b): the
 * environment, its branch policy, and one actions_environment_variable per
 * variable.
 */
import { Testing } from "cdktn";
import { GithubProvider } from "@cdktn/provider-github/lib/provider";
import { createGithubDeployEnvironment } from "../../src/constructs/frontend/githubenvironment";

/** Synthesized JSON of a bare scope (Testing.synthScope returns a string) */
const synthOf = (fn: (scope: any) => void): any => JSON.parse(Testing.synthScope(fn) as unknown as string);

const params = {
  id: "feweb",
  repository: "web-repo",
  environment: "prod",
  branch: "main",
  variables: { ZETA_VAR: "z-value", alpha_var: "a-value" },
};

const synth = synthOf((scope) => {
  const provider = new GithubProvider(scope, "github", { owner: "o" });
  createGithubDeployEnvironment(scope, provider, params);
});

const resources = (type: string): Record<string, any> => synth.resource?.[type] ?? {};
const onlyOf = (type: string): any => {
  const entries = Object.values(resources(type));
  expect(entries).toHaveLength(1);
  return entries[0];
};

describe("createGithubDeployEnvironment", () => {
  test("creates the repository environment with custom branch policies only", () => {
    const env = onlyOf("github_repository_environment");
    expect(env.repository).toBe("web-repo");
    expect(env.environment).toBe("prod");
    expect(env.deployment_branch_policy).toEqual({
      protected_branches: false,
      custom_branch_policies: true,
    });
  });

  test("restricts deployments to the configured branch", () => {
    const policy = onlyOf("github_repository_environment_deployment_policy");
    expect(policy.repository).toBe("web-repo");
    expect(policy.environment).toBe("${github_repository_environment.github-deploy-feweb-environment.environment}");
    expect(policy.branch_pattern).toBe("main");
  });

  test("creates one actions environment variable per entry, with name and value", () => {
    const variables = Object.values(resources("github_actions_environment_variable"));
    expect(variables).toHaveLength(2);

    const byName = Object.fromEntries(variables.map((v: any) => [v.variable_name, v]));
    // environment refers to the environment resource (Terraform reference)
    expect(byName.ZETA_VAR).toMatchObject({ repository: "web-repo", environment: "${github_repository_environment.github-deploy-feweb-environment.environment}", value: "z-value" });
    expect(byName.alpha_var).toMatchObject({ repository: "web-repo", environment: "${github_repository_environment.github-deploy-feweb-environment.environment}", value: "a-value" });
  });

  test("prefixes construct IDs with github-deploy-<id>", () => {
    const ids = Object.keys(resources("github_repository_environment"))
      .concat(Object.keys(resources("github_repository_environment_deployment_policy")))
      .concat(Object.keys(resources("github_actions_environment_variable")));
    expect(ids.length).toBe(4);
    for (const id of ids) {
      expect(id).toMatch(/^github-deploy-feweb/);
    }
  });
});
