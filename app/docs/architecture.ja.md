# アーキテクチャ

[English](architecture.md)

各設定の意味は、[設定リファレンス](configuration/README.ja.md)を参照してください。

## 層

```text
app.ts
 └ src/stacks/base/basestack.ts                   公開ゾーンと NS の委任（最初に deploy）
 │   ├ src/stacks/base/publiczones/orchestrator.ts        クラウドの公開ゾーン
 │   │   └ src/stacks/base/publiczones/<cloud>.ts    ゾーンを作る（features.dns）
 │   └ src/shared/publicdnsdelegation.ts      親ゾーンへの公開ゾーンの NS レコード
 └ src/stacks/backend/backendstack.ts             それ以外。クラウドの名前を知らない
 │   ├ src/providers/providers.ts              provider を作る唯一の場所
 │   ├ src/stacks/backend/clouds/registry.ts                  登録されたクラウドのモジュールをすべて実行する
 │   │   └ src/stacks/backend/clouds/<cloud>/index.ts         基盤（ネットワークなど）+ 機能のモジュール
 │   │       └ src/stacks/backend/clouds/<cloud>/<feature>.ts dns（検索のみ）/ storage / database / compute / container / cicd
 │   ├ src/stacks/backend/vpn/orchestrator.ts           クラウド間の VPN        (+ src/stacks/backend/vpn/<pair>.ts)
 │   └ src/stacks/backend/privatezone/orchestrator.ts   クラウド間のプライベート DNS (+ src/stacks/backend/privatezone/<cloud>.ts)
 └ src/stacks/frontend/frontendstack.ts               静的サイトと公開の名前。base だけに依存する
     ├ src/stacks/frontend/<cloud>/staticsites.ts    クラウドごとの静的サイト
     ├ src/stacks/frontend/publicname.ts             公開の名前（重み付きのレコード）
     └ src/stacks/frontend/monitoring.ts             証明書の期限の監視

src/shared/   複数のスタックで使うもの: hostnames.ts、publiczonenames.ts、types.ts（PublicZones）
         ↓ 呼び出す
    src/constructs/<category>/<cloud><service>.ts   リソースの定義
         ↑ 読む
    src/config/   設定（データのみ）: 直下（全体）、base/、shared/、backend/、frontend/
    src/utils/    共通の補助関数（命名、依存関係）
```

import の規則: `src/stacks/base/` と `src/stacks/frontend/` が import してよいのは `src/stacks/base/`、`src/shared/`、`src/constructs/`、`src/config/`、`src/utils/`、`src/providers/` だけです。どちらも `src/stacks/backend/` を import しません。`src/stacks/backend/` は `src/stacks/base/` と `src/stacks/frontend/` を import しません。`src/config/shared/` と `src/config/frontend/` は `src/config/backend/` を import しません（[AGENTS.md](../AGENTS.md) の 6.1 節）。

config の import の規則: `src/config/` は `src/config/`、`src/utils/env.ts`、`src/constructs/` の型（`import type` のみ）だけを import します（[AGENTS.md](../AGENTS.md) の 6.1 節）。

## 処理の流れ

### スタック

| スタック | 作るもの | 順序（`app.ts`） |
|---|---|---|
| `base` | クラウドの公開 DNS ゾーン（`features.dns`）と、`state/<環境名>/parent-dns.json` があるときは親ゾーンへの NS レコード | 最初に deploy し、最後に destroy する |
| `backend` | それ以外すべて。クラウドのネットワーク、VM、データベース、コンテナ、DNS レコード、VPN、プライベート DNS | `base` に依存する。`base` より前に destroy する |
| `frontend` | クラウドごとの静的サイト、公開の名前（Route 53 のゾーンと重み付きのレコード）、証明書の期限の監視 | `base` だけに依存する。`base` より前に destroy する |

[operations.ja.md](operations.ja.md) のコマンドは 3 つのスタックすべてを指定します（例: `cdktn deploy base backend frontend`）。
`CDKTN_STACKS=base,frontend cdktn deploy base frontend` で frontend だけを実行できます。

### バックエンドのスタック

