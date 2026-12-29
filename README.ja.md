# Multi-Cloud Web Infrastructure

[English](README.md)

**AWS、Google Cloud、Azure** にまたがるバックエンドと、同じクラウドの静的なフロントエンドのサイトを、[CDK Terrain (cdktn)](https://github.com/open-constructs/cdk-terrain) と TypeScript でコード化したものです。

## リポジトリの構成

| パス | 内容 |
|---|---|
| `app/` | cdktn のアプリケーション（正となるソース）。[app/README.ja.md](app/README.ja.md) を参照 |
| `Dockerfile`、`compose.yaml` | Node.js、cdktn CLI、Terraform、OpenTofu の入ったコンテナ |
| `.env.sample` | ツールのバージョンのテンプレート（`.env`） |
| `.env.ENV.sample` | 1 つの環境の認証情報と秘密の値のテンプレート（`.env.<環境名>`） |

## クイックスタート

ホストで実行します。Docker、Docker Compose、deploy 先のクラウドのアカウントが必要です。

```bash
git clone https://github.com/Otazoman/cdktn_multicloud_webinfra.git
cd cdktn_multicloud_webinfra
cp .env.sample .env
cp .env.ENV.sample .env.dev     # dev の値を入れる
DEPLOY_ENV=dev docker compose -p cdktn-dev up -d --build
docker compose -p cdktn-dev exec cdktn-webinfra bash
```

コンテナの中（作業ディレクトリ `/app`）で続けます。

```bash
npm install
cdktn get                        # provider のバインディングを生成する
cdktn diff base                 # コマンド 1 つにつきスタック 1 つ
cdktn deploy base               # 最初だけ: backend と frontend がこの DNS ゾーンを参照する
cdktn diff backend
cdktn diff frontend
cdktn deploy base backend frontend
```

最初の deploy の前に、クラウドの準備（API の有効化、IAM の権限、証明書と鍵）を済ませてください。[app/docs/getting-started.ja.md](app/docs/getting-started.ja.md) を参照してください。

すべてを削除するには、[app/docs/operations.ja.md](app/docs/operations.ja.md) を参照して `npm run before-destroy` を実行し、その後 `cdktn destroy frontend backend base` を実行します。

## 文書: やりたいこと

| やりたいこと | 読む文書 |
|---|---|
| クラウドを準備して、最初の deploy をする | [app/docs/getting-started.ja.md](app/docs/getting-started.ja.md) |
| deploy、destroy、エラーの対処 | [app/docs/operations.ja.md](app/docs/operations.ja.md) |
| 設定を変える | [app/docs/configuration/README.ja.md](app/docs/configuration/README.ja.md) |
| フロントエンドのサイト、公開の名前、証明書を変える | [app/docs/configuration/frontend.ja.md](app/docs/configuration/frontend.ja.md) |
| 構成と設計の決定を知る | [app/docs/architecture.ja.md](app/docs/architecture.ja.md) |
| VPN を知る、変える | [app/docs/networking/vpn.ja.md](app/docs/networking/vpn.ja.md) |
| クラウドを追加する | [app/docs/adding-a-cloud.ja.md](app/docs/adding-a-cloud.ja.md) |
| ディレクトリと開発用のコマンドを知る | [app/README.ja.md](app/README.ja.md) |
| AI エージェント向けのルールを知る | [app/AGENTS.md](app/AGENTS.md) |

## ライセンス

[MIT](LICENSE)
