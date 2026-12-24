// ---------------------------------------------------------------------------
// CI/CD of the frontend site (src/stacks/frontend/cicd.ts). Each cloud builds
// the static site from the frontend repository with its own service and
// uploads it to the cloud's own site: AWS CodeBuild, Google Cloud Build and
// Azure DevOps Pipelines. The build definitions live in the repository
// (buildspec.yml, cloudbuild.yaml, azure-pipelines.yml).
//
// A cloud gets this CI/CD only when clouds.<cloud>.features.frontendCicd is on
// (src/config/commonsettings.ts), the cloud is enabled and the cloud builds the
// site (clouds.<cloud> in src/config/frontend/sites.ts).
//
// The connections to GitHub are the ones the backend uses (docs/getting-started.md):
// the frontend repository must be covered by them; no new connection is created.
// ---------------------------------------------------------------------------

import { byEnv } from "../environment";
import { LOCATION as GOOGLE_LOCATION } from "../shared/google/common";
import { azureDevOpsConfig } from "../shared/azure/cicd";

/** Settings of the frontend CI/CD (see the comments of each field) */
export interface FrontendCicdSettings {
  /** Logical name (construct IDs and default resource names) */
  name: string;
  /** Frontend site built and uploaded (name in src/config/frontend/sites.ts, build: true) */
  site: string;
  /** GitHub repository of the frontend application */
  repository: {
    /** Owner (user or organization) of the repository */
    owner: string;
    /** Repository name */
    name: string;
  };
  /**
   * Branches whose pushes start the build, per deployment environment (exact
   * branch names). Only pushes to these branches are built and uploaded.
   */
  branches: string[];
  aws: {
    /** Name of the CodeConnections connection to GitHub (looked up by name; created by hand) */
    codeConnectionName: string;
    /** CodeBuild compute type */
    computeType: string;
    /**
     * CodeBuild image. The Node.js version of the build comes from the image: the
     * image must offer Node.js 22 (docs/operations.md).
     */
    image: string;
    /** Build definition in the repository */
    buildspec: string;
    /** Days to keep the build logs */
    logRetentionInDays: number;
  };
  google: {
    /**
     * Cloud Build GitHub connection (2nd gen) in `location`, created and
     * approved with gcloud before the deploy
     */
    connectionName: string;
    /** Region of the connection and of the trigger */
    location: string;
    /** Build definition in the repository */
    filename: string;
  };
  azure: {
    /** GitHub service connection of the Azure DevOps project (shared settings) */
    githubServiceConnectionName: string;
    /**
     * Name of the Azure DevOps service connection to the subscription (workload
     * identity federation). Must match the azureSubscription in azure-pipelines.yml.
     */
    azureServiceConnectionName: string;
    /** Build definition in the repository */
    ymlPath: string;
    /** Agent pool: the Microsoft-hosted pool (no pool to create) */
    agentPoolName: string;
  };
  /**
   * Resource names (default: <PROJECT_NAME>-<cloud>-<type>-<name>; the Google
   * service account ID is at most 30 characters).
   */
  names?: {
    awsRole?: string;
    awsProject?: string;
    googleServiceAccount?: string;
    googleTrigger?: string;
    azureIdentity?: string;
    azurePipeline?: string;
  };
}

export const frontendCicdConfig: FrontendCicdSettings = {
  name: "feweb",
  site: "feweb",
  repository: {
    owner: "Otazoman",
    name: "multipleclouds-frontend-app",
  },
  branches: byEnv<string[]>({
    default: ["dev"],
    stg: ["staging"],
    prod: ["prod"],
  }),
  aws: {
    codeConnectionName: "multicloud-github",
    computeType: "BUILD_GENERAL1_SMALL",
    // Amazon Linux 2023 standard image: offers Node.js 22 (AWS CodeBuild runtimes table)
    image: "aws/codebuild/amazonlinux-x86_64-standard:5.0",
    buildspec: "buildspec.yml",
    logRetentionInDays: 30,
  },
  google: {
    connectionName: "multicloud-github",
    location: GOOGLE_LOCATION,
    filename: "cloudbuild.yaml",
  },
  azure: {
    githubServiceConnectionName: azureDevOpsConfig.githubServiceConnectionName,
    azureServiceConnectionName: "frontend-deploy",
    ymlPath: "azure-pipelines.yml",
    agentPoolName: "Azure Pipelines",
  },
  names: {},
};