1. `createProviders()` が AWS、Google Cloud、Azure の provider を宣言します。補助の provider（null）は、`providers.null(alias)` で必要なときに作られます。
2. `createCloudResources()` が `src/stacks/backend/clouds/registry.ts` の各項目を実行し、出力を `CloudOutputs`（クラウドの ID がキー）に集めます。
3. 各クラウドのモジュールは、`index.ts` で基盤を作ります（VPC / VNet。AWS では CloudWatch のロググループと IAM も、Azure では Azure Monitor も）。その後、機能ごとに 1 つの関数を呼びます。アラート（`monitoring.ts`）は、それより前に作ったリソースを対象にできるよう最後に実行します。機能のモジュールの間で共有する値は、`<Cloud>BuildContext`（`context.ts`）で渡します。
4. スタックは `CloudContext`（`scope`、`providers`、`outputs`）を作り、クラウドをまたぐモジュールに渡します。
   - VPN: `useVpn` が有効なとき。[networking/vpn.ja.md](networking/vpn.ja.md) を参照
   - プライベート DNS: `hostZones` が有効なとき
   - 親ゾーン（別の AWS アカウントの Route 53）からの公開ゾーンの委任: `state/<環境名>/parent-dns.json` があるとき

### フロントエンドのスタック

1. 有効なサイト: `build: true` のサイトは、そのクラウドが有効で `features.frontend` がオンのときだけ作られます。そうでなければ警告を出して飛ばします（`src/stacks/frontend/enabledsites.ts`）。
2. クラウドごとの静的サイト（`src/stacks/frontend/<cloud>/staticsites.ts`）: AWS（CloudFront と S3）、Google（Cloud Storage とグローバルのロードバランサー）、Azure（Blob の静的 Web サイトと Application Gateway）。証明書は公開の名前のゾーンで検証するため、公開の名前のゾーンはサイトより前に作ります。
3. 公開の名前（`src/stacks/frontend/publicname.ts`）: 公開の名前の重み付きのレコードが、サイトのエンドポイントを指します。サイトの後に作ります。
4. 監視（`src/stacks/frontend/monitoring.ts`）: 証明書の期限と更新の失敗のアラート。

## 切り替え

| 設定（`src/config/commonsettings.ts`） | 読み方 | 意味 |
|---|---|---|
| `clouds.<cloud>.enabled` | `isCloudEnabled()`（`src/config/features.ts`） | そのクラウドを作るかどうか |
| `clouds.<cloud>.features.<feature>` | `isFeatureEnabled()` | 機能を作るかどうか。VPN とは独立 |
| `clouds.<cloud>.features.frontend` | `isFeatureEnabled()`（`src/stacks/frontend/enabledsites.ts`） | そのクラウドの静的サイト。サイトは、設定で `build: true` で、クラウドが有効で、これがオンのときだけ作る |
| `clouds.<cloud>.features.dns` | `isFeatureEnabled()` | base のスタックで、そのクラウドの公開 DNS ゾーンを作る（`src/stacks/base/publiczones/<cloud>.ts`）。証明書のサイトはこのゾーンが必要です。ゾーンがないと合成でエラーになります（AWS のサイトは `src/stacks/frontend/aws/staticsites.ts`、Azure の Let's Encrypt のサイトは `src/stacks/frontend/azure/staticsites.ts`） |
| `awsToGoogle`、`awsToAzure`、`googleToAzure` | `isConnected()`、`isCloudConnected()`、`vpnConnections()`（`src/config/connections.ts`） | ペアごとの直接の VPN 接続 |
| `vpnMode` | `vpnMode === "singleTunnel"` | トンネル 1 本の VPN（`singleTunnel`）/ BGP を使う HA VPN（`haBgp`）。`byEnv` で環境ごとに設定 |

コードはフラグではなく関数を使います。そうすれば、クラウドを追加するときや、ペアのフラグを接続の一覧に置き換えるときに、`src/config/` だけの変更で済みます。

## 環境

1 つのリポジトリ・1 つのブランチから、`dev`、`stg`、`prod` を別々のクラウドのアカウントに deploy します。環境は `DEPLOY_ENV` で選びます（環境ごとにコンテナを 1 つ）。

