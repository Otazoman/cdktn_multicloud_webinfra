# アーキテクチャ

[English](architecture.md)

各設定の意味は、[設定リファレンス](configuration/README.ja.md)を参照してください。

## 構成図

![3 クラウドの構成図。利用者は Route 53 から 1 つのクラウドに案内され、書き込みはすべて VPN 経由でプライマリのデータベースに集まる](images/architecture.ja.png)

- 3 クラウドと VPN をすべて有効にした場合の構成です。プライマリは、例として AWS に置いています。
- 緑の線は書き込み、点線はデータベースどうしの複製です。
- 読み取りは同じクラウドの中で完結し、VPN を通りません。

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

## 設計の決定

| 項目 | 決定 | 理由 |
|---|---|---|
| 書き込みの方式 | 書き込みはプライマリのデータベースに集める。各 API は VPN 経由でプライマリに直接接続する。書き込みは、少なくとも 1 つの別のノードに届いた時点で確認済みとする（全ノードからの確認は要らない）。プライマリの切り替えは数分以内。 | マネージドのデータベースはクラウドをまたぐ同期レプリケーションを設定できないため、確認と切り替えはアプリが行う。 |
| 複製 | クラウド間の PostgreSQL の論理レプリケーション。VPN 経由で、ポート 5432、TLS（`require`）。 | データを VPN の中にとどめる。サーバー証明書はまだ検証していない。 |
| API の構成 | `apiContainerConfig.topology`: `cluster`（既定）か `independent`。 | 単体の API を後でクラスタにすると、データが残るのは 1 つのクラウドだけになる。 |
| キュー | トランザクションのデータには使わない。通知などの後続の処理だけに使う。 | 書き込みは、データベース自体で確認する必要がある。 |
| シークレット | `app_api` と `app_repl` のパスワードは、全ノードで同じ値にする。cdktn は入れ物とダミーの値だけを作り、本当の値はスクリプトで設定する。 | レプリケーションと切り替えには、全ノードで同じロールのパスワードが要る。 |
| ブランチと環境 | `dev` → dev、`staging` → stg、`prod` → prod。`main` は prod に出したコードの記録。昇格は必ずプルリクエストで行う。 | 各環境にどのコードが入っているかが分かる。 |
| フロントエンドの配信 | 各クラウドが自分のコピーを配る。AWS は CloudFront + S3、Google はグローバルロードバランサー + Cloud Storage、Azure は Application Gateway + Blob。2 または 3 クラウドを同時に使う。 | 障害のあるクラウドは公開の名前から外れ、残りのクラウドで配信を続けられる。 |
| フロントエンドの CI/CD | 各クラウドのサービスを使う。CodeBuild、Cloud Build、Azure DevOps。GitHub Actions は使わない。 | VPC が要らず、GitHub の environment や秘密を管理しなくてよい。 |
| フロントエンドとバックエンド | フロントエンドのスタックは `base` だけに依存する。公開ゾーンは名前で探す。 | フロントエンドだけを deploy でき、スタックの間で値を渡さない。 |
| 公開の名前 | Route 53 の重み付きレコードとヘルスチェック。サイトに API の経路があるときは、チェックのパスは `/api/readyz`。 | API が落ちたクラウドも、重み付けから外れる。 |
| Azure の証明書 | Let's Encrypt。DNS による検証では、Route 53 の `_acme-challenge` に Azure DNS を指す CNAME を置き、更新ジョブは Azure DNS にだけ書く。 | Azure のジョブに Route 53 の権限が要らない。 |
| 共有の入口 | サイトごとに `entry` を `dedicated`（専用）か `shared`（共有）から選ぶ（Google と Azure）。バックエンドのロードバランサーは共有しない。 | Application Gateway は、リスナーとルールを 1 つのリソースに全部持つ。バックエンドと共有すると、2 つのスタックの変更が混ざる。 |
| Blob の匿名読み取り | 開けたままにする。 | 中身は公開のサイトと同じ。閉じると、Microsoft のホステッドエージェントからの配信のたびにファイアウォールの変更が要る。 |
| API の入口の確認 | `X-Origin-Verify` のないリクエストは、ロードバランサー（ALB、Google の URL マップ、Azure の WAF_v2）と、アプリの両方で 403 になる。例外は `/`、`/healthz`、`/readyz`（と `/api` を付けた形）だけ。 | ロードバランサーが直接のアクセスを断る。アプリの確認は 2 つ目の層として残す。 |
| 入口の確認の限界 | 入口がヘッダー `X-Origin-Verify` を付ける。値は秘密（`ORIGIN_VERIFY_TOKEN`）。このヘッダーはログインの代わりにならない。 | 入口を通って、誰でも公開の `/api/*` を呼べる。書き込みの保護は利用者のログインで行う。 |
| フロントエンドのセキュリティヘッダー | 入口でセキュリティヘッダーを付ける。CSP は `'unsafe-inline'` を許さず、HSTS は証明書のあるサイトだけに付ける。 | インラインのスクリプトとスタイルが止まるので、フロントエンドはそれらを使えない。 |
| WAF | API とフロントエンドとも既定は無効（`src/config/shared/waf.ts`）。dev では Azure の API のゲートウェイを WAF_v2 にして、ヘッダーの確認を行う。 | WAF はルールごとと要求ごとに費用がかかる。クラウドごとに切り替える。 |
| 回数制限と利用者の IP アドレス | 300 秒の枠で、IP アドレスごとに数える。API のログインは 30、API の全体は 1000、フロントエンドは 3000。入口が IP アドレスのヘッダーを自分で上書きする（AWS と Google は `X-Client-Ip`、Azure は `X-Forwarded-For`）。 | 利用者が送る `X-Forwarded-For` の先頭は偽装できるため、入口で上書きする。 |
| WAF の切り替えの順番 | ON にするときはフロントエンド → バックエンド。OFF にするときはバックエンド → フロントエンド。 | 入口が IP アドレスを付ける前に API が数えると、制限が正しく働かないため。 |
| レプリケーションの監視 | 3 クラウドで 5 分ごとにチェックのジョブが動き、問題を見つけると `replication-check-failed` が鳴る。問題は、止まっているスロット、無効または停止したサブスクリプション、10 分間メッセージがないこと。 | 3 クラウドの標準のメトリクスでは、止まったり無効になったサブスクリプションは分からないため。 |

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
