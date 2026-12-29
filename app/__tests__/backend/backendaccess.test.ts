/**
 * Only the load balancers reach the API containers: AWS ECS from the ALB's
 * security group, Azure Container Apps from the Application Gateway subnet
 * (Cloud Run: ingress limited to the load balancer, src/constructs/container/
 * googlecloudrun.ts).
 */
import { FEATURE_SETS, synthCase } from "../../scripts/dev/synthmatrix";
import { azureAppGwConfigs } from "../../src/config/shared/azure/applicationgateways";
import { albConfigs } from "../../src/config/shared/aws/albs";
import { gcpLbConfigs } from "../../src/config/shared/google/cloudloadbalancing";

const resourcesOf = (synth: any, type: string): any[] =>
  Object.values(synth.resource?.[type] ?? {});

// These tests expect the plain HTTP Application Gateway, whatever the dev
// config builds (src/config/shared/azure/applicationgateways.ts)
// The AWS and Google tests likewise expect their HTTP load balancers
const appGwBuild = azureAppGwConfigs.map((c) => c.build);
const albBuild = albConfigs.map((c) => c.build);
const gcpLbBuild = gcpLbConfigs.map((c) => c.build);
beforeAll(() => {
  azureAppGwConfigs.forEach((c) => (c.build = c.name === "plain-http-appgw"));
  albConfigs.forEach((c) => (c.build = c.name === "plain-http-alb"));
  gcpLbConfigs.forEach((c) => (c.build = c.name === "run-regional-http-lb"));
});
afterAll(() => {
  azureAppGwConfigs.forEach((c, i) => (c.build = appGwBuild[i]));
  albConfigs.forEach((c, i) => (c.build = albBuild[i]));
  gcpLbConfigs.forEach((c, i) => (c.build = gcpLbBuild[i]));
});

let synth: any;
beforeAll(() => {
  synth = synthCase({ name: "backend-access", overrides: FEATURE_SETS.allOn });
}, 120000);

test("AWS: the ECS security group accepts the API port from the ALB only", () => {
  const ecsSg = resourcesOf(synth, "aws_security_group").find((sg) => sg.name === "ecs-sg");
  expect(ecsSg.ingress).toHaveLength(1);
  expect(ecsSg.ingress[0]).toMatchObject({ from_port: 8080, to_port: 8080, cidr_blocks: [] });
  expect(ecsSg.ingress[0].security_groups).toEqual(["${aws_security_group.awsSecurityGroup-alb-sg.id}"]);
});

test("AWS: the work VM accepts SSH from its VPC and ICMP from the three clouds only", () => {
  const vmSg = resourcesOf(synth, "aws_security_group").find((sg) => sg.name === "myaws-ec2-sg");
  expect(vmSg.ingress).toHaveLength(2);
  expect(vmSg.ingress).toEqual([
    expect.objectContaining({ protocol: "tcp", from_port: 22, to_port: 22, cidr_blocks: ["10.0.0.0/16"] }),
    expect.objectContaining({
      protocol: "icmp",
      from_port: -1,
      to_port: -1,
      cidr_blocks: ["10.0.0.0/16", "10.1.0.0/16", "10.2.0.0/16"],
    }),
  ]);
});

test("AWS: the ECS tasks get no public IP", () => {
  resourcesOf(synth, "aws_ecs_service").forEach((service) =>
    expect(service.network_configuration.assign_public_ip).toBe(false),
  );
});

test("Azure: the API Container App accepts the Application Gateway subnet only", () => {
  const app = resourcesOf(synth, "azurerm_container_app").find((a) => a.name === "backend-api-service");
  expect(app.ingress.ip_security_restriction).toEqual([
    expect.objectContaining({ action: "Allow", ip_address_range: "10.2.11.0/24" }),
  ]);
});

test("Google Cloud: the API service accepts the load balancer only", () => {
  const service = resourcesOf(synth, "google_cloud_run_v2_service").find((s) => s.name === "web-service-with-lb");
  expect(service.ingress).toBe("INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER");
});

test("the health check URL of each load balancer is printed after the deploy", () => {
  const urls = synth.output["api-health-urls"].value;
  expect(Object.keys(urls).sort()).toEqual([
    "aws:plain-http-alb",
    "azure:plain-http-appgw",
    "google:run-regional-http-lb",
  ]);
  Object.values<string>(urls).forEach((url) => expect(url).toMatch(/^http:\/\/.+\/healthz$/));
});