| 項目 | 方法 |
|---|---|
| 値の選択 | 設定ファイルの中の `byEnv({...})`（`src/config/environment.ts`）。環境で違う値だけを環境ごとに書く |
| 一意な名前 | `envScopedName()` が、`dev` 以外で環境名を付ける（Key Vault、ACR、Azure DB のサーバー、ストレージアカウント） |
| 認証情報と秘密の値 | リポジトリ直下の `.env.<環境名>`。`compose.yaml` がその環境のコンテナに読み込む |
| アカウント | `src/config/commonsettings.ts` の `accounts` と、`src/config/shared/google/common.ts` の `PROJECT_NAME`。provider はほかのアカウントでの実行を拒否する |
| state | `state/<環境名>/base.tfstate`（`BaseStack`）、`backend.tfstate`（`BackendStack`）、`frontend.tfstate`（`FrontendStack`）。各スタックの `LocalBackend` |
| VPN の方式 | 環境ごとの `vpnMode` |

[configuration/common.ja.md](configuration/common.ja.md) を参照してください。

## 設計のルール

| ルール | 内容 |
|---|---|
| 関心ごとに 1 か所 | provider は `src/providers/providers.ts`、接続の判定は `src/config/connections.ts`、VPN の内側のアドレスは `src/config/backend/vpn/addressplan.ts`、リージョンは `src/config/shared/<cloud>/common.ts` |
| 名前は設定から | すべてのリソースとサブリソースの名前は、その機能の設定ファイルに書く。省略した名前は `<PROJECT_NAME>-<cloud>-<type>[-<key>]`（`src/utils/naming.ts`）になる |
| 変わらない construct ID | construct ID（Terraform のアドレス）は `key ?? name` から `idPart()`（`src/utils/naming.ts`）で作り、一覧の順番は使わない。そのため、設定の項目を追加・削除・並べ替えても、ほかのリソースは変わらない。リソースを作り直さずに名前を変えるときは、`key` に古い名前を書く |
| 依存関係は明示する | `addTerraformDependency()`（`src/utils/terraformdependency.ts`）を使う。`node.addDependency()` は cdktn では `depends_on` に出力され**ない** |
| ペアの処理は明示的に | ペアごとの処理（VPN）はペアごとに 1 モジュール。コードで共有するのは、つなぎの部分だけ |
| construct は判断しない | 有効・無効の判断はスタックのモジュール（`src/stacks/backend/`、`src/stacks/base/`、`src/stacks/frontend/`）で行う |

## テスト

| テスト | 確認すること |
|---|---|
| `__tests__/regression/synthmatrix.test.ts` | 2 つの機能の組み合わせ（今の設定、すべて有効）で、`vpnMode` × VPN の接続のすべてのパターンを合成し、次を確認する: 依存関係の循環がない、`depends_on` が正しい、VPN のペアがフラグと一致する、Azure の BGP アドレスがゲートウェイにある |
| `__tests__/backend/addressplan.test.ts` | VPN の内側のアドレス: /30 のホストアドレス、重なりがない、Azure の APIPA の範囲 |
| `__tests__/shared/constructids.test.ts` | 設定の一覧を逆順にしても、すべての Terraform のアドレスが変わらない。`key` に古い名前を書いて名前を変えても、アドレスが変わらない |
| `__tests__/base/publiczones.test.ts` | 公開ゾーンと親ゾーンの NS レコードは base のスタックにある。backend のスタックはゾーンを名前で検索し、base に依存する |
| `__tests__/base/parentdns.test.ts` | クラウドごとの公開ゾーンの NS レコードを、別名の AWS provider を通して親ゾーンに書く |
| `__tests__/frontend/frontendaws.test.ts` | AWS の静的サイト: S3 と CloudFront のリソースと証明書 |
| `__tests__/frontend/frontendgoogle.test.ts` | Google の静的サイト: Cloud Storage のバケット、グローバルのロードバランサー、証明書 |
| `__tests__/frontend/frontendazure.test.ts` | Azure の静的サイト: Blob の静的 Web サイト、Application Gateway、証明書 |
| `__tests__/frontend/frontendpublicname.test.ts` | 公開の名前: 設定の確認、公開ゾーン、重み付きのレコードとヘルスチェック、証明書の検証のレコード、期限の監視 |
| `__tests__/frontend/frontendswitch.test.ts` | 構築されたサイトは、そのクラウドが有効で `features.frontend` がオンのときだけ作られる。そうでなければ警告を出して飛ばす |
| `__tests__/frontend/frontendexamples.test.ts` | コミット済みの設定でのフロントエンドの例: 有効なクラウドの部分だけを作る |
| `scripts/dev/synthmatrixcli.ts` | リファクタリングのための、合成結果の変更前後の比較 |
