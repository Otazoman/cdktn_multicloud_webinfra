import type { AlbConfig } from "../../../constructs/loadbalancer/awsalb";
import { PUBLIC_DOMAIN } from "./common";

// Health check path of the API target groups before build stage 3
// (src/config/shared/apicontainer.ts readinessProbe). From stage 3 the AWS
// container module (src/stacks/backend/clouds/aws/container.ts) sets /readyz, because
// the stage is read at synthesis, not at import.
const apiHealthCheckPath = "/";

/**
 * ALB settings: the construct's AlbConfig with security group / subnet
 * *names* (resolved to IDs by src/stacks/backend/clouds/aws/container.ts), plus DNS and
 * certificate settings.
 */
export interface AwsAlbSettings
  extends Omit<AlbConfig, "securityGroupIds" | "subnetIds"> {
  build: boolean;
  /**
   * FEAT-09 §2: the primary listener answers 403 without the X-Origin-Verify
   * header (ORIGIN_VERIFY_TOKEN, src/config/shared/apicontainer.ts originVerify),
   * so only the frontend entries reach the API. Needs the token; unset or
   * false: no check. The ALB uptime check of /readyz cannot send the header,
   * so it is skipped (src/stacks/backend/clouds/aws/monitoring.ts).
   */
  verifyOrigin?: boolean;
  securityGroupNames: string[];
  subnetNames: string[];
  dnsConfig?: { subdomain: string; fqdn?: string };
  certificateConfig?: {
    enabled: boolean;
    mode: "AWS_MANAGED" | "IMPORT";
    domains: string[];
    /** AWS_MANAGED: public zone used for DNS validation */
    validationZone?: string;
    /** IMPORT: certificate files */
    certificatePath?: string;
    privateKeyPath?: string;
    certificateChainPath?: string;
  };
}

export const albConfigs: AwsAlbSettings[] = [
  // 1. Pattern: AWS Managed Certificate (Auto-request via DNS validation)
  {
    name: "managed-https-alb",
    build: true,
    verifyOrigin: true,
    internal: false,
    securityGroupNames: ["alb-sg"],
    subnetNames: ["my-aws-vpc-public-subnet1a", "my-aws-vpc-public-subnet1c"],
    dnsConfig: {
      subdomain: PUBLIC_DOMAIN,
      fqdn: `api.${PUBLIC_DOMAIN}`,
    },
    certificateConfig: {
      enabled: true,
      mode: "AWS_MANAGED",
      domains: [`api.${PUBLIC_DOMAIN}`],
      validationZone: PUBLIC_DOMAIN,
    },
    listenerConfig: {
      name: "production-listener",
      port: 443,
      protocol: "HTTPS",
      defaultAction: {
        type: "forward",
        targetGroupName: "managed-api-tg-blue",
      },
    },
    additionalListeners: [
      {
        name: "redirect-listener",
        port: 80,
        protocol: "HTTP",
        defaultAction: {
          type: "redirect",
          redirect: { port: "443", protocol: "HTTPS", statusCode: "HTTP_301" },
        },
      },
      {
        name: "test-listener",
        port: 8080,
        protocol: "HTTP",
        defaultAction: {
          type: "forward",
          targetGroupName: "managed-api-tg-green",
        },
      },
    ],
    targetGroups: [
      {
        name: "managed-api-tg-blue",
        port: 8080,
        protocol: "HTTP",
        targetType: "ip",
        healthCheckPath: apiHealthCheckPath,
      },
      {
        name: "managed-api-tg-green",
        port: 8080,
        protocol: "HTTP",
        targetType: "ip",
        healthCheckPath: apiHealthCheckPath,
      },
    ],
    listenerRules: [],
    tags: {
      Name: "managed-https-alb",
      ManagedBy: "CDKTN",
    },
  },

  // 2. Pattern: Plain HTTP (Public IP access for Blue/Green)
  // The X-Origin-Verify value travels in clear text over HTTP: not for production.
  {
    name: "plain-http-alb",
    build: false,
    verifyOrigin: true,
    internal: false,
    securityGroupNames: ["alb-sg"],
    subnetNames: ["my-aws-vpc-public-subnet1a", "my-aws-vpc-public-subnet1c"],
    dnsConfig: {
      subdomain: "",
      fqdn: "",
    },
    certificateConfig: {
      enabled: false,
      mode: "AWS_MANAGED" as "AWS_MANAGED" | "IMPORT",
      domains: [],
      validationZone: "",
      certificatePath: undefined,
      privateKeyPath: undefined,
      certificateChainPath: undefined,
    },
    listenerConfig: {
      name: "production-listener",
      port: 80,
      protocol: "HTTP",
      defaultAction: {
        type: "forward",
        targetGroupName: "managed-api-tg-blue",
      },
    },
    additionalListeners: [
      {
        name: "test-listener",
        port: 8080,
        protocol: "HTTP",
        defaultAction: {
          type: "forward",
          targetGroupName: "managed-api-tg-green",
        },
      },
    ],
    targetGroups: [
      {
        name: "managed-api-tg-blue",
        port: 8080,
        protocol: "HTTP",
        targetType: "ip",
        healthCheckPath: apiHealthCheckPath,
      },
      {
        name: "managed-api-tg-green",
        port: 8080,
        protocol: "HTTP",
        targetType: "ip",
        healthCheckPath: apiHealthCheckPath,
      },
    ],
    listenerRules: [],
    tags: {
      Name: "plain-http-alb",
      ManagedBy: "CDKTF",
      AccessType: "IP-Only",
    },
  },
];
