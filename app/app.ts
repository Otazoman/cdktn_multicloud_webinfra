// Credentials and secrets come from the container environment: compose.yaml
// loads .env.<DEPLOY_ENV> (FEAT-04). config/.env is no longer read.
import { App } from "cdktn";
import { BaseStack } from "./src/stacks/base/basestack";
import { FrontendStack } from "./src/stacks/frontend/frontendstack";
import { BackendStack } from "./src/stacks/backend/backendstack";

const app = new App();
// The public DNS zones (base) are deployed before the backend and frontend
// stacks, which look them up by name: `cdktn deploy base backend frontend`.
const base = new BaseStack(app, "base");
const backend = new BackendStack(app, "backend");
backend.addDependency(base);
// The frontend does not depend on the backend: `cdktn deploy base frontend`
const frontend = new FrontendStack(app, "frontend");
frontend.addDependency(base);
app.synth();
