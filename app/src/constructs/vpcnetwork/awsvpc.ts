import { DefaultRouteTable } from "@cdktn/provider-aws/lib/default-route-table"; // ★ DefaultRouteTable をインポート ★
import { Ec2InstanceConnectEndpoint } from "@cdktn/provider-aws/lib/ec2-instance-connect-endpoint";
import { Eip } from "@cdktn/provider-aws/lib/eip";
import { InternetGateway } from "@cdktn/provider-aws/lib/internet-gateway";
import { NatGateway } from "@cdktn/provider-aws/lib/nat-gateway";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Route } from "@cdktn/provider-aws/lib/route";
import { RouteTable } from "@cdktn/provider-aws/lib/route-table";
import { RouteTableAssociation } from "@cdktn/provider-aws/lib/route-table-association";
import { SecurityGroup } from "@cdktn/provider-aws/lib/security-group";
import { SecurityGroupRule } from "@cdktn/provider-aws/lib/security-group-rule";
import { Subnet } from "@cdktn/provider-aws/lib/subnet";
import { Vpc as AwsVpc } from "@cdktn/provider-aws/lib/vpc";
import { Resource } from "@cdktn/provider-null/lib/resource";
import { Construct } from "constructs";
import { resourceName, idPart } from "../../utils/naming";

interface SubnetConfig {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  cidrBlock: string;
  az: string;
  name: string;
  type: string;
  tags?: { [key: string]: string };
}

interface SecurityGroupRuleConfig {
  fromPort: number;
  toPort: number;
  protocol: string;
  cidrBlocks?: string[];
  /**
   * Ingress only: security groups (names in the same configuration) whose
   * members may connect, e.g. only the ALB
   */
  sourceSecurityGroupNames?: string[];
  ipv6CidrBlocks?: string[];
  description?: string;
}

interface SecurityGroupConfig {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  resourcetype: string;
  name: string;
  tags?: { [key: string]: string };
  ingress: SecurityGroupRuleConfig[];
  egress: SecurityGroupRuleConfig[];
}

interface ec2InstanceConnectEndpointsConfig {
  enable: boolean;
  endpointName: string;
  securityGroupNames: string[];
}

interface AwsResourcesParams {
  vpcCidrBlock: string;
  vpcName: string;
  /** Default: <project>-aws-igw */
  internetGatewayName?: string;
  vpcTags?: { [key: string]: string };
  subnets: SubnetConfig[];
  securityGroups: SecurityGroupConfig[];
  defaultRouteTableName: string;
  ec2ICEndpoint: ec2InstanceConnectEndpointsConfig;
  natGateway: {
    enable: boolean;
    name: string;
    /** Default: <project>-aws-nat-eip */
    eipName?: string;
    tags?: { [key: string]: string };
  };
  routeTables: {
    public: {
      name: string;
      associatedSubnetNames: string[];
      tags?: { [key: string]: string };
    };
    private: {
      name: string;
      associatedSubnetNames: string[];
      tags?: { [key: string]: string };
    };
  };
}

