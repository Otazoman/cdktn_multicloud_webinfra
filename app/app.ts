// Credentials and secrets come from the container environment: compose.yaml
// loads .env.<DEPLOY_ENV> (FEAT-04). config/.env is no longer read.
import { App } from "cdktn";
import { BaseStack } from "./stacks/BaseStack";
import { MultiCloudBackendStack } from "./stacks/MultiCloudBackendStack";

const app = new App();
// The public DNS zones (base) are deployed before the backend stack, which
// looks them up by name: `cdktn deploy base backend`.
const base = new BaseStack(app, "base");
const backend = new MultiCloudBackendStack(app, "backend");
backend.addDependency(base);
app.synth();
