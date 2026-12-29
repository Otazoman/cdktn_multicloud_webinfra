# Multi-Cloud Web Infrastructure

[日本語](README.ja.md)

Infrastructure as code for a backend across **AWS, Google Cloud and Azure**, and the static
frontend sites on the same clouds. Built with [CDK Terrain (cdktn)](https://github.com/open-constructs/cdk-terrain) and TypeScript.

## Repository layout

| Path | Content |
|---|---|
| `app/` | The cdktn application (source of truth). See [app/README.md](app/README.md) |
| `Dockerfile`, `compose.yaml` | Container with Node.js, the cdktn CLI, Terraform and OpenTofu |
| `.env.sample` | Template for the tool versions (`.env`) |
| `.env.ENV.sample` | Template for the credentials and secrets of one environment (`.env.<env>`) |

## Quick start

Run on the host. You need Docker, Docker Compose and accounts on the clouds you deploy to.

```bash
git clone https://github.com/Otazoman/cdktn_multicloud_webinfra.git
cd cdktn_multicloud_webinfra
cp .env.sample .env
cp .env.ENV.sample .env.dev     # fill in the values of dev
DEPLOY_ENV=dev docker compose -p cdktn-dev up -d --build
docker compose -p cdktn-dev exec cdktn-webinfra bash
```

Then, inside the container (working directory `/app`):

```bash
npm install
cdktn get                        # generate the provider bindings
cdktn diff base                 # one stack per command
cdktn deploy base               # first: backend and frontend look up its DNS zones
cdktn diff backend
cdktn diff frontend
cdktn deploy base backend frontend
```

Before the first deploy, prepare the clouds (APIs, IAM permissions, certificates and keys).
See [app/docs/getting-started.md](app/docs/getting-started.md).

To remove everything, see [app/docs/operations.md](app/docs/operations.md): run `npm run before-destroy`, then `cdktn destroy frontend backend base`.

## Documents: what do you want to do?

| I want to | Read |
|---|---|
| Prepare the clouds and run the first deploy | [app/docs/getting-started.md](app/docs/getting-started.md) |
| Deploy, destroy or handle an error | [app/docs/operations.md](app/docs/operations.md) |
| Change a setting | [app/docs/configuration/README.md](app/docs/configuration/README.md) |
| Change the frontend sites, public name or certificates | [app/docs/configuration/frontend.md](app/docs/configuration/frontend.md) |
| Understand the structure and design decisions | [app/docs/architecture.md](app/docs/architecture.md) |
| Understand or change the VPN | [app/docs/networking/vpn.md](app/docs/networking/vpn.md) |
| Add a cloud | [app/docs/adding-a-cloud.md](app/docs/adding-a-cloud.md) |
| Find a directory or a command for development | [app/README.md](app/README.md) |
| Know the rules for AI agents | [app/AGENTS.md](app/AGENTS.md) |

## License

[MIT](LICENSE)
