/**
 * AWS GitHub deploy role (FE-01 PR6b): src/constructs/frontend/awsgithubdeploy.ts.
 * Checks the OIDC provider (create / existing), the trust policy conditions and
 * the inline policy's actions and resources, on a bare synthesized scope.
 */
import { Testing } from "cdktn";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { createAwsGithubDeployRole } from "../../src/constructs/frontend/awsgithubdeploy";
import { AwsDeliveryTarget, GITHUB_OIDC_ISSUER } from "../../src/constructs/frontend/deliverytypes";

/** Synthesized JSON of a bare scope (Testing.synthScope returns a string) */
const synthOf = (fn: (scope: any) => void): any => JSON.parse(Testing.synthScope(fn) as unknown as string);

const target: AwsDeliveryTarget = {
  bucketName: "example-bucket",
  bucketArn: "arn:aws:s3:::example-bucket",
  distributionId: "EXAMPLE",
  distributionArn: "arn:aws:cloudfront::distribution/EXAMPLE",
};

const subject = "repo:example-owner/example-repo:environment:dev";

const build = (oidcProvider: "create" | "existing") =>
  synthOf((scope) => {
    const provider = new AwsProvider(scope, "aws", { region: "ap-northeast-1" });
    createAwsGithubDeployRole(scope, provider, {
      id: "feweb",
      oidcProvider,
      roleName: "feweb-gh-deploy",
      subject,
      target,
      tags: { ManagedBy: "CDKTN" },
    });
  });

/** Resources of the synthesized stack, by Terraform resource type */
const resourcesOf = (stack: any, type: string): Record<string, any> =>
  stack.resource?.[type] ?? {};

const dataOf = (stack: any, type: string): Record<string, any> =>
  stack.data?.[type] ?? {};

/** Parsed trust policy of the role (the policy is a JSON string) */
const trustPolicyOf = (stack: any): any => {
  const roles = Object.values(resourcesOf(stack, "aws_iam_role"));
  expect(roles).toHaveLength(1);
  return JSON.parse((roles[0] as any).assume_role_policy);
};

const inlinePolicyOf = (stack: any): any => {
  const policies = Object.values(resourcesOf(stack, "aws_iam_role_policy"));
  expect(policies).toHaveLength(1);
  return JSON.parse((policies[0] as any).policy);
};

describe("createAwsGithubDeployRole", () => {
  describe("oidcProvider: create", () => {
    const stack = build("create");

    it("creates the GitHub OIDC provider with the issuer URL and client ID", () => {
      const providers = Object.values(resourcesOf(stack, "aws_iam_openid_connect_provider")) as any[];
      expect(providers).toHaveLength(1);
      expect(providers[0].url).toBe(GITHUB_OIDC_ISSUER);
      expect(providers[0].client_id_list).toEqual(["sts.amazonaws.com"]);
      expect(providers[0].tags).toEqual({ ManagedBy: "CDKTN" });
    });

    it("does not look the provider up", () => {
      expect(dataOf(stack, "aws_iam_openid_connect_provider")).toEqual({});
    });

    it("trusts the subject with aud and sub conditions", () => {
      const statement = trustPolicyOf(stack).Statement[0];
      expect(statement.Effect).toBe("Allow");
      expect(statement.Action).toBe("sts:AssumeRoleWithWebIdentity");
      expect(statement.Condition.StringEquals).toEqual({
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": subject,
      });
    });

    it("names the role and tags it", () => {
      const roles = Object.values(resourcesOf(stack, "aws_iam_role")) as any[];
      expect(roles[0].name).toBe("feweb-gh-deploy");
      expect(roles[0].tags).toEqual({ ManagedBy: "CDKTN" });
    });
  });

  describe("oidcProvider: existing", () => {
    const stack = build("existing");

    it("looks the provider up by the issuer URL and creates no provider resource", () => {
      const lookups = Object.values(dataOf(stack, "aws_iam_openid_connect_provider")) as any[];
      expect(lookups).toHaveLength(1);
      expect(lookups[0].url).toBe(GITHUB_OIDC_ISSUER);
      expect(resourcesOf(stack, "aws_iam_openid_connect_provider")).toEqual({});
    });

    it("uses the looked-up provider as the federated principal", () => {
      const federated = trustPolicyOf(stack).Statement[0].Principal.Federated;
      expect(federated).toContain("data.aws_iam_openid_connect_provider.");
      expect(federated).toContain(".arn");
    });
  });

  describe("inline policy", () => {
    const stack = build("create");
    const statements = (): any[] => inlinePolicyOf(stack).Statement;

    it("allows listing the bucket", () => {
      const s = statements().find((x) => x.Action.includes("s3:ListBucket"));
      expect(s).toBeDefined();
      expect(s.Action).toEqual(["s3:ListBucket"]);
      expect(s.Resource).toEqual(["arn:aws:s3:::example-bucket"]);
    });

    it("allows get, put and delete on the bucket's objects", () => {
      const s = statements().find((x) => Array.isArray(x.Action) && x.Action.includes("s3:GetObject"));
      expect(s.Action).toEqual(["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]);
      expect(s.Resource).toEqual(["arn:aws:s3:::example-bucket/*"]);
    });

    it("allows invalidating the distribution", () => {
      const s = statements().find((x) => Array.isArray(x.Action) && x.Action.includes("cloudfront:CreateInvalidation"));
      expect(s.Action).toEqual(["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]);
      expect(s.Resource).toEqual(["arn:aws:cloudfront::distribution/EXAMPLE"]);
    });

    it("grants nothing else", () => {
      expect(statements()).toHaveLength(3);
    });
  });
});
