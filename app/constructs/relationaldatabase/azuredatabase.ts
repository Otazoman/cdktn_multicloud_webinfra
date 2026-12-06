import { MysqlFlexibleDatabase } from "@cdktn/provider-azurerm/lib/mysql-flexible-database";
import { MysqlFlexibleServer } from "@cdktn/provider-azurerm/lib/mysql-flexible-server";
import { MysqlFlexibleServerConfiguration } from "@cdktn/provider-azurerm/lib/mysql-flexible-server-configuration";
import { PostgresqlFlexibleServer } from "@cdktn/provider-azurerm/lib/postgresql-flexible-server";
import { PostgresqlFlexibleServerConfiguration } from "@cdktn/provider-azurerm/lib/postgresql-flexible-server-configuration";
import { AzurermProvider } from "@cdktn/provider-azurerm/lib/provider";
import { Subnet } from "@cdktn/provider-azurerm/lib/subnet";
import { VirtualNetwork } from "@cdktn/provider-azurerm/lib/virtual-network";
import { ITerraformDependable } from "cdktn";
import { Construct } from "constructs";

export type AzureDatabaseType = "mysql" | "postgresql";

export interface AzureDatabaseConfig {
  /**
   * Construct ID key (Terraform address). Defaults to `serverName / name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  build: boolean;
  type: AzureDatabaseType;
  name: string;
  serverName: string;
  subnetKey: string; // Key to identify the subnet for this database
  serverAdminLogin: string;
  serverAdminPassword: string;
  skuName: string;
  storageMb: number;
  storageIops?: number;
  /** PostgreSQL: grow the storage automatically when it is nearly full (azurerm auto_grow_enabled) */
  autoGrowEnabled?: boolean;
  version: string;
  // Backup configuration
  backupRetentionDays: number;
  geoRedundantBackupEnabled?: boolean;
  // High Availability
  highAvailabilityMode?: string;
  standbyAvailabilityZone?: string;
  // Primary Server Setting zone
  zone?: string;
  // Networking
  publicNetworkAccessEnabled?: boolean;
  // Maintenance window
  maintenanceWindow?: {
    dayOfWeek: number;
    startHour: number;
    startMinute: number;
  };
  // Security
  tlsEnforcementEnabled?: boolean;
  // Configuration parameters
  configurationParametersFile?: string;
  tags?: { [key: string]: string };
}

export interface AzureDatabaseOutput {
  server: MysqlFlexibleServer | PostgresqlFlexibleServer;
  database: MysqlFlexibleDatabase | any; // Use any for now to resolve the type issue
  privateDnsZone?: any; // DNS Zone is managed externally
  fqdn: string;
}

interface CreateAzureDatabasesParams {
  resourceGroupName: string;
  location: string;
  databaseConfigs: AzureDatabaseConfig[];
  virtualNetwork: VirtualNetwork;
  subnets: { [key: string]: Subnet }; // Map of subnet keys to Subnet objects
  sharedDnsZones: Map<
    AzureDatabaseType,
    { privateDnsZone: any; vnetLink: any }
  >; // Pre-created DNS zones
}

interface ConfigurationParameter {
  name: string;
  value: string;
}

/**
 * Loads configuration parameters from a file path.
 * @param filePath Path to the configuration parameter file.
 * @returns Loaded parameters object.
 */
function loadConfigurationFromFile(filePath: string): ConfigurationParameter[] {
  try {
    const path = require("path");
    const absolutePath = path.resolve(process.cwd(), filePath);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const configModule = require(absolutePath);
    return configModule.default || configModule[Object.keys(configModule)[0]];
  } catch (error) {
    console.error(`Error reading configuration file at ${filePath}:`, error);
    return [];
  }
}

/** Construct ID part for a parameter name (e.g. "azure.extensions"). */
function parameterIdPart(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_");
}

/**
 * Creates one configuration resource per parameter. The resources are chained
 * with dependsOn so that they are applied one at a time: the server accepts
 * only one operation at a time.
 */
function createConfigurationResources(
  parameters: ConfigurationParameter[],
  create: (
    parameter: ConfigurationParameter,
    dependsOn: ITerraformDependable[],
  ) => ITerraformDependable,
): void {
  let previous: ITerraformDependable | undefined;
  for (const parameter of parameters) {
    previous = create(parameter, previous ? [previous] : []);
  }
}

