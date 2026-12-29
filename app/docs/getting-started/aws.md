# AWS

[日本語](aws.ja.md) · [Getting started](../getting-started.md)

## Grant permissions

**When**: Before you deploy an environment that uses AWS. Once per account. More permissions are needed for each feature you use.

### Basic commands

1. Grant the cdktn IAM user the permissions of the features you use (console or CLI). See [Permissions](#permissions) for the mapping of features to permissions.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `not authorized to perform: scheduler:CreateSchedule` | No permission for the journal pruning job | Grant `AmazonEventBridgeSchedulerFullAccess` |
| `listing tags for EventBridge Rule ... AccessDeniedException` | No permission for the build result emails | Grant `AmazonEventBridgeFullAccess` |
| `not authorized to perform: codeconnections:ListConnections` (from `cdktn diff`) | No `codeconnections` permission for CodeBuild | Grant the CodeBuild / ECR JSON in [Permissions](#permissions) |
| `not authorized to perform: wafv2:...` / `cloudfront:...` | No WAF or rate-limit permission | Grant the matching permission in [Permissions](#permissions) |
| `AccessDenied ... wafv2:ListTagsForResource` | Neither `wafv2:*` nor `elasticloadbalancing:SetWebACL` | Grant both. If the web ACL is then marked as tainted, run `terraform untaint <address>` in `cdktf.out/stacks/<stack>`, and deploy again |

### Notes

- The AWS IAM user is the user whose `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` are in the cdktn container ([Create the environment file and start the container](../getting-started.md#create-the-environment-file-and-start-the-container)).
- A permission change can take a few minutes to take effect.

## Connect to GitHub

**When**: Before you deploy an AWS environment that uses `cicd`. Once. The approval is done in a browser.

### Basic commands

1. Set the names in your shell. Write the same values in [Write the settings](../getting-started.md#write-the-settings) later.
   ```bash
   # Application repository
   GITHUB_OWNER=Otazoman
   GITHUB_REPO=multipleclouds-api-app
   FRONTEND_REPO=multipleclouds-frontend-app   # only for frontendCicd (owner is $GITHUB_OWNER)
   # AWS
   AWS_REGION=ap-northeast-1
   AWS_CONNECTION_NAME=multicloud-github
   ```
2. Create the connection (host). It starts in the `PENDING` state.
   ```bash
   AWS_CONNECTION_ARN="$(aws codeconnections create-connection \
     --region "$AWS_REGION" --provider-type GitHub \
     --connection-name "$AWS_CONNECTION_NAME" \
     --query ConnectionArn --output text)"
   echo "$AWS_CONNECTION_ARN"
   ```
3. Approve it in the browser (the CLI cannot complete this step). Use the AWS console in the same region.
   1. Open **Developer Tools** → **Settings** → **Connections**, and select the connection.
   2. Choose **Update pending connection**. Sign in to GitHub and authorize **AWS Connector for GitHub** if asked.
   3. Choose **Install a new app**, select the account `$GITHUB_OWNER`, then **Only select repositories** → `$GITHUB_REPO` (and `$FRONTEND_REPO` if you use `frontendCicd`) → **Install**.
   4. Back in the console, choose **Connect**.
4. Check the status (host). It shows `AVAILABLE` when the connection is ready.
   ```bash
   aws codeconnections get-connection --region "$AWS_REGION" \
     --connection-arn "$AWS_CONNECTION_ARN" \
     --query Connection.ConnectionStatus --output text
   ```
5. In GitHub, open **Settings** → **Applications** → **Installed GitHub Apps** → **AWS Connector for GitHub** → **Configure**, and confirm that **Repository access** includes `$GITHUB_REPO`. If you use `frontendCicd`, `$FRONTEND_REPO` must be included too. Accept a pending **Review request** on the same page if one is shown.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `OAuthProviderException` (creating the CodeBuild project) | The repository is not in the GitHub App's repository access | Add `$GITHUB_REPO` (and `$FRONTEND_REPO`) in step 5 |
| `OAuthProviderException: Failed to create webhook. GitHub API limit reached or permission issue` | The app's permission request is not accepted | Accept the **Review request** in step 5 |
| `OAuthProviderException: User is not authorized to access connection` | No `codeconnections` permission, including `GetConnectionToken` | Grant the JSON in [Permissions](#permissions) |
| The status does not become `AVAILABLE` | The browser approval is not complete | Repeat step 3 |

### Notes

- A cloud with `frontendCicd` on also needs the frontend repository `Otazoman/multipleclouds-frontend-app` (`src/config/frontend/cicd.ts`) in the access of this same app. No new connection is created.
- Write the connection name in `codebuild.codeConnectionName` in [Write the settings](../getting-started.md#write-the-settings) (default `multicloud-github`). The ARN is looked up by name at plan time.

## Permissions

### Features and permissions

| Feature | Permissions to grant |
|---|---|
| ECS | ECS permissions and Application Auto Scaling (JSON below) |
| EFS | `AmazonElasticFileSystemFullAccess` |
| Journal pruning job (`apiContainerConfig.journalPrune.enabled`) | `AmazonEventBridgeSchedulerFullAccess` |
| Uptime checks (`alerting`) | Route 53 health check permissions (for example `AmazonRoute53FullAccess`), and CloudWatch and SNS in us-east-1 |
| Build result emails (`alerting` and `cicd`) | `AmazonEventBridgeFullAccess` |
| CodeBuild / ECR | `IAMFullAccess` and the JSON below |
| Frontend static sites (`src/config/frontend/aws/`) | CloudFront (one distribution per site), S3, ACM (us-east-1), Route 53, CloudWatch and SNS in us-east-1 |
| API WAF (`api.aws.enabled`) | `wafv2:*` and `elasticloadbalancing:SetWebACL`. For the rate limits, also the CloudFront Function permissions below |
| Frontend WAF (`frontend.aws.enabled`) | `wafv2:*` for the CLOUDFRONT scope in us-east-1. The distributions use the CloudFront permissions that the static sites already need |

The WAF and rate-limit permissions are needed only when the WAF or the rate limits are on. The CloudFront Function permissions for the rate limits are `cloudfront:CreateFunction`, `cloudfront:UpdateFunction`, `cloudfront:PublishFunction`, `cloudfront:DescribeFunction`, `cloudfront:GetFunction`, `cloudfront:DeleteFunction` and `cloudfront:ListFunctions`.

### ECS JSON

```json
{
  "Effect": "Allow",
  "Action": "application-autoscaling:*",
  "Resource": "*"
}
```

### CodeBuild / ECR JSON

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "codebuild:CreateProject",
        "codebuild:DeleteProject",
        "codebuild:UpdateProject",
        "codebuild:BatchGetProjects",
        "codebuild:ListProjects",
        "codebuild:CreateWebhook",
        "codebuild:UpdateWebhook",
        "codebuild:DeleteWebhook"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "ecr:CreateRepository",
        "ecr:DeleteRepository",
        "ecr:DescribeRepositories",
        "ecr:PutLifecyclePolicy",
        "ecr:GetLifecyclePolicy",
        "ecr:DeleteLifecyclePolicy",
        "ecr:SetRepositoryPolicy"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "codeconnections:ListConnections",
        "codestar-connections:ListConnections"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "codeconnections:GetConnection",
        "codeconnections:GetConnectionToken",
        "codeconnections:ListTagsForResource",
        "codeconnections:PassConnection",
        "codeconnections:UseConnection",
        "codestar-connections:GetConnection",
        "codestar-connections:GetConnectionToken",
        "codestar-connections:PassConnection",
        "codestar-connections:UseConnection"
      ],
      "Resource": [
        "arn:aws:codeconnections:ap-northeast-1:*:connection/*",
        "arn:aws:codestar-connections:ap-northeast-1:*:connection/*"
      ]
    }
  ]
}
```

The `codeconnections` statements let cdktn look up the GitHub connection by name (`codeConnectionName`) and attach it to the CodeBuild project and its webhook. `codestar-connections` is the older name of the same service. Grant both names.
