// ---------------------------------------------------------------------------
// Delivery of a frontend site from GitHub Actions (FE-01 PR6,
// app/docs/ai/feat05_frontend_design.md §16.4). The site's repository builds it
// once and deploys it to every cloud of the site over OpenID Connect (no
// stored keys). cdktn creates, per cloud, an identity that the repository's
// GitHub environment can use, and the GitHub environment with the Variables
// the workflow reads.
//
// GitHub sign-in (GitHub App, installed on the repository only, with
// Administration and Environments write and Metadata read): GITHUB_APP_ID,
// GITHUB_APP_INSTALLATION_ID and GITHUB_APP_PEM_FILE (the private key's
// content on one line, newlines written as \n, in single quotes; compose.yaml
// reads .env.<env> without a shell) in .env.<env>. The GitHub provider reads
// them itself, so the key never enters the synthesized configuration.
// ---------------------------------------------------------------------------

import { byEnv } from "../environment";

export interface FrontendDeliverySettings {
  /**
   * false: nothing is created. Turn it on once the repository and the GitHub
   * App exist (the deploy fails otherwise).
   */
  enabled: boolean;
  /** Logical name (construct IDs and default resource names) */
  name: string;
  github: {
    /** Owner (user or organization) of the repository */
    owner: string;
    /** Repository name */
    repository: string;
    /** GitHub environment of this deployment environment */
    environment: string;
    /** Only this branch can deploy to the environment (deployment branch policy) */
    branch: string;
  };
  /** Frontend site delivered (name in src/config/frontend/sites.ts) */
  site: string;
  aws: {
    /**
     * GitHub's OpenID Connect provider (token.actions.githubusercontent.com):
     * one per AWS account. "create": cdktn creates it; "existing": it is
     * looked up (created by hand or by another tool).
     */
    oidcProvider: "create" | "existing";
  };
  google: {
    /**
     * Workload identity pool ID (4-32: lowercase letters, digits, hyphens).
     * A deleted pool keeps its ID for 30 days, so the ID carries a date:
     * change it before building again within 30 days of a destroy.
     */
    workloadIdentityPoolId: string;
    /** Provider ID in the pool (4-32 characters) */
    workloadIdentityProviderId: string;
  };
  /**
   * Resource names (default: <PROJECT_NAME>-<cloud>-<type>-<name>; the
   * Google service account ID is at most 30 characters).
   */
  names?: {
    awsRole?: string;
    googleServiceAccount?: string;
    azureIdentity?: string;
  };
}

export const frontendDeliveryConfig: FrontendDeliverySettings = {
  enabled: byEnv({ default: false }),
  name: "feweb",
  github: {
    owner: "Otazoman",
    repository: "multipleclouds-frontend-app",
    environment: byEnv({ default: "dev", stg: "stg", prod: "prod" }),
    branch: byEnv({ default: "dev", stg: "staging", prod: "prod" }),
  },
  site: "feweb",
  aws: {
    oidcProvider: "create",
  },
  google: {
    workloadIdentityPoolId: "fe-github-2026-1213",
    workloadIdentityProviderId: "github",
  },
  names: {},
};
