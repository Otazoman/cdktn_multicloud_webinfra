// Credentials and secrets come from the container environment: compose.yaml
// loads .env.<DEPLOY_ENV> (FEAT-04). config/.env is no longer read.
import { App } from "cdktn";
import { BaseStack } from "./src/stacks/base/basestack";
import { FrontendStack } from "./src/stacks/frontend/frontendstack";
import { BackendStack } from "./src/stacks/backend/backendstack";
import { selectedStacks } from "./src/utils/stackselection";

const app = new App();
// CDKTN_STACKS limits the stacks that are synthesized (default: all), so that
// a frontend-only deploy does not depend on the backend's configuration:
// `CDKTN_STACKS=base,frontend cdktn deploy base frontend` (src/utils/stackselection.ts)
const stacks = selectedStacks();
// The public DNS zones (base) are deployed before the backend and frontend
// stacks, which look them up by name: `cdktn deploy base backend frontend`.
const base = stacks.has("base") ? new BaseStack(app, "base") : undefined;
if (stacks.has("backend")) {
  const backend = new BackendStack(app, "backend");
  if (base) backend.addDependency(base);
}
// The frontend does not depend on the backend: `cdktn deploy base frontend`
if (stacks.has("frontend")) {
  const frontend = new FrontendStack(app, "frontend");
  if (base) frontend.addDependency(base);
}
app.synth();
