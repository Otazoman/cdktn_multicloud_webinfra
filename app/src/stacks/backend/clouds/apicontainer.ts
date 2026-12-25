import { Lazy, TerraformOutput, TerraformStack } from "cdktn";
import { Construct } from "constructs";
import { apiContainerConfig } from "../../../config/shared/apicontainer";
import { replicationMonitoringConfig } from "../../../config/backend/replicationmonitoring";
import { buildStage, recordedAzureDbPrivateIp } from "../../../loaders/buildstage";
import * as settings from "../../../config/commonsettings";
import { CloudId } from "../../../config/commonsettings";
import { isCloudConnected } from "../../../config/connections";
import { isFeatureEnabled } from "../../../config/features";
import { currentEnv, EnvName } from "../../../config/environment";

const CLOUDS: CloudId[] = ["aws", "google", "azure"];

export interface ApiContainerSettings {
  /** Plain environment variables */
  environment: { name: string; value: string }[];
  /** Environment variables whose value is the app_api password secret */
  passwordVariables: string[];
}

// Each cloud's own database endpoint, per stack: without the private DNS
// the other clouds use it (AWS: the Aurora endpoint, which public DNS
// resolves to its private IP; Google Cloud: the Cloud SQL private IP)
const localDbHostsByStack = new WeakMap<TerraformStack, Partial<Record<CloudId, string>>>();

const AZURE_IP_UNSET = "azure-db-ip-not-recorded";

/** The Azure database's private IP: AZURE_DB_PRIVATE_IP, else the one recorded with the build stage */
const azureDbPrivateIp = (): string | undefined =>
  apiContainerConfig.database.azurePrivateIp ?? recordedAzureDbPrivateIp();

/**
 * Address of a peer's database for the other clouds' APIs (DB_<NODE>_HOST)
 * and for the database scripts: its private DNS name (hostZones), or without
 * the private DNS the database's own endpoint (AWS, Google Cloud: resolved
 * at the end of the synthesis, whatever order the clouds are built in) or
 * the recorded private IP (Azure, npm run build-stage -- 2 --azure-db-ip).
 */
function peerDbHost(stack: TerraformStack, peer: CloudId): string {
  const { database } = apiContainerConfig;
  if (settings.hostZones) {
    return database.privateDnsNames[peer];
  }
  if (peer === "azure") {
    const azureIp = azureDbPrivateIp();
    if (azureIp) {
      return azureIp;
    }
    if (buildStage() >= 2) {
      throw new Error(
        "A cluster without the private DNS (hostZones off) reaches the Azure database by its " +
          "private IP: record it with npm run build-stage -- <stage> --azure-db-ip <ip>. Look it " +
          "up with: az network private-dns record-set a list -g <resource group> --zone-name " +
          "privatelink.postgres.database.azure.com --query '[].aRecords[0].ipv4Address' -o tsv " +
          '(docs/operations.md, "Build an environment")',
      );
    }
    // Stage 1: the database does not exist yet (placeholder images)
    return AZURE_IP_UNSET;
  }
  return Lazy.stringValue({
    produce: () => {
      const host = localDbHostsByStack.get(stack)?.[peer];
      if (!host) {
        throw new Error(
          `A cluster without the private DNS needs the endpoint of the ${peer} database, which ` +
            `comes with the API container on ${peer} (containers feature)`,
        );
      }
      return host;
    },
  });
}

/**
 * Without the private DNS, prints the database addresses for the database
 * scripts after the deploy (application scripts/cluster-setup.sh:
 * NODE_<NODE>_HOST=... scripts/cluster-setup.sh <cloud>).
 */
function clusterSetupHostsOutput(stack: TerraformStack, nodes: CloudId[]): void {
  if (settings.hostZones || nodes.length < 2 || stack.node.tryFindChild("cluster-setup-hosts")) {
    return;
  }
  new TerraformOutput(stack, "cluster-setup-hosts", {
    description: "Database addresses for the application's scripts/cluster-setup.sh (no private DNS)",
    value: Lazy.stringValue({
      produce: () =>
        nodes
          .map((node) => {
            const host =
              node === "azure"
                ? (azureDbPrivateIp() ?? AZURE_IP_UNSET)
                : (localDbHostsByStack.get(stack)?.[node] ?? "unknown");
            return `NODE_${node.toUpperCase()}_HOST=${host}`;
          })
          .join(" "),
    }),
  });
}

/**
 * Environment of the API container on `cloud` (src/config/shared/apicontainer.ts), or
 * undefined when the cloud has no database (dbs feature off). The nodes are
 * the clouds whose dbs feature is enabled (topology "cluster"; one cloud
 * alone needs no VPN, two or more reach each other's databases through it,
 * by their private DNS names or, with hostZones off, by their endpoints and
 * the Azure database's recorded IP), or the cloud alone (topology "independent").
 *
 * `localDbHost` is the cloud's own database endpoint (apiLocalDbHost),
 * usable inside the cloud without the private DNS zones.
 */
