import { ActionsEnvironmentVariable } from "@cdktn/provider-github/lib/actions-environment-variable";
import { GithubProvider } from "@cdktn/provider-github/lib/provider";
import { RepositoryEnvironment } from "@cdktn/provider-github/lib/repository-environment";
import { RepositoryEnvironmentDeploymentPolicy } from "@cdktn/provider-github/lib/repository-environment-deployment-policy";
import { Construct } from "constructs";

/** GitHub deploy environment of a frontend site (FE-01 PR6b) */
export interface GithubDeployEnvironmentParams {
  /** Construct ID part */
  id: string;
  /** Repository name (the owner comes from the provider) */
  repository: string;
  environment: string;
  /** Only this branch may deploy to the environment */
  branch: string;
  /**
   * Environment variables (not secrets): they are stored in plain text in the
   * Terraform state and visible to the repository's readers.
   */
  variables: Record<string, string>;
}

/**
 * Creates a GitHub deploy environment restricted to one branch, with the
 * given environment variables. The variables are not secrets.
 */
export function createGithubDeployEnvironment(
  scope: Construct,
  provider: GithubProvider,
  params: GithubDeployEnvironmentParams,
): { environment: RepositoryEnvironment } {
  const prefix = `github-deploy-${params.id}`;

  const environment = new RepositoryEnvironment(scope, `${prefix}-environment`, {
    provider,
    repository: params.repository,
    environment: params.environment,
    deploymentBranchPolicy: {
      protectedBranches: false,
      customBranchPolicies: true,
    },
  });

  new RepositoryEnvironmentDeploymentPolicy(scope, `${prefix}-branch-policy`, {
    provider,
    repository: params.repository,
    environment: environment.environment,
    branchPattern: params.branch,
  });

  Object.keys(params.variables)
    .sort()
    .forEach((name) => {
      new ActionsEnvironmentVariable(scope, `${prefix}-variable-${name.toLowerCase()}`, {
        provider,
        repository: params.repository,
        environment: environment.environment,
        variableName: name,
        value: params.variables[name],
      });
    });

  return { environment };
}
