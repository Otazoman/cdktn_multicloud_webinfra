// ---------------------------------------------------------------------------
// Build stage of the environment (docs/operations.md, "Build an environment")
//
// The first deployment runs `cdktn deploy` three times; two settings can be
// turned on only after work outside cdktn. The stage is kept per environment
// in state/<env>/build-stage.json (with the Terraform state, not in Git) and
// set with `npm run build-stage -- <stage>`:
//   1  first deploy           everything off
//   2  after the secrets      Azure Container App references the Key Vault secret
//   3  after CI/CD deployed   readiness checks on /readyz, journal pruning jobs
// `npm run before-destroy` sets it back to 1. Without the file: 1.
// BUILD_STAGE in the environment overrides the file (the tests use 1).
//
// The file also keeps the Azure database's private IP for a cluster without
// the private DNS (npm run build-stage -- 2 --azure-db-ip <ip>): read at
// every synthesis, unlike .env.<env>, which the container reads at start.
//
// The file is read by src/loaders/buildstage.ts when a stage is needed; this file
// holds the values only.
// ---------------------------------------------------------------------------

export type BuildStage = 1 | 2 | 3;

/** File name of the build stage, in state/<env>/ (src/loaders/buildstage.ts) */
export const BUILD_STAGE_FILE_NAME = "build-stage.json";