export function apiContainerSettings(
  scope: Construct,
  cloud: CloudId,
  localDbHost: () => string,
): ApiContainerSettings | undefined {
  if (!isFeatureEnabled(cloud, "dbs")) {
    return undefined;
  }
  const nodes =
    apiContainerConfig.topology === "independent"
      ? [cloud]
      : CLOUDS.filter((c) => isFeatureEnabled(c, "dbs"));
  const peers = nodes.filter((c) => c !== cloud);
  if (peers.length > 0) {
    const disconnected = nodes.filter((c) => !isCloudConnected(c));
    if (!settings.useVpn || disconnected.length > 0) {
      throw new Error(
        `The API runs on ${nodes.length} clouds with a database (${nodes.join(", ")}): their ` +
          `APIs reach each other's databases through the VPN. ` +
          `Enable useVpn and VPN connections for every one of them ` +
          `(src/config/commonsettings.ts${disconnected.length > 0 ? `; not connected: ${disconnected.join(", ")}` : ""}), ` +
          `or set apiContainerConfig.topology to "independent" (every cloud alone, with its ` +
          `own data). Disabling dbs deletes those databases.`,
      );
    }
  }
  const { database } = apiContainerConfig;
  const stack = TerraformStack.of(scope);
  const localHost = localDbHost();
  const localHosts = localDbHostsByStack.get(stack) ?? {};
  localHosts[cloud] = localHost;
  localDbHostsByStack.set(stack, localHosts);
  clusterSetupHostsOutput(stack, nodes);
  return {
    environment: [
      { name: "CLOUD_ID", value: cloud },
      { name: "DB_HOST", value: localHost },
      { name: "DB_NAME", value: database.name },
      { name: "DB_USER", value: database.user },
      { name: "DB_SSLMODE", value: database.sslMode },
      { name: "PEER_NODES", value: peers.join(",") },
      ...peers.map((peer) => ({
        name: `DB_${peer.toUpperCase()}_HOST`,
        value: peerDbHost(stack, peer),
      })),
    ],
    passwordVariables: [
      "DB_PASSWORD",
      ...peers.map((peer) => `DB_${peer.toUpperCase()}_PASSWORD`),
    ],
  };
}

/**
 * The endpoint of the cloud's PostgreSQL database for the API, from the
 * databases built on it: there must be exactly one.
 */
export function apiLocalDbHost(
  cloud: CloudId,
  databases: { name: string; host: string }[],
): string {
  if (databases.length !== 1) {
    throw new Error(
      `The API on ${cloud} needs exactly one PostgreSQL database built on ${cloud}; found ` +
        `${databases.length}${databases.length > 0 ? ` (${databases.map((d) => d.name).join(", ")})` : ""}. ` +
        `Set build: false on the others (src/config/backend/${cloud}/).`,
    );
  }
  return databases[0].host;
}

/** SESSION_SECRET must be at least this many bytes */
const SESSION_SECRET_MIN_BYTES = 32;

/**
 * ORIGIN_VERIFY_TOKEN: letters and digits only, 32 to 128 characters. The ALB
 * matches header values case-insensitively and treats * and ? as wildcards
 * (FEAT-09 §3); the limit is the ALB's header value length.
 */
const ORIGIN_VERIFY_TOKEN_PATTERN = /^[A-Za-z0-9]{32,128}$/;

/** The settings the API container checks at synthesis (values only; no secret is printed) */
export interface ApiContainerSettingValues {
  originVerifyToken?: string;
  sessionSecret?: string;
  allowedOrigin?: string;
}

/**
 * Problems with the API container settings (src/config/shared/apicontainer.ts),
 * split into errors (synthesis stops) and warnings. A missing value is a
 * warning in dev and an error in stg and prod; a value that is set must be valid.
 */
export function apiContainerSettingProblems(
  env: EnvName,
  values: ApiContainerSettingValues,
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const missing = env === "dev" ? warnings : errors;

  if (values.sessionSecret === undefined) {
    missing.push(
      "SESSION_SECRET is not set: the API does not start without it on a cloud with a database " +
        "(.env.<env>; create it with: openssl rand -hex 32)",
    );
  } else if (Buffer.byteLength(values.sessionSecret, "utf8") < SESSION_SECRET_MIN_BYTES) {
    errors.push(
      `SESSION_SECRET is shorter than ${SESSION_SECRET_MIN_BYTES} bytes (.env.<env>; ` +
        "create it with: openssl rand -hex 32). The value is not shown.",
    );
  }

  if (values.originVerifyToken === undefined) {
    missing.push(
      "ORIGIN_VERIFY_TOKEN is not set: the frontend sends no X-Origin-Verify header and the API " +
        "does not check it (.env.<env>)",
    );
  } else if (!ORIGIN_VERIFY_TOKEN_PATTERN.test(values.originVerifyToken)) {
    errors.push(
      "ORIGIN_VERIFY_TOKEN must be 32 to 128 letters and digits (.env.<env>; create it with: " +
        "openssl rand -hex 32). The value is not shown.",
    );
  }

  if (values.allowedOrigin === undefined) {
    missing.push(
      "ALLOWED_ORIGIN is not set: the API does not check the Origin header of POST requests " +
        "(.env.<env>; the frontend origin, e.g. https://feweb.example.com)",
    );
  } else if (!isExactHttpOrigin(values.allowedOrigin)) {
    errors.push(
      `ALLOWED_ORIGIN "${values.allowedOrigin}" is not an exact http(s) origin: scheme and host ` +
        "only, no path and no trailing slash (e.g. https://feweb.example.com)",
    );
  }
  return { errors, warnings };
}

