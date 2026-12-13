# Multi-Cloud Web Infrastructure

[日本語](README.ja.md)

Infrastructure as code for a backend that spans **AWS, Google Cloud and Azure**, and the static
frontend sites on the same clouds, built with [CDK Terrain (cdktn)](https://github.com/open-constructs/cdk-terrain) and TypeScript.

- Site-to-site VPN between the clouds (full mesh, or hub-and-spoke through one cloud)
- Per-cloud networking, VMs, managed databases, file storage, managed containers,
  load balancers, public/private DNS and CI/CD — each switchable by a flag
- Static frontend sites (CloudFront + S3, Cloud Storage + global load balancer, Blob static website +
  Application Gateway), optionally served under a public name on Route 53 with weighted records, and certificate expiry monitoring
- Separate environments (`dev`, `stg`, `prod`) in separate cloud accounts, selected with `DEPLOY_ENV`
- Single-tunnel and HA (BGP) VPN modes

## Repository layout

| Path                         | Description                                                                 |
| ---------------------------- | --------------------------------------------------------------------------- |
| `app/`                       | The cdktn application (source of truth). See [app/README.md](app/README.md) |
| `Dockerfile`, `compose.yaml` | Container with Node.js, cdktn CLI, Terraform and OpenTofu                   |
| `.env.sample`                | Template for the tool versions (`.env`)                                     |
| `.env.ENV.sample`            | Template for the credentials and secrets of one environment (`.env.<env>`)  |

## Quick start

Requirements: Docker and Docker Compose, plus accounts for the clouds you deploy to.

```bash
git clone https://github.com/Otazoman/cdktn_multicloud_webinfra.git
cd cdktn_multicloud_webinfra

cp .env.sample .env            # tool versions
cp .env.ENV.sample .env.dev    # credentials and secrets of the dev environment
DEPLOY_ENV=dev docker compose -p cdktn-dev up -d --build
docker compose -p cdktn-dev exec cdktn-webinfra bash

# inside the container (working directory: /app)
npm install
cdktn diff base backend frontend        # review the plan
cdktn deploy base backend frontend       # create resources
```

Before the first deploy, complete the cloud-side preparation (required APIs,
IAM permissions, certificates and keys) described in
[app/docs/getting-started.md](app/docs/getting-started.md).

To delete everything, run `cdktn destroy frontend backend base`. Some services need extra steps or a
second run; see [app/docs/operations.md](app/docs/operations.md).

## Documentation

- [Getting started](app/docs/getting-started.md) — prerequisites, credentials, configuration, first deploy
- [Operations](app/docs/operations.md) — deploy / destroy procedures and known issues per service
- [Architecture](app/docs/architecture.md) — layers, flow, design rules
- [VPN](app/docs/networking/vpn.md) — topologies, BGP / APIPA design
- [Adding a cloud](app/docs/adding-a-cloud.md) — step-by-step guide
- [Configuration reference](app/docs/configuration/README.md) — every setting
- [Frontend configuration](app/docs/configuration/frontend.md) — static sites, public name and certificate monitoring
- [Application overview](app/README.md) — directory structure and development commands

## License

[MIT](LICENSE)