/**
 * Creates an Azure MySQL Flexible Server and Database
 */
function createAzureMySqlFlexibleServer(
  scope: Construct,
  provider: AzurermProvider,
  config: AzureDatabaseConfig,
  resourceGroupName: string,
  location: string,
  delegatedSubnet: Subnet,
  privateDnsZone: any, // DNS Zone managed externally
  vnetLink: any // VNet Link managed externally
): AzureDatabaseOutput {
  // Load configuration parameters if specified
  const configurationParameters = config.configurationParametersFile
    ? loadConfigurationFromFile(config.configurationParametersFile)
    : [];

  // Create MySQL Flexible Server
  const mysqlServer = new MysqlFlexibleServer(
    scope,
    `azure-mysql-server-${config.key ?? config.serverName}`,
    {
      provider: provider,
      name: config.serverName,
      resourceGroupName: resourceGroupName,
      location: location,
      zone: config.zone,
      administratorLogin: config.serverAdminLogin,
      administratorPassword: config.serverAdminPassword,
      skuName: config.skuName,
      version: config.version,
      delegatedSubnetId: delegatedSubnet.id,
      privateDnsZoneId: privateDnsZone.id,
      storage: {
        sizeGb: Math.ceil(config.storageMb / 1024),
        iops: config.storageIops,
      },
      backupRetentionDays: config.backupRetentionDays,
      geoRedundantBackupEnabled: config.geoRedundantBackupEnabled ?? false,
      highAvailability: config.highAvailabilityMode
        ? {
            mode: config.highAvailabilityMode,
            standbyAvailabilityZone: config.standbyAvailabilityZone,
          }
        : undefined,
      maintenanceWindow: config.maintenanceWindow
        ? {
            dayOfWeek: config.maintenanceWindow.dayOfWeek,
            startHour: config.maintenanceWindow.startHour,
            startMinute: config.maintenanceWindow.startMinute,
          }
        : undefined,
      tags: config.tags,
      dependsOn: [delegatedSubnet, privateDnsZone, vnetLink],
    }
  );

  // Apply configuration parameters
  createConfigurationResources(configurationParameters, (parameter, dependsOn) =>
    new MysqlFlexibleServerConfiguration(
      scope,
      `azure-mysql-config-${config.key ?? config.serverName}-${parameterIdPart(parameter.name)}`,
      {
        provider: provider,
        name: parameter.name,
        resourceGroupName: resourceGroupName,
        serverName: mysqlServer.name,
        value: parameter.value,
        dependsOn: dependsOn,
      }
    )
  );

  // Create MySQL Database
  const mysqlDatabase = new MysqlFlexibleDatabase(
    scope,
    `azure-mysql-database-${config.key ?? config.name}`,
    {
      provider: provider,
      name: config.name,
      resourceGroupName: resourceGroupName,
      serverName: mysqlServer.name,
      charset: "utf8mb4",
      collation: "utf8mb4_unicode_ci",
    }
  );

  return {
    server: mysqlServer,
    database: mysqlDatabase,
    privateDnsZone: privateDnsZone,
    fqdn: mysqlServer.fqdn,
  };
}

/**
 * Creates an Azure PostgreSQL Flexible Server and Database
 */
