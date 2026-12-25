// ---------------------------------------------------------------------------
// API container settings (FEAT-01 §7, §9 #5)
//
// Applied to the CI/CD deploy target of each cloud (ECS service, Cloud Run
// service, Container App) when the cloud's dbs feature is enabled. Every
// API reads from its own cloud's database and writes to the primary, which
// may be any node, so each one gets the settings of every node
// (application repository: README "Environment variables").
// ---------------------------------------------------------------------------

import type { BuildStage } from "../buildstage";
import type { CloudId } from "../commonsettings";
import { byEnv } from "../environment";
import { frontendPublicName } from "./frontendname";

// The settings that follow the first deployment are functions of the build
// stage (src/config/buildstage.ts), called with buildStage() at the use site

export const apiContainerConfig = {
  /**
   * "cluster": the clouds with a database form one cluster: every API
   * writes to the primary and the databases replicate (needs useVpn,
   * hostZones and VPN connections between them; synthesis fails otherwise).
   * "independent": every cloud runs alone on its own database, with its own
   * data (no VPN or private DNS needed). Turning independent clouds into a
   * cluster later keeps the data of one of them only (the others are
   * re-seeded; application docs/operations.md).
   */
  topology: byEnv<"cluster" | "independent">({
    default: "cluster",
    // dev runs each cloud alone until the VPN and private DNS are tested
    // dev: "independent",
  }),
  database: {
    /** Database of the API on every node (the replication scripts use one name) */
    name: "appdb",
    /** Role the API connects as (application scripts/api-role-setup.sh) */
    user: "app_api",
    /** DB_SSLMODE: disable | require | verify-full */
    sslMode: "require",
    /**
     * Private DNS name of each node's database, used by the APIs of the other
     * clouds (DB_<NODE>_HOST) through the VPN; needs hostZones
     * (src/config/backend/<cloud>/privatezone.ts, src/config/backend/azure/azuredatabase/database.ts
     * cnameRecordName). AWS: the Aurora cluster (writer) endpoint. An API
     * reaches its own cloud's database (DB_HOST) by the database's own
     * endpoint, so one cloud alone needs no VPN or private DNS.
     */
    privateDnsNames: {
      aws: "aurora-postgres.aws.inner",
      google: "cloudsql-postgres.google.inner",
      azure: "postgres-prod.azure.inner",
    } as Record<CloudId, string>,
    /**
     * A cluster without the private DNS (hostZones off, e.g. to save its
     * cost in dev): the other clouds reach AWS by the Aurora cluster endpoint
     * and Google Cloud by the Cloud SQL private IP (both set by cdktn), and
     * Azure by this private IP of its database, looked up after the first
     * deploy and recorded with the build stage (npm run build-stage -- 2
     * --azure-db-ip <ip>; docs/operations.md, "Build an environment").
     * Required from build stage 2. Record it again if the address changes
     * (e.g. after a high availability failover). AZURE_DB_PRIVATE_IP in the
     * environment overrides it. Only the environment value is set here: the
     * recorded one is read at the use site (src/stacks/backend/clouds/apicontainer.ts).
     */
    azurePrivateIp: process.env.AZURE_DB_PRIVATE_IP?.trim() || undefined,
  },
  /**
   * Secret holding the app_api password (key in src/config/backend/<cloud>/secret.ts).
   * Every node's app_api has the same password, so DB_PASSWORD and every
   * DB_<NODE>_PASSWORD reference this one secret of the container's cloud.
   */
  passwordSecretKey: "db-api-password",
  /**
   * API-23 (app/docs/ai/feat05_frontend_design.md §16): value the frontend
   * entries send in the X-Origin-Verify header when they forward /api/*; the
   * API rejects the other requests except its health endpoints. Read from
   * ORIGIN_VERIFY_TOKEN (.env.<env>); unset: nothing is created and the API
   * does not check. Set on the API container as `variable`. AWS / Google
   * Cloud: a secret whose value cdktn sets and updates (`secretKey`;
   * src/config/backend/<cloud>/secret.ts). Azure: a secret of the Container
   * App itself, since the Key Vault is reachable only through its private
   * endpoint.
   */
  originVerify: {
    token: process.env.ORIGIN_VERIFY_TOKEN?.trim() || undefined,
    secretKey: "origin-verify-token",
    variable: "ORIGIN_VERIFY_TOKEN",
    /** Header the frontend entries add (src/config/frontend/sites.ts api) */
    header: "X-Origin-Verify",
    /**
     * GET paths the API answers without the header (FEAT-09 §4). Google and
     * later Azure load balancers use this list; AWS has no exception. The API
     * itself still checks the method. Keep it equal to the API's own list.
     */
    exemptPaths: ["/", "/healthz", "/readyz", "/api", "/api/", "/api/healthz", "/api/readyz"],
  },
  /**
   * API-23 / FEAT-09 §11 (app/docs/ai/feat08_book_app_design.md): settings of the
   * books app's sessions and of the origin check on POST requests. The API
   * does not start without SESSION_SECRET on a cloud with a database.
   * SESSION_SECRET (.env.<env>, at least 32 bytes, the same value in every
   * cloud) is passed like the origin verify token: a secret whose value cdktn
   * sets (`secretKey`), or an Azure Container App secret. ALLOWED_ORIGIN
   * (.env.<env>) is a plain environment variable of the API container: the
   * origin (scheme and host, e.g. https://feweb.example.com) that the API
   * accepts in the Origin header of POST requests. Unset: the API does not
   * check the origin and logs a warning. The scheduled jobs get neither.
   */
  session: {
    /** SESSION_SECRET: the key that signs the sessions (`openssl rand -hex 32`) */
    secret: process.env.SESSION_SECRET?.trim() || undefined,
    secretKey: "session-secret",
    variable: "SESSION_SECRET",
    /**
     * ALLOWED_ORIGIN: the exact origin of the frontend site (no path, no
     * trailing slash). Read from the environment; unset: https://<the public
     * name of the site> (src/config/shared/frontendname.ts).
     */
    allowedOrigin:
      process.env.ALLOWED_ORIGIN?.trim() ||
      (frontendPublicName ? `https://${frontendPublicName}` : undefined),
    allowedOriginVariable: "ALLOWED_ORIGIN",
  },
  /**
   * Azure: reference the Key Vault secret from the Container App. A Container
   * App cannot start a revision whose Key Vault secret does not exist, and
   * the secret is created from the Azure VM after the vault (FEAT-01 §7):
   * build stage 2 and later (npm run build-stage -- 2 after the secrets).
   */
  azureSecretReady: (stage: BuildStage): boolean => stage >= 2,
  /**
   * Use /readyz as the readiness check (ALB target groups, Cloud Run startup
   * probe, Container Apps readiness probe) and /healthz as liveness. The
   * placeholder images answer only "/": build stage 3 (npm run build-stage
   * -- 3 after the API image has been deployed by CI/CD).
   */
  readinessProbe: (stage: BuildStage): boolean => stage >= 3,
  /**
   * Scheduled job that deletes old write-journal rows (application
   * src/prune.ts: `node dist/prune.js`). Created on every cloud with a
   * database, with the API's image, settings and network; only the primary
   * deletes, so running it on every cloud keeps it going during an outage.
   */
  journalPrune: {
    /**
     * Build stage 3 (after CI/CD has deployed the API, with readinessProbe):
     * Google Cloud and Azure create the job with the API service's current
     * image (CI/CD updates it afterwards); AWS runs the latest revision of
     * the API's task definition. Azure also needs azureSecretReady.
     */
    enabled: (stage: BuildStage): boolean => stage >= 3,
    /** JOURNAL_RETENTION_DAYS: how long writes and idempotency keys are kept */
    retentionDays: 30,
    /** Daily, at different times per cloud (each cloud's own syntax) */
    schedules: {
      /** EventBridge Scheduler, in timeZone */
      aws: "cron(0 3 * * ? *)",
      /** Cloud Scheduler (unix cron), in timeZone */
      google: "20 3 * * *",
      /** Container Apps Jobs: UTC only (03:40 in Asia/Tokyo) */
      azure: "40 18 * * *",
    },
    timeZone: "Asia/Tokyo",
    /** Job names (omitted: <PROJECT_NAME>-<cloud>-journal-prune) */
    names: {} as Partial<Record<CloudId, string>>,
  },
};
