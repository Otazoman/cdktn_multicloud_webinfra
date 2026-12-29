/**
 * Secrets Manager secrets (FEAT-01). Created when clouds.aws.features.dbs is
 * enabled.
 *
 * cdktn creates each secret with a dummy value (initialValue). The real
 * value is set from the work VM with the AWS CLI (docs/operations.md,
 * "Set or change the database passwords"); Terraform ignores later changes of the value.
 */
export const awsSecretsConfig = {
  /** Dummy value stored by cdktn. Kept in the Terraform state. */
  initialValue: "CHANGE_ME",
  /**
   * Days a deleted secret can be restored (0: delete immediately, 7-30).
   * With 7-30, the same name cannot be reused until the period ends.
   */
  recoveryWindowInDays: 0,
  secrets: [
    {
      key: "db-api-password",
      // name: omitted → <PROJECT_NAME>-aws-secret-db-api-password
      description: "Password of the role the API connects as (DB_PASSWORD)",
    },
    {
      key: "db-repl-password",
      description:
        "Password of the role the other databases connect as (logical replication)",
    },
    // origin-verify-token (API-23) is added when ORIGIN_VERIFY_TOKEN is set,
    // with that value (src/config/shared/apicontainer.ts originVerify)
  ] as { key: string; name?: string; description: string }[],
};