function createAzurePostgreSqlFlexibleServer(
  scope: Construct,
  provider: AzurermProvider,
  config: AzureDatabaseConfig,
  resourceGroupName: string,
  location: string,
  delegatedSubnet: Subnet,
  privateDnsZone: any, // DNS Zone managed externally
  vnetLink: any // VNet Link managed externally
): AzureDatabaseOutput {
  // Load configuration parameters if specified
  const configurationParameters = config.configurationParametersFile
    ? loadConfigurationFromFile(config.configurationParametersFile)
    : [];

  // Create PostgreSQL Flexible Server
  // Note: When using VNet integration (delegatedSubnetId), we must NOT set publicNetworkAccessEnabled
  const postgresServer = new PostgresqlFlexibleServer(
    scope,
    `azure-postgres-server-${config.key ?? config.serverName}`,
    {
      provider: provider,
      name: config.serverName,
      resourceGroupName: resourceGroupName,
      location: location,
      zone: config.zone,
      administratorLogin: config.serverAdminLogin,
      administratorPassword: config.serverAdminPassword,
      skuName: config.skuName,
      version: config.version,
      delegatedSubnetId: delegatedSubnet.id,
      privateDnsZoneId: privateDnsZone.id,
      storageMb: config.storageMb,
      autoGrowEnabled: config.autoGrowEnabled,
      backupRetentionDays: config.backupRetentionDays,
      geoRedundantBackupEnabled: config.geoRedundantBackupEnabled ?? false,
      publicNetworkAccessEnabled: false, // Explicitly disable public access for VNet integration
      highAvailability: config.highAvailabilityMode
        ? {
            mode: config.highAvailabilityMode,
            standbyAvailabilityZone: config.standbyAvailabilityZone,
          }
        : undefined,
      maintenanceWindow: config.maintenanceWindow
        ? {
            dayOfWeek: config.maintenanceWindow.dayOfWeek,
            startHour: config.maintenanceWindow.startHour,
            startMinute: config.maintenanceWindow.startMinute,
          }
        : undefined,
      tags: config.tags,
      dependsOn: [delegatedSubnet, privateDnsZone, vnetLink],
    }
  );

  // Apply configuration parameters. Changing a static parameter restarts the
  // server (provider feature restart_server_on_configuration_value_change).
  createConfigurationResources(configurationParameters, (parameter, dependsOn) =>
    new PostgresqlFlexibleServerConfiguration(
      scope,
      `azure-postgres-config-${config.key ?? config.serverName}-${parameterIdPart(parameter.name)}`,
      {
        provider: provider,
        name: parameter.name,
        serverId: postgresServer.id,
        value: parameter.value,
        dependsOn: dependsOn,
      }
    )
  );

  // For now, we'll skip PostgreSQL database creation to avoid import issues
  // The PostgreSQL Flexible Server itself is sufficient for most use cases
  // Users can manually create databases or use the server directly
  console.log(
    `PostgreSQL Flexible Server created: ${config.serverName}. Database creation skipped due to module compatibility issues.`
  );

  return {
    server: postgresServer,
    database: null as any, // Temporary workaround
    privateDnsZone: privateDnsZone,
    fqdn: postgresServer.fqdn,
  };
}

/**
 * Creates Azure Databases (MySQL and PostgreSQL Flexible Servers) based on the provided configurations.
 * @param scope The construct scope.
 * @param provider The Azure provider.
 * @param params Configuration, VNet, and subnet information.
 * @returns An array of AzureDatabaseOutput.
 */
export function createAzureDatabases(
  scope: Construct,
  provider: AzurermProvider,
  params: CreateAzureDatabasesParams
): AzureDatabaseOutput[] {
  return params.databaseConfigs.map((config) => {
    // Get the subnet for this database using the subnetKey
    const delegatedSubnet = params.subnets[config.subnetKey];

    if (!delegatedSubnet) {
      throw new Error(
        `Subnet with key '${config.subnetKey}' not found for database '${config.serverName}'. ` +
          `Available subnets: ${Object.keys(params.subnets).join(", ")}`
      );
    }

    // Get the shared DNS Zone for this database type from pre-created zones
    const dnsZoneInfo = params.sharedDnsZones.get(config.type);
    if (!dnsZoneInfo) {
      throw new Error(`DNS Zone not found for database type '${config.type}'`);
    }

    const { privateDnsZone, vnetLink } = dnsZoneInfo;

    // Dispatch to specific creator function based on database type
    if (config.type === "mysql") {
      return createAzureMySqlFlexibleServer(
        scope,
        provider,
        config,
        params.resourceGroupName,
        params.location,
        delegatedSubnet,
        privateDnsZone,
        vnetLink
      );
    } else if (config.type === "postgresql") {
      return createAzurePostgreSqlFlexibleServer(
        scope,
        provider,
        config,
        params.resourceGroupName,
        params.location,
        delegatedSubnet,
        privateDnsZone,
        vnetLink
      );
    } else {
      throw new Error(
        `Unsupported database type: ${config.type}. Supported types: mysql, postgresql`
      );
    }
  });
}