/** True when the value is exactly an http(s) origin (new URL(v).origin === v) */
export function isExactHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.origin === value;
  } catch {
    return false;
  }
}

/**
 * Validates the API container settings at synthesis, when some cloud builds
 * the API with a database (an API without one is a placeholder). Warnings go
 * to the console; errors stop the synthesis.
 */
export function validateApiContainerSettings(): void {
  if (!CLOUDS.some((cloud) => isFeatureEnabled(cloud, "dbs"))) {
    return;
  }
  const { originVerify, session } = apiContainerConfig;
  const { errors, warnings } = apiContainerSettingProblems(currentEnv(), {
    originVerifyToken: originVerify.token,
    sessionSecret: session.secret,
    allowedOrigin: session.allowedOrigin,
  });
  for (const warning of warnings) {
    console.warn(`⚠️  Warning: ${warning}`);
  }
  if (errors.length > 0) {
    throw new Error(`API container settings:\n- ${errors.join("\n- ")}`);
  }
}

/**
 * A secret of the API container whose value cdktn sets (AWS Secrets Manager,
 * Google Secret Manager, or an Azure Container App secret).
 */
export interface ApiSecretValue {
  /** Secret key (secrets config key, Container App secret name) */
  key: string;
  /** Environment variable of the API container */
  variable: string;
  description: string;
  value: string;
  /** Short name of the Google IAM binding id (keeps the existing addresses) */
  accessId: string;
}

/**
 * The API secrets that have a value (src/config/shared/apicontainer.ts): the
 * X-Origin-Verify token and SESSION_SECRET. Unset values are left out, so
 * nothing is created for them. Only the service gets them, not the jobs
 * (AWS jobs run on the API task definition and do get them).
 */
export function apiSecretValues(): ApiSecretValue[] {
  const { originVerify, session } = apiContainerConfig;
  return [
    ...(originVerify.token
      ? [
          {
            key: originVerify.secretKey,
            variable: originVerify.variable,
            description: "Value of the X-Origin-Verify header (ORIGIN_VERIFY_TOKEN)",
            value: originVerify.token,
            accessId: "token",
          },
        ]
      : []),
    ...(session.secret
      ? [
          {
            key: session.secretKey,
            variable: session.variable,
            description: "Signing key of the sessions (SESSION_SECRET)",
            value: session.secret,
            accessId: "session",
          },
        ]
      : []),
  ];
}

/** ALLOWED_ORIGIN as a plain environment variable of the API service (none when unset). */
export function allowedOriginEnvironment(): { name: string; value: string }[] {
  const { allowedOrigin, allowedOriginVariable } = apiContainerConfig.session;
  return allowedOrigin ? [{ name: allowedOriginVariable, value: allowedOrigin }] : [];
}

/** Command of the journal pruning job (apiContainerConfig.journalPrune). */
export const JOURNAL_PRUNE_COMMAND = ["node", "dist/prune.js"];

/** Environment of the journal pruning job, in addition to the API's. */
export const journalPruneEnvironment = (): { name: string; value: string }[] => [
  { name: "JOURNAL_RETENTION_DAYS", value: String(apiContainerConfig.journalPrune.retentionDays) },
];

/** Command of the replication check job (replicationMonitoringConfig.job). */
export const REPLICATION_CHECK_COMMAND = ["node", "dist/replication-check.js"];

/** Environment of the replication check job, in addition to the API's. */
export const replicationCheckEnvironment = (): { name: string; value: string }[] => [
  {
    name: "REPLICATION_MAX_SLOT_WAL_BYTES",
    value: String(replicationMonitoringConfig.thresholds.maxSlotWalBytes),
  },
  {
    name: "REPLICATION_MAX_RECEIVE_DELAY_MINUTES",
    value: String(replicationMonitoringConfig.thresholds.maxReceiveDelayMinutes),
  },
];

/** Readiness / liveness paths of the API (apiContainerConfig.readinessProbe). */
export const API_READINESS_PATH = "/readyz";
export const API_LIVENESS_PATH = "/healthz";
