import { CloudbuildTrigger } from "@cdktn/provider-google/lib/cloudbuild-trigger";
import { Cloudbuildv2Repository } from "@cdktn/provider-google/lib/cloudbuildv2-repository";
import { ProjectIamMember } from "@cdktn/provider-google/lib/project-iam-member";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { ServiceAccount } from "@cdktn/provider-google/lib/service-account";
import { StorageBucketIamMember } from "@cdktn/provider-google/lib/storage-bucket-iam-member";
import { Construct } from "constructs";
import { branchPattern } from "../../utils/branchpattern";
import { GoogleDeliveryTarget } from "./deliverytypes";

/** Cloud Build trigger that builds the frontend site and uploads it to the site's bucket */
export interface GoogleFrontendCicdParams {
  /** Construct ID part (idPart(name)) */
  id: string;
  project: string;
  /** Region of the connection, the repository link and the trigger */
  location: string;
  /** Name of the Cloud Build GitHub connection (2nd gen) in `location` */
  connectionName: string;
  /** Repository name (linked to the connection) */
  repositoryName: string;
  /** HTTPS clone URL of the repository */
  remoteUri: string;
  /** Exact branch names whose pushes start the build */
  branches: string[];
  /** Build definition in the repository (cloudbuild.yaml) */
  filename: string;
  /** Account ID of the service account the build runs as */
  serviceAccountId: string;
  /** Name of the trigger */
  triggerName: string;
  /** Bucket the build may upload to */
  target: GoogleDeliveryTarget;
}

/**
 * Cloud Build trigger of the frontend site, running as a dedicated service
 * account: logWriter on the project, and objectAdmin and legacyBucketReader on
 * the site's bucket only.
 */
export function createGoogleFrontendCicd(
  scope: Construct,
  provider: GoogleProvider,
  params: GoogleFrontendCicdParams,
): { trigger: CloudbuildTrigger; serviceAccount: ServiceAccount } {
  const prefix = `google-fe-cicd-${params.id}`;

  const serviceAccount = new ServiceAccount(scope, `${prefix}-sa`, {
    provider,
    project: params.project,
    accountId: params.serviceAccountId,
    displayName: `Cloud Build trigger ${params.triggerName}`,
  });
  const member = `serviceAccount:${serviceAccount.email}`;

  const logWriter = new ProjectIamMember(scope, `${prefix}-sa-log-writer`, {
    provider,
    project: params.project,
    role: "roles/logging.logWriter",
    member,
  });

  const bucketAdmin = new StorageBucketIamMember(scope, `${prefix}-bucket-admin`, {
    provider,
    bucket: params.target.bucketName,
    role: "roles/storage.objectAdmin",
    member,
  });

  // `gcloud storage rsync` reads the bucket itself first (storage.buckets.get),
  // which objectAdmin does not include
  const bucketReader = new StorageBucketIamMember(scope, `${prefix}-bucket-reader`, {
    provider,
    bucket: params.target.bucketName,
    role: "roles/storage.legacyBucketReader",
    member,
  });

  const repository = new Cloudbuildv2Repository(scope, `${prefix}-repo`, {
    provider,
    project: params.project,
    location: params.location,
    parentConnection: `projects/${params.project}/locations/${params.location}/connections/${params.connectionName}`,
    name: params.repositoryName,
    remoteUri: params.remoteUri,
  });

  const trigger = new CloudbuildTrigger(scope, `${prefix}-trigger`, {
    provider,
    project: params.project,
    location: params.location,
    name: params.triggerName,
    serviceAccount: serviceAccount.id,
    repositoryEventConfig: {
      repository: repository.id,
      push: { branch: branchPattern(params.branches) },
    },
    filename: params.filename,
    substitutions: {
      _GCS_BUCKET: params.target.bucketName,
    },
    dependsOn: [logWriter, bucketAdmin, bucketReader],
  });

  return { trigger, serviceAccount };
}
