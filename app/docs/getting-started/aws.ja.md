# AWS の準備

[English](aws.md) · [はじめに](../getting-started.ja.md)

## 権限を付ける

**使うとき**: AWS を使う環境を deploy する前に、アカウントごとに 1 回。使う機能ごとに、必要な権限が増えます。

### 基本のコマンド

1. cdktn の IAM ユーザーに、使う機能の権限を付けます（コンソールまたは CLI）。機能と権限の対応は [権限の一覧](#権限の一覧) を見てください。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `not authorized to perform: scheduler:CreateSchedule` | 変更履歴の削除ジョブの権限がない | `AmazonEventBridgeSchedulerFullAccess` を付ける |
| `listing tags for EventBridge Rule ... AccessDeniedException` | ビルドの結果のメールの権限がない | `AmazonEventBridgeFullAccess` を付ける |
| `not authorized to perform: codeconnections:ListConnections`（`cdktn diff`） | CodeBuild 用の `codeconnections` の権限がない | [権限の一覧](#権限の一覧) の CodeBuild / ECR の JSON を付ける |
| `not authorized to perform: wafv2:...` / `cloudfront:...` | WAF か回数制限の権限がない | [権限の一覧](#権限の一覧) の該当の権限を付ける |
| `AccessDenied ... wafv2:ListTagsForResource` | `wafv2:*` か `elasticloadbalancing:SetWebACL` がない | 両方を付ける。Web ACL が tainted になっていれば、`cdktf.out/stacks/<stack>` で `terraform untaint <address>` を実行してから、もう一度 deploy する |

### 補足

- cdktn の IAM ユーザーは、コンテナの `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` のユーザーです（[環境ファイルを作りコンテナを起動する](../getting-started.ja.md#環境ファイルを作りコンテナを起動する)）。
- 権限の反映に数分かかることがあります。

## GitHub との接続

**使うとき**: `cicd` を使う AWS の環境を deploy する前に、1 回。GitHub の承認はブラウザで行います。

### 基本のコマンド

1. 名前をシェルに設定します（後で [設定ファイルを書く](../getting-started.ja.md#設定ファイルを書く) で、同じ値を書きます）。
   ```bash
   # アプリのリポジトリ
   GITHUB_OWNER=Otazoman
   GITHUB_REPO=multipleclouds-api-app
   FRONTEND_REPO=multipleclouds-frontend-app   # frontendCicd を使うときだけ（owner は $GITHUB_OWNER）
   # AWS
   AWS_REGION=ap-northeast-1
   AWS_CONNECTION_NAME=multicloud-github
   ```
2. 接続を作ります（ホスト）。作った直後は `PENDING` です。
   ```bash
   AWS_CONNECTION_ARN="$(aws codeconnections create-connection \
     --region "$AWS_REGION" --provider-type GitHub \
     --connection-name "$AWS_CONNECTION_NAME" \
     --query ConnectionArn --output text)"
   echo "$AWS_CONNECTION_ARN"
   ```
3. ブラウザで承認します（CLI では完了できません）。同じリージョンの AWS コンソールで操作します。
   1. **Developer Tools** → **Settings** → **Connections** を開き、作った接続を選びます。
   2. **Update pending connection** を選びます。求められたら GitHub にサインインし、**AWS Connector for GitHub** を承認します。
   3. **Install a new app** を選び、アカウント `$GITHUB_OWNER` を選びます。**Only select repositories** → `$GITHUB_REPO`（`frontendCicd` を使うなら `$FRONTEND_REPO` も）→ **Install** を選びます。
   4. コンソールに戻り、**Connect** を選びます。
4. 状態を確認します（ホスト）。`AVAILABLE` と表示されれば完了です。
   ```bash
   aws codeconnections get-connection --region "$AWS_REGION" \
     --connection-arn "$AWS_CONNECTION_ARN" \
     --query Connection.ConnectionStatus --output text
   ```
5. GitHub の **Settings** → **Applications** → **Installed GitHub Apps** → **AWS Connector for GitHub** → **Configure** を開き、**Repository access** に `$GITHUB_REPO` が含まれているかを確かめます。`frontendCicd` を使うなら `$FRONTEND_REPO` も含まれている必要があります。同じ画面に承認待ちの要求（**Review request**）があれば承認します。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `OAuthProviderException`（CodeBuild のプロジェクト作成） | GitHub App の対象に、リポジトリがない | 手順 5 で `$GITHUB_REPO`（と `$FRONTEND_REPO`）を追加する |
| `OAuthProviderException: Failed to create webhook. GitHub API limit reached or permission issue` | App の権限の要求が承認されていない | 手順 5 の **Review request** を承認する |
| `OAuthProviderException: User is not authorized to access connection` | `codeconnections`（`GetConnectionToken` を含む）の権限がない | [権限の一覧](#権限の一覧) の JSON を付ける |
| 状態が `AVAILABLE` にならない | ブラウザの承認が完了していない | 手順 3 をやり直す |

### 補足

- `frontendCicd` を有効にしたクラウドでは、フロントエンドのリポジトリ `Otazoman/multipleclouds-frontend-app`（`src/config/frontend/cicd.ts`）も、この接続の App の対象に入れます。接続は新しく作りません。
- 接続の名前は、[設定ファイルを書く](../getting-started.ja.md#設定ファイルを書く) の `codebuild.codeConnectionName` に書きます（既定は `multicloud-github`）。ARN は plan のときに名前から引きます。

## 権限の一覧

### 機能と権限

| 機能 | 付ける権限 |
|---|---|
| ECS | ECS の権限と、Application Auto Scaling の権限（下の JSON） |
| EFS | `AmazonElasticFileSystemFullAccess` |
| 変更履歴の削除ジョブ（`apiContainerConfig.journalPrune.enabled`） | `AmazonEventBridgeSchedulerFullAccess` |
| 死活監視（`alerting`） | Route 53 のヘルスチェックの権限（例: `AmazonRoute53FullAccess`）と、us-east-1 の CloudWatch と SNS の権限 |
| ビルドの結果のメール（`alerting` と `cicd`） | `AmazonEventBridgeFullAccess` |
| CodeBuild / ECR | `IAMFullAccess` と、下の JSON |
| フロントエンドの静的サイト（`src/config/frontend/aws/`） | CloudFront（サイトごとに 1 つのディストリビューション）、S3、ACM（us-east-1）、Route 53、us-east-1 の CloudWatch と SNS |
| API の WAF（`api.aws.enabled`） | `wafv2:*` と `elasticloadbalancing:SetWebACL`。回数制限を使うなら、下の CloudFront Function の権限も付ける |
| フロントエンドの WAF（`frontend.aws.enabled`） | us-east-1 の CLOUDFRONT スコープの `wafv2:*`。配信の更新には、静的サイトの CloudFront の権限を使う |

WAF か回数制限が ON のときだけ必要です。回数制限の CloudFront Function の権限は、`cloudfront:CreateFunction`、`cloudfront:UpdateFunction`、`cloudfront:PublishFunction`、`cloudfront:DescribeFunction`、`cloudfront:GetFunction`、`cloudfront:DeleteFunction`、`cloudfront:ListFunctions` です。

### ECS の JSON

```json
{
  "Effect": "Allow",
  "Action": "application-autoscaling:*",
  "Resource": "*"
}
```

### CodeBuild / ECR の JSON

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

`codeconnections` の文は、cdktn が GitHub の接続を名前（`codeConnectionName`）で探し、CodeBuild のプロジェクトと webhook に設定するために必要です。`codestar-connections` は `codeconnections` の旧名です。両方の名前を付けます。
