# Multi-Cloud Web Infrastructure — cdktn application

[日本語](README.ja.md)

This directory contains the cdktn (CDK Terrain) application that provisions the
multi-cloud backend on AWS, Google Cloud and Azure, and the static frontend sites on the same clouds
(with a public name on Route 53).

For setup, see [docs/getting-started.md](docs/getting-started.md).
For deploy / destroy procedures and known issues, see [docs/operations.md](docs/operations.md).
For every setting (items, allowed values, defaults), see [docs/configuration/](docs/configuration/README.md).
For the frontend sites, see [docs/configuration/frontend.md](docs/configuration/frontend.md).
For the design, see [docs/architecture.md](docs/architecture.md),
[docs/networking/vpn.md](docs/networking/vpn.md) and
[docs/adding-a-cloud.md](docs/adding-a-cloud.md).

## Directory structure

| Path | Description |
|---|---|
| `app.ts` | Entry point |
| `src/stacks/` | `BaseStack` (public DNS zones), `BackendStack` (everything else) and `FrontendStack` (static sites). Each stack only wires the modules of its layer below |
| `src/stacks/base/` | Public DNS zones of the clouds (`publiczones/orchestrator.ts`, `publiczones/<cloud>.ts`); created by `BaseStack` |
| `src/stacks/backend/` | Everything of the backend stack: `clouds/` (see below), `vpn/orchestrator.ts` and `vpn/` (VPN, one module per cloud pair), `privatezone/orchestrator.ts` and `privatezone/` (private DNS, one module per cloud) |
| `src/stacks/frontend/` | Static sites per cloud (`<cloud>/staticsites.ts`), the public names (`publicname.ts`) and their monitoring (`monitoring.ts`); created by `FrontendStack` |
| `src/shared/` | Used by more than one stack: host names (`hostnames.ts`), the public DNS delegation (`publicdnsdelegation.ts`), the public zone names (`publiczonenames.ts`) and the `PublicZones` type (`types.ts`) |
| `src/providers/` | Terraform provider declarations (the only place providers are created) |
| `src/loaders/` | State files (`parent-dns.json`, `build-stage.json`), read when a function is called |
| `src/stacks/backend/clouds/` | Cloud registry (`registry.ts`), shared types (`types.ts`: per-cloud outputs and the `CloudContext` passed to cross-cloud modules) and one module per cloud (`aws/`, `azure/`, `google/`: `index.ts` for the foundations, one file per feature, `dns.ts` for the lookup of the public zones, `types.ts` for the cloud's types) |
| `src/config/` | All settings (reference: [docs/configuration/](docs/configuration/README.md)). `commonsettings.ts` and the other top-level files hold the global settings (switches read through `features.ts` / `connections.ts`). `base/`, `backend/` and `frontend/` (and `shared/`) hold the settings of each stack; `shared/<cloud>/` holds the settings used by more than one stack (regions and names in `common.ts`) |
| `src/constructs/` | Resource definitions grouped by category (network, VPN, DB, storage, containers, ...) |
| `src/utils/` | Shared helpers (e.g. `addTerraformDependency`) |
| `scripts/` | VM startup script and development tools (`scripts/dev/`) |
| `__tests__/` | Tests, grouped by area (`base/`, `backend/`, `frontend/`, `config/`, `shared/`, `regression/`) |
| `docs/` | Documentation. `docs/ai/` is a pointer to the AI rules (`AGENTS.md`) |

Data flows in one direction: `config` → `base` / `backend` / `frontend` / `shared` → `constructs`.
The `base` and `frontend` stacks do not import from `src/stacks/backend/`; `src/shared/` is the only place both sides use.

## Supported services

| Area | AWS | Google Cloud | Azure |
|---|---|---|---|
| Network | VPC | VPC | Virtual Network |
| VPN | Virtual Private Gateway | HA VPN / Classic VPN + Cloud Router | VPN Gateway |
| VM | EC2 | Compute Engine | Virtual Machines |
| Database (PostgreSQL) | RDS / Aurora | Cloud SQL | Azure Database for PostgreSQL (Flexible Server) |
| File storage | EFS | Filestore | Azure Files |
| Containers | ECS (Fargate) | Cloud Run | Container Apps |
| Load balancer | ALB | Cloud Load Balancing | Application Gateway |
| DNS | Route 53 | Cloud DNS | Azure DNS / Private DNS |
| CI/CD | CodeBuild + ECR | Cloud Build + Artifact Registry | Container Registry (ACR, private endpoint); Azure DevOps pipelines |
| Monitoring | CloudWatch | Cloud Monitoring | Azure Monitor |
| Frontend (static sites; public name on Route 53 with weighted records) | CloudFront + S3 | Cloud Storage + global load balancer | Blob static website + Application Gateway |

## Commands

Run inside the container from this directory.

| Command | Description |
|---|---|
| `npm install` | Install dependencies |
| `cdktn get` | Generate the provider bindings of `cdktf.json` into `.gen/` (Azure DevOps). Run after `npm install` and after changing `cdktf.json` |
| `cdktn synth` | Generate Terraform configuration into `cdktf.out/` |
| `cdktn diff <stack>` | Show the plan of one stack: `cdktn diff base`, `cdktn diff backend` or `cdktn diff frontend`. Only the first stack name is used |
| `cdktn deploy base backend frontend` | Apply (`base` first; see [docs/operations.md](docs/operations.md), "Before you start: open the shell") |
| `cdktn destroy frontend backend base` | Delete all resources (see [docs/operations.md](docs/operations.md)) |
| `CDKTN_STACKS=base,frontend cdktn deploy base frontend` | Apply the frontend only (it needs only `base`) |
| `CDKTN_STACKS=base,frontend cdktn destroy frontend base` | Delete the frontend only |
| `npx tsc --noEmit -p .` | Type check |
| `npx jest __tests__/regression/synthmatrix.test.ts` | Regression test: synthesizes every env × VPN connection pattern and checks invariants |

### Comparing synthesized output (refactoring)

```bash
npx ts-node scripts/dev/synthmatrixcli.ts synth cdktf.out/before.json
# ...make changes...
npx ts-node scripts/dev/synthmatrixcli.ts synth cdktf.out/after.json
npx ts-node scripts/dev/synthmatrixcli.ts compare cdktf.out/before.json cdktf.out/after.json
```

The output files contain secrets from the environment variables (`.env.<env>`); keep them under `cdktf.out/`
(ignored by git) and never commit them.

## Terraform state

State is stored locally per environment (`state/<env>/base.tfstate`, `backend.tfstate` and `frontend.tfstate`,
ignored by git; see docs/operations.md to move an older `terraform.app.tfstate`). It contains
secrets in plain text — keep it out of version control and back it up securely.

The same directory keeps two settings files of the environment, read at
every synthesis: `build-stage.json` (`npm run build-stage`,
docs/operations.md) and `parent-dns.json` (the parent zone that cdktn
writes the NS records into; docs/getting-started/dns.md, "Delegate the public DNS subdomains").