export function createAwsVpcResources(
  scope: Construct,
  provider: AwsProvider,
  params: AwsResourcesParams,
) {
  // vpc
  const vpc = new AwsVpc(scope, "awsVpc", {
    provider: provider,
    cidrBlock: params.vpcCidrBlock,
    enableDnsHostnames: true,
    enableDnsSupport: true,
    tags: {
      Name: params.vpcName,
      ...(params.vpcTags || {}),
    },
  });

  // Internet Gateway
  const igw = new InternetGateway(scope, "internetGateway", {
    provider: provider,
    vpcId: vpc.id,
    tags: {
      Name: resourceName(params.internetGatewayName, "aws", "igw"),
    },
  });

  // subnets
  const subnets: Subnet[] = [];
  const subnetsByName: Record<string, Subnet> = {};
  // Construct ID key per subnet name (route table associations follow it)
  const subnetIdKeys: Record<string, string> = Object.fromEntries(
    params.subnets.map((s) => [s.name, s.key ?? s.name]),
  );
  const publicSubnets: Subnet[] = [];
  const privateSubnets: Subnet[] = [];

  params.subnets.forEach((subnetConfig) => {
    const subnetResource = new Subnet(scope, `awsSubnet-${idPart(subnetConfig.key ?? subnetConfig.name)}`, {
      provider: provider,
      vpcId: vpc.id,
      cidrBlock: subnetConfig.cidrBlock,
      availabilityZone: subnetConfig.az,
      tags: {
        Name: subnetConfig.name,
        ...(subnetConfig.tags || {}),
      },
    });
    subnets.push(subnetResource);
    subnetsByName[subnetConfig.name] = subnetResource;

    subnetConfig.type === "public"
      ? publicSubnets.push(subnetResource)
      : privateSubnets.push(subnetResource);
  });

  // Default Route Table add name
  new DefaultRouteTable(scope, "defaultRouteTable", {
    provider: provider,
    defaultRouteTableId: vpc.defaultRouteTableId,
    tags: {
      Name: params.defaultRouteTableName,
    },
  });

  // Public Route Table
  const publicRouteTable = new RouteTable(scope, "publicRouteTable", {
    provider: provider,
    vpcId: vpc.id,
    tags: {
      Name: params.routeTables.public.name,
      ...(params.routeTables.public.tags || {}),
    },
  });

  new Route(scope, "publicInternetRoute", {
    provider: provider,
    routeTableId: publicRouteTable.id,
    destinationCidrBlock: "0.0.0.0/0",
    gatewayId: igw.id,
  });

  params.routeTables.public.associatedSubnetNames.forEach(
    (subnetName) => {
      const subnet = subnetsByName[subnetName];
      if (subnet) {
        new RouteTableAssociation(scope, `publicSubnetAssociation-${idPart(subnetIdKeys[subnetName])}`, {
          provider: provider,
          subnetId: subnet.id,
          routeTableId: publicRouteTable.id,
        });
      }
    },
  );

  let natGateway: NatGateway | undefined;

  // Elastic IP for NAT Gateway
  if (params.natGateway.enable) {
    const eip = new Eip(scope, "AwsNatGatewayEip", {
      provider: provider,
      tags: {
        Name: resourceName(params.natGateway.eipName, "aws", "nat-eip"),
      },
    });

    // NAT Gateway
    natGateway = new NatGateway(scope, "AwsNatGateway", {
      provider: provider,
      allocationId: eip.id,
      subnetId: publicSubnets[0].id,
      tags: {
        Name: params.natGateway.name,
        ...(params.natGateway.tags || {}),
      },
    });
  }

  // Private Route Table
  const privateRouteTable = new RouteTable(scope, "privateRouteTable", {
    provider: provider,
    vpcId: vpc.id,
    tags: {
      Name: params.routeTables.private.name,
      ...(params.routeTables.private.tags || {}),
    },
  });

  if (natGateway) {
    new Route(scope, "privateNatGatewayRoute", {
      provider: provider,
      routeTableId: privateRouteTable.id,
      destinationCidrBlock: "0.0.0.0/0",
      natGatewayId: natGateway.id,
    });
  }

  params.routeTables.private.associatedSubnetNames.forEach(
    (subnetName) => {
      const subnet = subnetsByName[subnetName];
      if (subnet) {
        new RouteTableAssociation(scope, `privateSubnetAssociation-${idPart(subnetIdKeys[subnetName])}`, {
          provider: provider,
          subnetId: subnet.id,
          routeTableId: privateRouteTable.id,
        });
      }
    },
  );

  // security groups
  const securityGroups = params.securityGroups.map((sgConfig) => {
    const sg = new SecurityGroup(scope, `awsSecurityGroup-${idPart(sgConfig.key ?? sgConfig.name)}`, {
      provider: provider,
      vpcId: vpc.id,
      name: sgConfig.name,
      ingress:
        sgConfig.ingress.length > 0
          ? sgConfig.ingress.map((rule) => ({
              fromPort: rule.fromPort,
              toPort: rule.toPort,
              protocol: rule.protocol,
              cidrBlocks: rule.cidrBlocks || [],
              ipv6CidrBlocks: rule.ipv6CidrBlocks,
              description: rule.description,
            }))
          : [],
      egress:
        sgConfig.egress.length > 0
          ? sgConfig.egress.map((rule) => ({
              fromPort: rule.fromPort,
              toPort: rule.toPort,
              protocol: rule.protocol,
              cidrBlocks: rule.cidrBlocks ?? [],
              ipv6CidrBlocks: rule.ipv6CidrBlocks,
              description: rule.description,
            }))
          : [],
      tags: {
        Name: sgConfig.name,
        ...(sgConfig.tags || {}),
      },
    });
    return sg;
  });

  // Ingress from other security groups, once they all exist (any order)
  params.securityGroups.forEach((sgConfig, index) => {
    sgConfig.ingress.forEach((rule, ruleIndex) => {
      if (!rule.sourceSecurityGroupNames) return;
      const ids = rule.sourceSecurityGroupNames.map((name) => {
        const sourceIndex = params.securityGroups.findIndex((s) => s.name === name);
        if (sourceIndex < 0) {
          throw new Error(`Security group "${sgConfig.name}": source security group "${name}" not found`);
        }
        return securityGroups[sourceIndex].id;
      });
      securityGroups[index].addOverride(`ingress.${ruleIndex}.security_groups`, ids);
    });
  });

  const firstSubnet = subnets[0];
  const securityGroupMapping = Object.fromEntries(
    securityGroups.map((sg, index) => [
      `${params.securityGroups[index].name}`,
      sg.id,
    ]),
  );

  // Provide a mapping of security group name -> SecurityGroup resource
  const securityGroupsByName: Record<string, SecurityGroup> =
    Object.fromEntries(
      securityGroups.map((sg, index) => [
        params.securityGroups[index].name,
        sg,
      ]),
    );

  // EC2 Instance Connect Endpoint
  let ec2InstanceConnectEndpoint: Ec2InstanceConnectEndpoint | undefined;
  if (params.ec2ICEndpoint.enable) {
    ec2InstanceConnectEndpoint = new Ec2InstanceConnectEndpoint(
      scope,
      "ec2InstanceConnectEndpoint",
      {
        provider: provider,
        subnetId: firstSubnet.id,
        securityGroupIds: params.ec2ICEndpoint.securityGroupNames.map(
          (name) => securityGroupMapping[name],
        ),
        tags: {
          Name: params.ec2ICEndpoint.endpointName,
        },
      },
    );

    // Add instance connect SG to EC2 security group
    const ec2SecurityGroup = securityGroups.find(
      (_, index) => params.securityGroups[index].resourcetype === "ec2",
    );

    if (ec2InstanceConnectEndpoint && ec2SecurityGroup) {
      const rule = new SecurityGroupRule(
        scope,
        `ec2InstanceConnectIngressRule-${params.ec2ICEndpoint.securityGroupNames[0]}-22-tcp`,
        {
          provider: provider,
          type: "ingress",
          fromPort: 22,
          toPort: 22,
          protocol: "tcp",
          sourceSecurityGroupId:
            securityGroupMapping[params.ec2ICEndpoint.securityGroupNames[0]],
          securityGroupId: ec2SecurityGroup.id,
          description: "Allow SSH from EC2 Instance Connect Endpoint",
          dependsOn: [ec2InstanceConnectEndpoint, ec2SecurityGroup],
          lifecycle: {
            createBeforeDestroy: true,
            ignoreChanges: ["security_group_id", "source_security_group_id"],
          },
        },
      );
      ec2SecurityGroup.addOverride("lifecycle.ignore_changes", ["ingress"]);
      new Resource(scope, `ec2-connect-rule-guard`, {
        dependsOn: [rule],
        triggers: {
          sg_id: ec2SecurityGroup.id,
          last_updated: "static-last-updated-value",
        },
      });
    }
  }

  return {
    vpc,
    subnets,
    subnetsByName,
    publicSubnets,
    privateSubnets,
    igw,
    natGateway,
    publicRouteTable,
    privateRouteTable,
    // Backwards-compatible: array of SecurityGroup resources
    securityGroups,
    // Mapping name -> SecurityGroup resource (used by privatezone/orchestrator)
    securityGroupsByName,
    // Mapping name -> security group id
    securityGroupMapping,
    ec2InstanceConnectEndpoint,
  };
}
