# FEAT-05: フロントエンド（静的サイト）の設計

- 状態: PR1〜PR5 実装済み。PR6（配信）と API-23 の設計は §16（2026-12-12）。初版 2026-12-05。関連: `FEATURE-PLAN.md`（このフォルダ）の FE-01、API-23（API にフロントエンドからだけ届く仕組み）、API-25（WAF・レート制限）。

## 1. 目的と要件

- 静的サイトのホスティング（StaticWebsiteHosting）。フロントエンドとバックエンドをセットで扱える。フロントエンドだけ・バックエンドだけ・両方のどれでも構築できる。
- 公開の名前は、本番はルートドメイン（ゾーンのルート）、検証は `feweb.tohonokai.com`（独立したゾーンのルート。親ゾーン `tohonokai.com` から NS で委任）。設定で切り替える。2 クラウドまたは 3 クラウドで同時に稼働（Active-Active）し、落ちたクラウドは自動で外す。どのクラウドにつながっても証明書のエラーを出さない。
- 配置は、1 クラウドだけ・2 クラウド・3 クラウドのどれでもよい（バックエンドと同じ）。
  - 2 クラウド以上: 公開の名前を使う（重み付けレコード・ヘルスチェック）。
  - 1 クラウドだけ: 公開の名前を省略し、そのクラウドの名前だけで使える。公開の名前をそのクラウドに向けることもできる（単純なレコード。重みなし）。
- フロントエンドのコードは新しい専用のリポジトリ。各クラウドのパイプラインでビルドして配る。
- 静的サイトを複数作れるようにする（設定は §9）。

## 2. 全体の構成

```
利用者
  │ DNS 問い合わせ
  ▼
Route 53（検証: ゾーン feweb.tohonokai.com。親 tohonokai.com から NS で委任）
  ゾーンのルート（feweb.tohonokai.com）の重み付けレコード × クラウド数（2 または 3。各レコードにヘルスチェック）
  │ 正常なクラウドを重みで 1 つ返す
  ▼
  ├─ AWS:    CloudFront のエイリアス → CloudFront → S3
  ├─ Google: A レコード（固定 IP）→ グローバル外部 LB → GCS（バックエンドバケット）
  └─ Azure:  A レコード（固定 IP）→ Application Gateway → Blob（静的サイト）

各クラウドの名前（既定: `<サイト名>.<そのクラウドの PUBLIC_DOMAIN>`。例: feweb.awstest.tohonokai.com / feweb.googletest.tohonokai.com / feweb.azuretest.tohonokai.com）
  ※ ヘルスチェックの対象と直接アクセス用。各クラウドの公開ゾーンに置く。設定で変えられる（§11）
```

- ゾーンのルートには CNAME を置けないので、重み付けは CloudFront のエイリアスと A レコード（固定 IP）で作る。
- エイリアスと A レコードを 1 つの重み付けのまとまりに混ぜられるかは未確認（検証で必ず確かめる。§13）。
- 1 クラウドだけのサイトは、重み付けを使わない（公開の名前を省略するか、単純なレコードにする）。

## 3. 利用者がアクセスしたときの動き

**普段**

1. DNS の問い合わせ。Route 53 が正常なクラウドから、重みの比率で 1 つを返す（CloudFront の宛先、または固定 IP）。
2. ブラウザはそのクラウドの入り口に HTTPS で接続する（SNI・Host は `feweb.tohonokai.com`）。
3. 入り口が `feweb.tohonokai.com` を含む証明書を返し、中身を返す。JS・CSS も同じクラウドから届く。
4. 1 人の利用者は、DNS のキャッシュが切れるまで同じクラウドを使う。

**1 クラウドが落ちたとき**

- ヘルスチェックが 3 回失敗する（30 秒間隔で約 1.5 分）。
- そのクラウドを外して、残りで振り分ける。
- DNS のキャッシュが切れた利用者から順に移る。
- 回復すると自動で戻る。表示中の画面はそのまま使える。

**全部のクラウドが異常のとき**

- Route 53 は全部を正常とみなして、全部を返す（仕様）。

**中身（ビルド）**

- 配置したクラウドすべてで同じにする。

## 4. クラウドごとの入り口

| クラウド | 配信 | 証明書 | 備考 |
|---|---|---|---|
| AWS | S3（非公開。Object Ownership = Bucket owner enforced）＋ CloudFront（OAC、HTTP → HTTPS 転送） | ACM（us-east-1。CloudFront と同じアカウント）。更新は ACM が自動で行う（残り 60 日で更新）。監視は ACM の `DaysToExpiry`（§7）。`feweb.tohonokai.com` と AWS の名前を含める。DNS の確認用 CNAME は、検証では `feweb` のゾーンに置く（§5.3） | 代替ドメイン名は 2 つの名前。同じ名前を登録できる CloudFront は 1 つだけ。入り口の設定はない（サイトごとに CloudFront。基本料金なし） |
| Google | GCS（非公開。LB のサービスエージェントに `roles/storage.objectViewer`）＋ グローバル外部アプリケーション LB（バックエンドバケット、HTTP → HTTPS 転送、固定 IP） | Certificate Manager の Google 管理の証明書（DNS 認証）。`PER_PROJECT_RECORD` を使い、Let's Encrypt の TXT `_acme-challenge.feweb…` とぶつからないようにする。更新はクラウドが自動で行う。監視は外形監視の証明書の残り日数（§7） | 今の API の LB はリージョン単位。フロントエンドはグローバル（2026-12-05 決定）。LB に直接付ける方式の証明書は、DNS が他を向いていると発行できないので使わない。入り口は `entry` で専用か共有（下の注記） |
| Azure | Blob の静的サイト（`$web`。エンドポイントは匿名で読める）＋ Application Gateway（SKU は設定で選ぶ: `Basic` \| `Standard_v2`。VNet はフロントエンド専用で独立させる（バックエンドの VNet は使わない。2026-12-05 決定）。入り口は `entry` で専用か共有。SKU を選べるようにすることは決定。検証は `Basic`（2026-12-05）） | Let's Encrypt（lego、DNS-01。公開の名前は Route 53 の CNAME をたどって Azure DNS に TXT を書く。§15.2 の 2）→ Key Vault（公開アクセスあり・RBAC だけ。§15.2 の 1） → Application Gateway。更新は Container Apps の定期ジョブ（フロントエンド専用の環境。§6）。監視はジョブの失敗をログでアラーム（§7） | 待ち受けに 2 つの名前（マルチサイト）。Blob への転送は Host を Blob の名前に置き換え、ヘルスプローブも Blob の名前で行う |

- 入り口（C）: Google と Azure は、サイトごとに設定で `entry` を決める。
  - `entry: { type: "dedicated" }`: このサイト専用の入り口を作る。名前はサイトから決まり、設定で変えられる。
  - `entry: { type: "shared", lbName: "<名前>" }`: フロントエンドの入り口の一覧（Google は `google/loadbalancers.ts`、Azure は `azure/appgateways.ts`）にある入り口を、複数のサイトで共有する。
  - バックエンドの LB・Application Gateway は共有しない（§11）。
- 証明書（B）: 各クラウドのサイトに `certificateConfig: { enabled, mode, ... }` を置く（バックエンドの ALB と同じ形）。
  - mode: AWS `AWS_MANAGED`（ACM が発行）・`IMPORT`（手持ちの証明書を ACM に取り込む）、Google `CERTIFICATE_MANAGER`・`IMPORT`、Azure `LETS_ENCRYPT`・`IMPORT`。
  - `IMPORT` はバックエンドと同じく証明書のファイルのパスを使う（AWS は `certificatePath`・`privateKeyPath`・`certificateChainPath`、Azure は PFX）。
  - `enabled: false` は証明書を発行しない。AWS は CloudFront の既定ドメイン（`xxxx.cloudfront.net`。CloudFront の証明書で HTTPS）、Google・Azure は自分の名前または IP で HTTP のみ。
  - 証明書を発行しない・`IMPORT` は、主に 1 クラウドだけで動かすときの想定。
  - `enabled: false` のクラウドは公開の名前に入れられない（synth エラー）。利用者に証明書のエラーが出るため。
- 未確認（構築で確かめる）:
  - Google のバケットを非公開にして、グローバル LB だけから読ませる設定。
  - Application Gateway → Blob の Host の置き換えとプローブ。

## 5. DNS と親ゾーン

### 5.1 今の仕組み（cdktn が NS の委任を書いている）

親ゾーン `tohonokai.com` は別の AWS アカウントの Route 53 にある。cdktn は、各クラウドの公開ゾーンの NS レコードを、この親ゾーンに書いている。

| 項目 | 今の作り | 根拠（ファイル） |
|---|---|---|
| 書き込みの方法 | `state/<env>/parent-dns.json` があるとき、親アカウントの IAM ロールを AssumeRole して、親ゾーンに NS レコードを書く。ファイルがなければ何も作らず、NS は手動で登録する（synth で警告） | `app/config/base/parentdns.ts`、`app/shared/publicDnsDelegation.ts` |
| ファイルの中身 | ロールの ARN と親ゾーンの ID（Git 管理外。ARN にアカウント ID が含まれる）。合成のたびに読む | `app/config/base/parentdns.ts`（`parentDnsFile`、`parentDnsSettings`） |
| プロバイダー | alias `parent-dns` の AWS プロバイダーを作る。`assumeRole` でロールを引き受け、`allowedAccountIds` に親アカウントだけを許可する（ほかのアカウントには書けない） | `app/providers/providers.ts`（`awsParentDns`） |
| 作るレコード | 公開ゾーンごとに NS レコード 1 つ（TTL 60 秒）。`allowOverwrite: true` で、手動で登録していた同じ名前のレコードを上書きする。destroy で消える | `app/constructs/dns/delegation/awsnsdelegation.ts` |
| 順序 | 証明書の検証を待つ Azure の Let's Encrypt のジョブは、委任のレコードの後に動くように依存を付ける | `app/shared/publicDnsDelegation.ts`（`addTerraformDependency`） |

### 5.2 ロールとポリシーの場所（cdktn の外。手で作る）

- ロールとそのポリシーは **cdktn の中では作らない**。親アカウントに手で作る手順が `docs/getting-started.md`「Public DNS sub-domain delegation」（日本語版は `docs/getting-started.ja.md`）にある。
- 手順の要点（`app/docs/getting-started.md` 340 行目付近）:
  1. cdktn の IAM ユーザーで実行する（コンテナの `AWS_ACCESS_KEY_ID` と同じユーザーか確かめる）。
  2. 親アカウントに、ロール `cdktn-ns-delegation` を作る。
     - 信頼ポリシー: cdktn の IAM ユーザーだけが AssumeRole できる。
     - 許可ポリシー: 親ゾーンに対して次の 3 つだけ。
       - `route53:ChangeResourceRecordSets`: レコードの種類は `NS` だけ、操作は `CREATE`・`UPSERT`・`DELETE`、レコード名は**一覧に書いたサブドメインだけ**（`ChangeResourceRecordSetsNormalizedRecordNames` の条件）。
       - `route53:GetHostedZone`・`route53:ListResourceRecordSets`: 親ゾーンの読み取り。
       - `route53:GetChange`: 変更の状態の確認。
  3. cdktn のアカウントで、cdktn の IAM ユーザーに `sts:AssumeRole` を付ける（そのロールの ARN だけ）。
  4. 確認: `aws sts assume-role` で有効期限が出ること。
  5. 環境ごとに `state/<env>/parent-dns.json` を書く（Git 管理外）。
- 注意: サブドメインの一覧はポリシーに手で書いてある。**新しい名前（フロントエンドの `feweb` など）は、ポリシーを手で直さないと書けない。**
- 決定（2026-12-05）: 親アカウントのポリシーのサブドメイン一覧に `feweb` を足すのは利用者の手作業（手順は実装時に渡す）。

### 5.3 検証の形（`feweb` を独立したゾーンにする）

- `feweb.tohonokai.com` を独立したホストゾーンにする（ワークロードのアカウント）。親ゾーン `tohonokai.com` には、その NS の委任レコードだけを書く。
- 実装するのは「ゾーンを作り、親ゾーンから委任する」形だけ。既存ゾーンを使う形は保留（§12。2026-12-05 決定）。
- 書く場所と、今のポリシーで書けるか:

| 書くもの | 書く場所 | 今のポリシーで書けるか |
|---|---|---|
| `feweb` の NS（委任） | 親ゾーン | 書ける。サブドメインの一覧に `feweb` を足すだけ |
| 公開の名前（ゾーンのルート）の重み付けレコード × クラウド数（CloudFront のエイリアス、固定 IP の A レコード。ヘルスチェック付き） | `feweb` のゾーン | 親ゾーンには書かない。対象外 |
| ACM の確認用 CNAME（`_xxx.feweb.tohonokai.com`） | `feweb` のゾーン | 同上（名前は ACM が決める。未確認） |
| Google の DNS 認証の CNAME | `feweb` のゾーン | 同上（名前は Certificate Manager が決める。未確認） |
| Let's Encrypt の CNAME（`_acme-challenge.feweb.tohonokai.com` → Azure DNS の `_acme-challenge.<Azure の名前>`） | `feweb` のゾーン | 同上。cdktn が作る固定のレコード。Azure のジョブは Route 53 に書かない（§15.2 の 2） |

- 親ゾーンに増えるのは `feweb` の NS 1 つだけ。親ゾーンの権限は、今の形（`NS` だけ・サブドメイン一覧）のまま一覧に 1 つ足す。
- Azure の更新ジョブは Route 53 に書かない（CNAME をたどって Azure DNS に TXT を書く。§15.2 の 2）。Route 53 の権限は要らない。
- 親ゾーンの権限をどこまで広げるかは、検証では決めなくてよい（§12）。

### 5.4 本番（ルートドメインの公開ゾーン）

- 本番の公開の名前はルートドメインなので、重み付けレコードと証明書の確認用レコードは、本番のルートドメインのゾーンに置く。
- そのゾーンと親ゾーンの権限の形（どのアカウントに、どの権限を置くか）は**保留**（本番は構成が変わる可能性があるため、今は検討しない。§12）。既存ゾーンを使う形も、本番の構成を決めるときに検討する（2026-12-05 決定）。

### 5.5 ヘルスチェック・CAA・IPv4

- ヘルスチェックは**子アカウント**（ゾーン `feweb` と同じワークロードのアカウント）に作る（2026-12-05 決定）。
- CAA: 親ゾーンに CAA があるなら、Amazon・Google（`pki.goog`）・Let's Encrypt を許可する。CAA がなければ何もしない。
- 最初は IPv4 だけ。

## 6. 証明書

| クラウド | 方式 | 検証 | 更新 |
|---|---|---|---|
| AWS | ACM（us-east-1） | DNS（`feweb` のゾーンに確認用 CNAME） | ACM の自動更新 |
| Google | Certificate Manager（Google 管理） | DNS 認証（`PER_PROJECT_RECORD`） | Google の自動更新（クラウドが行う。2026-12-05 決定） |
| Azure | Let's Encrypt（lego、DNS-01） | `feweb` のゾーンに TXT | ジョブで更新（フロントエンド専用の Container Apps 環境。§8） |

- 証明書の mode（§4 の B と同じ）: AWS `AWS_MANAGED` \| `IMPORT`、Google `CERTIFICATE_MANAGER` \| `IMPORT`、Azure `LETS_ENCRYPT` \| `IMPORT`。上の表は既定（`AWS_MANAGED`・`CERTIFICATE_MANAGER`・`LETS_ENCRYPT`）。

- Let's Encrypt の上限:
  - 登録ドメイン（`tohonokai.com`）全体で 7 日に 50 枚（API の証明書と共有）。
  - 同じ名前の組み合わせは 7 日に 5 枚。dev を作り直すたびに 1 枚使う。
- Route 53 のヘルスチェックは証明書を検証しない。そのため、証明書の期限の監視を別に用意する（§7。2026-12-05 決定）。
- 証明書の更新方法の調査（2026-12-05 記録。Azure）:
  - マネージド証明書を使える入り口を調べたが、「Route 53 のゾーンのルートの A レコード＋固定 IP＋Azure の自動更新＋DNS での検証」をすべて満たすものはなかった。
  - Container Apps と App Service: HTTP 検証のため、重み付けで失敗するおそれ。
  - Front Door: ルートに Azure DNS が要り、固定 IP もない。
  - Static Web Apps: TXT 検証と A レコード用の IP がある。ただし 1 リージョンのみで、更新時の検証方式は未確認。LB 統一の方針とも合わない。
  - Key Vault と提携した認証局: 有料。DNS 検証の可否は未確認。
  - よって Azure は Let's Encrypt（lego）を使い、バックエンドの更新ジョブを使い回す。

## 7. 監視

- Route 53 のヘルスチェック:
  - 対象: 各クラウドの名前（§2。既定は `<サイト名>.<クラウドの PUBLIC_DOMAIN>`）。
  - 方式: HTTPS、パス `/`、30 秒間隔、3 回で異常。切り替わりまで約 1.5 分（既定値。2026-12-05 決定）。サイトの設定（`healthCheck`・`path`・`requestInterval`・`failureThreshold`）で上書きできる。
  - 重み: 各クラウド 1（均等。2026-12-05 決定）。サイトの設定（`weight`）で上書きできる。
  - 用途: 切り替え。異常の通知もする。
- API の死活監視（`apiHealthTargets`）とは**別の一覧**にする。
- 証明書の期限の監視（2026-12-05 決定）:
  - AWS: ACM の `DaysToExpiry` が 30 日を切ったらアラーム。ACM は残り 60 日で更新するので、鳴ったら更新失敗。
  - Google: 外形監視の証明書の残り日数でアラーム。
  - Azure: 更新ジョブの失敗をログでアラーム（レプリケーション監視と同じ形）。
  - `IMPORT` の証明書は自動更新されないため、この監視で気づく。

## 8. cdktn の構成

- リポジトリは 1 つ。名前を `cdktn_multicloud_backend` → `cdktn_multicloud_webinfra` に変えた（2026-12-05 決定、同日に GitHub 上のリポジトリ名を変更済み）。手元のフォルダー名も `cdktn_multicloud_webinfra` に変える予定。作業用のコンテナを作り直すときに、ユーザーが合わせて変更する。
- スタックを分ける:

| スタック | 中身 | 備考 |
|---|---|---|
| `base` | 各クラウドの公開ゾーン、親ゾーンへの委任、通知先。ほかに共有するものは相談 | 構築は base が先 |
| `backend` | 今のもの | — |
| `frontend` | 新規 | フロントエンドだけ・バックエンドだけは、スタックの選び方で |

- state はスタックごと（例: `state/<env>/<stack>.tfstate`）。
- フロントエンドのオーケストレーター（例: `src/stacks/frontend/<cloud>/`）が constructs を使い回す。設定は `src/config/frontend/`。
- 今の作りから変えること:
  - 公開ゾーンは、今は API の LB の設定から作っている。base で、ゾーンの設定から作る形に変える。
  - スタックのクラス `MultiCloudBackendStack` を組み替える。
  - 通知先を移す。
- 決定（2026-12-05）:
  - Azure の Let's Encrypt の更新ジョブは、フロントエンド専用の Container Apps 環境（従量課金、VNet なし）に置く。証明書の更新だけに使う。今の backend の環境は使わない（§6）。
  - Azure の Application Gateway の VNet は、フロントエンド専用で独立させる。バックエンドの VNet は使わない。
  - スタックをまたぐ値の受け渡しは直接しない。各クラウドの `PUBLIC_DOMAIN` のゾーンを名前で検索する（データソース）。スタック同士がつながらず、フロントエンドだけでも作れる。

## 9. 設定ファイル（複数サイト）

- 方針: backend の設定（配列 ＋ `build`、`byEnv`）を踏襲する。静的サイトは複数作れる。
- 配置（2026-12-05 決定）:

```
src/config/frontend/
 ├ sites.ts            … サイトのリスト（公開の名前・ゾーン・各クラウドの項目への参照・重み・ヘルスチェック）
 ├ aws/staticsites.ts  … CloudFront＋S3 のリスト（1 件 = 1 サイト分）
 ├ google/loadbalancers.ts … 共有するグローバル LB のリスト（entry.type = "shared" のとき）
 ├ google/staticsites.ts   … GCS のリスト（entry を持つ）
 ├ azure/appgateways.ts    … 共有する Application Gateway のリスト（entry.type = "shared" のとき）
 ├ azure/staticsites.ts    … Blob のリスト（entry を持つ）
 └ cicd.ts             … フロントエンドの CI/CD の設定（サイト 1 つ分。§16.7）
```

### 9.1 共通の決まり（backend と同じ）

| 決まり | 内容 |
|---|---|
| `build` | 各エントリーの先頭に置く。`build: false` のエントリーは作らず、検証もしない |
| `name` | 必須。`key` は省略できる（Terraform のアドレス。既定は `key ?? name`） |
| `names: {...}` | 実際のリソース名。省略時は既定の名前 |
| 環境ごとの値 | `byEnv({...})`、`envScopedName(...)` |
| 秘密情報 | `process.env` だけから読む |
| 参照 | 名前で参照する |
| 位置 | construct の ID に、リストの位置を使わない |
| 参照先がない場合 | 参照先がない、または `build: false` のとき、synth はエラーで止まる（backend のような黙った既定値への切り替えはしない） |
| 一覧の追加 | 新しいリストは construct-ids の逆引きテストと `docs/configuration` の表に加える |

### 9.2 例（イメージ。確定ではない）

(1) `src/config/frontend/sites.ts`（2 クラウド以上の例と、1 クラウドだけの例）:

```ts
export const frontendSiteConfigs: FrontendSiteConfig[] = [
  {
    build: true,
    name: "feweb",
    publicName: byEnv({ dev: "feweb.tohonokai.com", prod: "<本番のルートドメイン>" }),
    zone: { createZone: true, delegateFromParent: true },
    clouds: {
      aws: { staticSite: "feweb", weight: 1 },
      google: { staticSite: "feweb", weight: 1 },
      azure: { staticSite: "feweb", weight: 1 },
    },
    healthCheck: { path: "/", requestInterval: 30, failureThreshold: 3 },
  },
  {
    // 1 クラウドだけ: publicName を省略する。書かないクラウドには置かない
    build: true,
    name: "feweb-aws",
    clouds: {
      aws: { staticSite: "feweb-aws" },
    },
  },
];
```

既定値（`weight: 1`・`healthCheck` の値）は 2026-12-05 に決定（§11）。

(2) `src/config/frontend/azure/staticsites.ts`:

```ts
export const azureStaticSiteConfigs: AzureStaticSiteConfig[] = [
  {
    build: true,
    name: "feweb",
    entry: {
      type: "dedicated",
      sku: "Basic", // 検証で使う（2026-12-05 決定）
      // type: "shared", lbName: "frontend-appgw" // 共有するとき（azure/appgateways.ts の name）
    },
    names: { storageAccount: envScopedName("feweb") },
    dnsConfig: { subdomain: PUBLIC_DOMAIN, fqdn: `feweb.${PUBLIC_DOMAIN}` },
    certificateConfig: { enabled: true, mode: "LETS_ENCRYPT" },
  },
];
```

### 9.3 検証（synth で止める）

- 公開の名前が 2 クラウド以上にあるとき、その各クラウドは `certificateConfig.enabled: true` が必要。
- 参照（`staticSite`・`lbName` など）は、存在して `build: true` のものだけ。
- ホスト名（各クラウドの名前・公開の名前）は、全体で一意（`src/shared/hostnames.ts` と同じ考え方）。
- Azure の Basic SKU: 1 つの入り口のリスナーとルールは、それぞれ 5 件まで（§12 の制限）。

### 9.4 既定値（2026-12-05 決定）

- `weight`: 各クラウド 1（均等）。
- `healthCheck`: パス `/`、HTTPS、間隔 30 秒、失敗 3 回で外す（切り替わりまで約 1.5 分）。サイトの設定で上書きできる。
- `zone`: ゾーンを作り、親ゾーンから委任する形だけを実装する。既存ゾーンを使う形は保留（§12）。

## 10. パイプライン

- 各クラウドのパイプラインで、フロントエンドのリポジトリからビルドして配る。
- 配る先は各クラウドのバケット。AWS は CloudFront のキャッシュの削除も行う。
- AWS・Google は、今の設定の配列に足せる（2026-12-24 に変更。フロントエンドは専用の設定 `src/config/frontend/cicd.ts` にした。§16.7）。
- Azure は、パイプラインを 1 本しか作らない作りだった（2026-12-24 に変更。フロントエンドは §16.7 の Azure DevOps のパイプラインを別に作る）。

## 11. 決定事項（2026-12-05）

| 項目 | 決定 |
|---|---|
| 静的サイトのホスティング | やる |
| フロントエンド用の新しいリポジトリ | 作る |
| 各クラウドのパイプライン | 各クラウドでビルドして配る |
| 公開の名前 | 本番はルートドメイン、検証は `feweb.tohonokai.com` を独立したゾーンにしてそのルート。設定で切り替え（2026-12-05） |
| 重み付けと切り替え | 2 または 3 クラウド同時稼働（配置による）。異常なクラウドは外す |
| 入り口 | AWS は CloudFront ＋ S3、Google はグローバル LB ＋ GCS、Azure は Application Gateway ＋ Blob |
| 配置 | 1 クラウド・2 クラウド・3 クラウドのどれでもよい（バックエンドと同じ）。2 クラウド以上は公開の名前を使い、重み付けとヘルスチェックで切り替える。1 クラウドだけのときは公開の名前を省略できる（2026-12-05） |
| 証明書 | 各クラウドのサイトに `certificateConfig`（バックエンドの ALB と同じ形）。mode は AWS `AWS_MANAGED`・`IMPORT`、Google `CERTIFICATE_MANAGER`・`IMPORT`、Azure `LETS_ENCRYPT`・`IMPORT`。`enabled: false` は証明書を発行しない（主に 1 クラウドだけで動かすとき）。`enabled: false` のクラウドは公開の名前に入れられない（synth エラー）（2026-12-05） |
| 入り口の共有 | Google と Azure は、サイトごとに `entry` で `dedicated`（サイト専用）か `shared`（フロントエンドの入り口の一覧を共有）を選ぶ。バックエンドの LB・Application Gateway は共有しない。理由: Azure の Application Gateway は、リスナーとルールを 1 つのリソースに全部書くため、共有するとフロントエンドの変更がバックエンドのスタックに入る。Google のバックエンド LB はリージョン単位で、フロントエンドはグローバル（2026-12-05） |
| 各クラウドの名前 | 既定は `<サイト名>.<そのクラウドの PUBLIC_DOMAIN>`（例: `feweb.azuretest.tohonokai.com`）。設定で変えられる。ヘルスチェックの対象と直接アクセス用。証明書が有効なら証明書に含める（2026-12-05） |
| Azure の証明書 | Let's Encrypt。公開の名前の DNS 検証は、Route 53 の `_acme-challenge` に Azure DNS を指す CNAME を置き、ジョブは Azure DNS にだけ書く（Route 53 の権限は持たせない。2026-12-05 に変更。§15.2 の 2） |
| Azure の Key Vault（フロントエンド） | 公開アクセスあり、RBAC だけで守る。更新ジョブの Container Apps の環境は VNet なし（2026-12-05。§15.2 の 1） |
| スタックの分け方 | base に各クラウドの `PUBLIC_DOMAIN` のゾーンと親ゾーンへの委任を移す。ゾーンの設定はバックエンドの LB の設定から切り離す。state は `state/<env>/<スタック名>.tfstate`。stage は環境で 1 つ（2026-12-05。§15.2 の 3） |
| Azure の Application Gateway の SKU | 設定で選べる（`entry.sku`）。検証は `Basic`（2026-12-05） |
| cdktn のリポジトリ | 1 つ。名前は `cdktn_multicloud_webinfra`（2026-12-05 に GitHub 上と手元のフォルダー名を改名済み）。スタックは base・backend・frontend |
| 設計書の置き場所 | cdktn（`app/docs/ai/feat05_frontend_design.md`） |
| 重み付けとヘルスチェックの既定値（2026-12-05） | 重みは各クラウド 1（均等）。ヘルスチェックはパス `/`、HTTPS、間隔 30 秒、失敗 3 回で外す（切り替わりまで約 1.5 分）。サイトの設定で上書きできる（§7・§9.4） |
| ゾーン（2026-12-05） | ゾーンを作り、親ゾーンから委任する形だけを実装する。既存ゾーンを使う形（本番のルートドメインなど）は本番の構成を決めるときに検討（§12）。親アカウントのポリシーのサブドメイン一覧に `feweb` を足すのは利用者の手作業（手順は実装時に渡す）（§5.2・§5.3） |
| 本番の親ゾーンへの書き込み権限（保留） | 本番は構成が変わる可能性があるため、今は検討しない（§5.4・§12） |
| ヘルスチェックの置き場所（2026-12-05） | 子アカウント（ゾーン `feweb` と同じワークロードのアカウント）（§5.5） |
| Azure の VNet（2026-12-05） | フロントエンド専用で独立させる。バックエンドの VNet は使わない（§4・§8） |
| スタック間の値の受け渡し（2026-12-05） | 直接受け渡さず、各クラウドの `PUBLIC_DOMAIN` のゾーンを名前で検索する（データソース）。スタック同士がつながらず、フロントエンドだけでも作れる（§8） |
| 証明書の自動更新と監視（2026-12-05） | AWS（ACM）・Google はクラウドが自動更新。Azure はバックエンドの更新ジョブを使い回し、フロントエンド専用の軽量な Container Apps 環境（従量課金、VNet なし）で動かす。監視は AWS の `DaysToExpiry`（30 日を切ったらアラーム）、Google は外形監視の残り日数、Azure は更新ジョブの失敗ログ（§6・§7） |
| フロントエンドのリポジトリ名 | `Otazoman/multipleclouds-frontend-app`（2026-12-12 に決定。§16.1） |
| Azure の Application Gateway の配置（2026-12-06） | 同じ App Gateway 用サブネットに複数の Application Gateway を置ける（v2 系のみ。Basic と Standard_v2 は混在可、v1 は不可）。ゲートウェイごとのリソース名の衝突は synth で止める。Basic を同一サブネットに複数置けることは dev で確認する（§12） |
| Azure の HTTP(80) リスナー（2026-12-06） | リダイレクト用のリスナーはサイトごとに 1 つ（現状維持）。理由: App Gateway のリダイレクトは転送先のリスナーが転送元の全ホスト名を持つ必要があり、サイトごとの HTTPS リスナー（ホスト名ごとの証明書）と両立しない。Basic 1 台に証明書付きで 2 サイトまで。増える場合は Gateway を追加するか、設定で Standard_v2 にする（§12） |
| Azure の権限（2026-12-06） | Gateway の ID に Key Vault Secrets User、更新ジョブの ID に DNS Zone Contributor と Key Vault Certificates Officer、cdktn の ID に Key Vault Secrets Officer（承認済み） |
| Azure の CI/CD（2026-12-06） | （2026-12-24 に変更。§16.7）Azure は Azure DevOps のパイプラインで配る。元の決定: フロントエンドは GitHub Actions（PR6。§12） |
| バックエンドの ACM 証明書の検証名（PR5 方針、2026-12-06） | バックエンド ALB の ACM 証明書で、2 つ目以降の名前（SAN）の検証レコードが作られない既存の不具合を PR5 で直す。全名前の検証レコードを作る（バックエンドの synth も変わる）（§15.4） |

## 12. 未決・相談事項

- Azure の Application Gateway の SKU は、設定で選べるようにし、検証は `Basic` を使うことに決定（2026-12-05）。以下は Basic を使うときの注意。
  - Basic は preview（機能の登録 `AllowApplicationGatewayBasicSku` が要る）。2026-12-05 の調査でも Learn は preview・登録必須の記載のまま（GA の告知を見たという情報もあるが未確認）。利用者の記憶では登録なしで使えた。2026-12-05 に検証用サブスクリプションで確認した結果は `NotRegistered` だったため、同日に `az feature register` で登録し `Registered` を確認、`az provider register --namespace Microsoft.Network` も実行した。Terraform の azurerm は `sku { name = "Basic", tier = "Basic" }` を書ける（導入バージョンは未確認）。容量は 1〜2、自動スケールなし。SLA の記載が矛盾している（99.9% と、preview では無しの記載）。
  - Basic の制限: リスナー 5、ルール 5、バックエンドプール 5、200 接続/秒。Key Vault の証明書・マルチサイトは使える。URL の書き換え・mTLS・Private Link・WAF は使えない。
  - 代わりの案（後で検討）: Container Apps の外部環境（§14）。
- API のドメインと API-23 との関係。
- 費用の見積もり（§14）。

### 保留（2026-12-05 決定。構成が決まったら検討する）

- 本番の親ゾーンへの書き込み権限（§5.4）。本番は構成が変わる可能性があるため、今は検討しない。
- 既存ゾーンを使う形（本番のルートドメインなど）（§5.3）。本番の構成を決めるときに検討する。
- フロントエンドのリポジトリの名前: 2026-12-12 に `multipleclouds-frontend-app` と決定（§16.1）。保留から外した。
- Blob 静的 Web サイトのエンドポイントは匿名で読める（PR4 の制限。2026-12-06）。閉じる案（App Gateway のサブネットにサービスエンドポイントを置き、ストレージのファイアウォールを既定拒否にする）は、cdktn の実行元が固定 IP でないため今は採用しない。PR6 の実行場所は 2026-12-24 に GitHub Actions から各クラウドのサービスに変わった（§16.7）。ホステッドの実行環境も固定の IP がないため、閉じる案は今も採らない。cdktn がデータプレーンを通る必要があるかを dev で確認する。
- Basic を同一サブネットに複数置けることは dev で確認する（§11）。

## 13. 構築で確かめること

- ゾーンのルートで、CloudFront のエイリアスと A レコードを 1 つの重み付けのまとまりに混ぜられるか。
- エイリアスのレコードにヘルスチェックを付けて外せるか。
- 重み付けレコード（エイリアスと A レコード）とヘルスチェックの切り替え（異常時の移り方と時間）。
- ACM の確認用 CNAME を、`feweb` のゾーンに置いて発行できるか。本番のルートドメインのゾーンを別アカウントに置く場合は、別途確かめる。
- Google の証明書を、DNS が他を向いている間に発行・更新できるか。
- Azure の更新ジョブ（フロントエンド専用の Container Apps 環境から）が、Route 53 の CNAME をたどって Azure DNS の TXT で発行・更新できるか。Google（`PER_PROJECT_RECORD`）と ACM の検証レコードとぶつからないか。
- Application Gateway → Blob の Host の置き換えとプローブ。
- GCS を非公開にして、グローバル LB から読めるか。
- 切り替えにかかる時間。
- Azure の Basic SKU:
  - 課金の単位（固定 20 容量単位で課金されるか、使った分か）。
  - preview の登録（`AllowApplicationGatewayBasicSku`）: 検証用サブスクリプションで登録済み（2026-12-05）。
  - Basic で固定 IP とカスタムプローブが使えるか。
  - SLA の扱い。
- `enabled: false` の AWS（`xxxx.cloudfront.net`）で、HTTPS の配信が動くか。

## 14. 費用の目安（未確定）

| 項目 | 目安 |
|---|---|
| Google のグローバル LB の転送ルール 1 つ | 月 18 ドル前後 |
| Route 53 のヘルスチェック（AWS 以外の宛先・HTTPS）1 件 | 月 2.75 ドル前後 |
| CloudFront・ストレージ・転送量 | 使った分 |
| Azure の入り口（下の比較） | — |

Azure の入り口の比較（Japan East・従量課金。Azure Retail Prices API の値。料金ページでは未確認）:

| 入り口 | 目安（月・US$） | 備考 |
|---|---|---|
| Application Gateway Standard_v2 | 固定 ≈ 212 ＋ 容量単位 → ≈ 221〜280 | 最小容量を 0 にしても固定料金は残る |
| Application Gateway Basic（preview） | 固定 ≈ 18（Japan East 0.0243/h）＋ 容量単位 0.008/h（1 単位 ≈ 6/月）→ ≈ 24〜27。固定 20 容量単位で課金される場合は ≈ 138（未確認） | preview。制限は §12 |
| Container Apps の外部環境 | ≈ 5〜10 ＋ 環境の管理料金（≈ 73 の可能性。未確認） | 固定 IP。証明書は PFX か Key Vault。環境を作り直すと IP が変わる。配信は Blob から nginx のコンテナに変わる。バックエンドの Container Apps 環境は内部用のため再利用できない |
| 単一の VM ＋ nginx | ≈ 10〜15 | 単一障害点。非推奨 |

- 決定: 検証は Application Gateway Basic で始める（2026-12-05。§12）。

## 15. 作業計画（2026-12-05 作成。§15.2 は決定済み）

### 15.1 今のコードの状況（2026-12-05 調査）

- （2026-12-06 に修正。調査時点の記述は古い）スタックは `BaseStack`・`MultiCloudBackendStack`・`FrontendStack` の 3 つ（`src/stacks/`、`app.ts`）。frontend の state は `state/<env>/frontend.tfstate`（`src/stacks/frontend/FrontendStack.ts`）。
- スタック id `app` を前提にしている箇所: `scripts/before-destroy.sh:10`、`docs/operations.md:145`、テストの合成ヘルパー `scripts/dev/synthMatrix.ts:95`。
- （2026-12-06 に構成を変更。以下は変更後の場所）各クラウドの `PUBLIC_DOMAIN` のゾーンは `src/stacks/base/publicZones/<cloud>.ts` が作り、`src/stacks/backend/clouds/<cloud>/dns.ts` は名前で検索するだけ。親ゾーンへの委任（`src/shared/publicDnsDelegation.ts`）は base スタックで作る。
- `buildStage()` は環境ごとに 1 つの値（スタックの区別はない）。
- 使い回せる部品と、足りないところ:
  - ACM（`src/constructs/certificates/awsacm.ts`）: ゾーンを名前で探すので、そのまま使える。CloudFront 用は us-east-1 のプロバイダを渡す。
  - Route 53 のヘルスチェック（`src/constructs/observability/awshealthcheck.ts`）: そのまま使える。
  - Route 53 の重み付けレコード: コードがない。新しく作る。
  - Google の証明書（`src/constructs/certificates/googlemanagedssl.ts`）: Certificate Manager は REGIONAL だけ。グローバル LB 用（証明書マップ、DNS 認証）に広げる必要がある。
  - Google の LB（`src/constructs/loadbalancer/googlelb.ts`）: リージョンの LB 用で VPC が前提。グローバル LB＋GCS のバックエンドバケットは新しく作る。
  - Azure の Application Gateway（`src/constructs/loadbalancer/azureappgw.ts`）: SKU の型が `Standard_v2 | WAF_v2` だけ。`Basic` を足す。
  - Azure の Key Vault（`src/constructs/secrets/azurekeyvault.ts:61`）: 公開アクセスなし。プライベートエンドポイントだけで、VNet が必要。
  - Azure の証明書更新ジョブ（`src/constructs/container/azurecertjob.ts`、`scripts/azure/cert-renew.sh:84`）: lego は Azure DNS（`--dns azuredns`）だけに対応。Route 53 には書けない。
  - Azure のパイプライン（`src/config/shared/azure/cicd.ts`、`src/stacks/backend/clouds/azure/cicd.ts`）: 設定も処理も 1 本だけ（§10）。
- cdktn 0.25.1 で複数スタックをどう deploy・destroy するか（スタック名の指定、順番）は未確認。

### 15.2 決めること（設計の見直し）

調査で、これまでの決定と合わないところが見つかった。

1. Azure の更新ジョブの置き場所（§8 の「VNet なし」の見直し）
   - Key Vault はプライベートエンドポイントだけなので、VNet のない環境のジョブからは書けない。
   - 提案: フロントエンド専用の VNet（Application Gateway のために作る）に、更新ジョブ用の Container Apps の環境と、Key Vault のプライベートエンドポイントを置く。Key Vault の守り方はバックエンドと同じになる。費用はプライベートエンドポイントの分（月 ≈ 7〜8 ドル）が増える。
   - 別案: フロントエンドの Key Vault だけ公開アクセスを有効にする（RBAC だけで守る）。セキュリティの変更になる。
   - **決定（2026-12-05）: 別案。フロントエンドの Key Vault は公開アクセスを有効にし、RBAC だけで守る。** バックエンドの Key Vault は今のまま（プライベートエンドポイントだけ）。これで、更新ジョブの Container Apps の環境は VNet なしのままでよい（§8 の決定どおり）。Key Vault の部品（`src/constructs/secrets/azurekeyvault.ts`）に、公開アクセスを選べる設定を足す。
2. Azure の Let's Encrypt の DNS 検証（§11 の「Route 53 への最小限の書き込み権限」の見直し）
   - 提案: Route 53 の `_acme-challenge.<公開の名前>` に、Azure DNS の `_acme-challenge.<Azure の名前>` を指す CNAME を 1 つ置く（cdktn が作る固定のレコード）。lego は CNAME をたどるので、ジョブは Azure DNS にだけ書けばよい。今の `cert-renew.sh` をほぼそのまま使え、AWS の資格情報を Azure に置かなくてよい。
   - Google は `PER_PROJECT_RECORD`、ACM は別の名前の検証レコードを使うので、この CNAME とぶつからない（構築で確かめる）。
   - 別案: lego の route53 プロバイダを使い、最小限の IAM の資格情報を Key Vault に置く（決定どおり）。
   - **決定（2026-12-05）: 提案（CNAME をたどる方式）。**
3. base スタックの作り方
   - dev の state は空（環境は毎回作り直す）なので、state の移動は要らない。分割する前に、すべての環境を destroy しておくことが条件。
   - 提案: base に各クラウドの `PUBLIC_DOMAIN` のゾーンと親ゾーンへの委任を移す。ゾーンの設定はバックエンドの LB の設定から切り離す。フロントエンドだけを作るときも base は作る。
   - state は `state/<env>/<スタック名>.tfstate` に分ける。`buildStage()` は今のまま環境で 1 つ（スタックごとに分けない）。
   - **決定（2026-12-05）: 提案どおり。**

### 15.3 作業の順番（PR の単位）

コードの変更を含むので、すべて PR にする。各 PR で jest（合成テスト）を通し、dev への deploy と destroy は利用者が行う。

1. **PR1: スタックの分割**
   - `MultiCloudBackendStack` を base・backend に分け、空の frontend スタックを足す。
   - ゾーンと親ゾーンへの委任を base に移す。ゾーンの設定を独立させる。
   - state のパス、`before-destroy.sh`、`docs/operations.md`、合成ヘルパーとテストを直す。
   - 先に cdktn 0.25.1 の複数スタックの使い方（順番、指定）を確かめる。
   - 確認: 分割の前後でバックエンドのリソースが同じであること（合成結果の比較）、dev で base → backend の deploy と、逆順の destroy。
2. **PR2: フロントエンドの設定と AWS**
   - `src/config/frontend/`（sites と aws の静的サイト）、合成時の検査（§9.3）。
   - S3＋CloudFront（OAC）＋ACM（us-east-1）、各クラウドの名前のレコード。
3. **PR3: Google**
   - Certificate Manager のグローバル版（証明書マップ、DNS 認証）。
   - グローバル LB＋GCS のバックエンドバケット。`entry` の dedicated・shared。
4. **PR4: Azure**
   - フロントエンド専用の VNet、Blob の静的サイト、Application Gateway（`Basic` を足す）、Key Vault。
   - Key Vault は公開アクセスあり・RBAC だけ（§15.2 の 1）。証明書の更新ジョブ用の Container Apps の環境（VNet なし）と、更新ジョブの使い回し（§15.2 の 2 の決定に従う）。
5. **PR5: 公開の名前**
   - `feweb` のゾーンの作成と親ゾーンからの委任（親アカウントのポリシーに `feweb` を足す作業は利用者）。
   - ヘルスチェック、重み付けレコード、証明書の期限の監視（§7）。
   - 確認: クラウドを 1 つ止めて、そのクラウドが外れること（§13）。
6. **PR6: パイプライン**（フロントエンドのリポジトリと CI/CD の形が決まってから）
   - 各クラウドのパイプライン。Azure は複数のパイプラインを作れるように直す（§10）。

PR2〜PR4 はクラウドごとに独立しているので、順番は入れ替えられる。1 クラウドだけの構成（証明書なしを含む）は、各 PR の中で確かめる。

### 15.4 PR2〜PR4 の決定（2026-12-06）

事前調査（PR2 AWS、PR3 Google、PR4 Azure）を受けて決めたこと。

1. バケットを中身ごと消せるか（S3 の `forceDestroy`、GCS の `forceDestroy`、Blob）: サイトごとに設定ファイルで指定する（`byEnv` で環境ごとに変えられる）。dev 固定にはしない。
2. SPA 向けの 404 → `/index.html`: サイトごとに設定ファイルで選ぶ。
3. CloudFront の配信地域（`priceClass`）: 設定ファイルで選ぶ。
4. Azure のリソースグループ: 手で作ったリソースグループを使う（フロントエンドのスタックでは作らない）。名前は設定ファイルで指定する。
5. Azure のフロントエンドの VNet: `10.200.0.0/16`（第 2 オクテットは 2 桁か 3 桁を使う方針）。既存のアドレス計画のテストで重なりを確かめる。
6. Let's Encrypt の CNAME の行き先: 公開の名前の `_acme-challenge` は、Azure DNS の専用の名前（例: `_acme-challenge-public.feweb.azuretest.tohonokai.com`）を指す。Azure の名前の検証用 TXT と同じ名前に重ならないようにする。lego は CNAME を 1 段たどり、行き先の名前に TXT を書く。Azure DNS のゾーンは `AZURE_ZONE_NAME` の固定値。
7. Google の API: Compute、Cloud DNS、Cloud Storage の API を手順書（`docs/getting-started(.ja).md`）の有効化の表に足す（PR3 で行う）。

事前調査で分かった、実装で扱うこと:

- AWS: CloudFront の部品は新しく作る（S3＋OAC＋CloudFront）。ACM の部品は us-east-1 のプロバイダーを渡して使う。ACM の部品は検証レコードを 1 件しか作らないので、名前を 2 つ以上入れる PR5 で直す（既存の ALB のアドレスが変わる場合は、そのときに承認を取る）。
- Google: Certificate Manager の部品に、グローバル（location `global`、証明書マップとエントリ）の道を足す。リージョン用の道は変えない。静的サイト用のグローバル LB の部品（バックエンドバケット）は新しく作る（今のグローバル LB の部品はバックエンドサービス専用で、Certificate Manager の証明書を無視するため）。
- Azure: Application Gateway の部品に `Basic`、待ち受けのホスト名、ヘルスプローブを足す（未指定なら今と同じ合成結果）。Key Vault の部品に公開アクセスの設定を足し、そのときはプライベートエンドポイントを作らない。Blob の静的サイトは `azurerm_storage_account_static_website`。更新ジョブの部品とスクリプトはそのまま使う（公開イメージ、VNet なしの Container Apps の環境で動く）。
- 構築で確かめること: 非公開の GCS バケットを LB から読めるか、`allowNestedItemsToBePublic=false` で `$web` を配信できるか、Basic で `priority` と自動スケールの扱い、CloudFront の alias の `evaluateTargetHealth`。

### 15.5 PR5 の実装メモ（2026-12-06）

実装した内容（承認: 公開の名前の設計、ACM の SAN 検証の修正、通知先の設定、Log Analytics の保持 30 日）。

- 設定: `src/config/frontend/sites.ts` に `publicName`（`byEnv`。dev は `feweb.tohonokai.com`）と `zone`（`createZone`・`delegateFromParent`）。例は `build: false` のままなので、既定の synth は変わらない。通知の宛先は `src/config/frontend/notifications.ts`（既定は `ALERT_EMAILS`、`FRONTEND_ALERT_EMAILS` で上書き）。
- 検査（synth 時）: 名前の形式、`createZone` は `true` が必要、クラウドの静的サイトは built、重みは 0〜255 の整数、名前の重複。
- ゾーンと委任: `src/stacks/frontend/publicName.ts`。子アカウントの `Route53Zone`。委任は `createAwsNsDelegation`（親のプロバイダーは `providers.awsParentDns()`）。`src/stacks/frontend/FrontendStack.ts` から呼ぶ（stacks は自分の層のモジュールと `src/shared/` を import する。`src/stacks/frontend/` は `src/stacks/backend/` を import しない。`src/stacks/frontend/` が使う公開ゾーンの名前は `src/shared/publicZoneNames.ts`）。
- 重み付けレコード: クラウドごとに `A`（AWS はエイリアス）、`set_identifier` はクラウド名、`health_check_id` は Route 53 のヘルスチェック（HTTPS、そのクラウド自身のホスト名）。
- ACM（`src/constructs/certificates/awsacm.ts`、追加のみの変更）: 名前ごとに検証レコードを 1 つ作る（添字 0 は今の ID `record-${key}`、以降は `record-${key}-<添字>`）。ACM の検証の順番は synth 時に分からないため、各レコードは添字の検証オプションから値を取る。名前が複数のゾーンにまたがるときは、`Fn.lookup` で「オプションの `domain_name` からゾーン ID を選ぶ」形にする。ワイルドカードと親名は同じ検証レコードになるため、2 件以上のときは `allowOverwrite` を付ける（synth 時には重複を除けない）。引数: `zoneId`、`zoneIdOfName`（既存の `zoneName` は変えない）。
- CloudFront: `aliases` に公開の名前を追加（`extraAliases`）。
- Google: 証明書の DNS 認証のレコードを Route 53 のゾーンに書くオプション（`route53Zones`・`route53Provider`）。既定の動作は変えない。公開の名前は専用の入り口（`dedicated`）のみ。共有の入り口（`shared`）では synth が止まる（ホストルールの振り分け先が決まらないため）。
- Azure: 公開の名前は専用のゲートウェイのみ（共有は synth が止まる）。リスナーのホスト名と Let's Encrypt の対象に公開の名前を入れる。`_acme-challenge.<公開の名前>` は Route 53 の CNAME で `_acme-challenge-public.<Azure のホスト名>` を指す。lego v4.35.2 の README は「CNAME support by default」と書いているので、環境変数は要らない（`cert-renew.sh` は変えていない）。
- 監視: AWS は `DaysToExpiry` のアラーム（us-east-1 の SNS トピック）。Google はアップタイムチェック（`validateSsl`）と `time_until_ssl_cert_expires` のアラートポリシー。Azure は frontend 専用の Log Analytics ワークスペース（`azureCertEnvironment` の `logAnalyticsWorkspaceId` に接続）と、更新失敗のログに対するスケジュールされたクエリのアラート（アクショングループ）。
- 親アカウントのポリシー: `feweb` の追加は利用者の作業（`docs/configuration/frontend.md` の「運用者の作業」に JSON を載せた）。
- 未確認（dev で確認する）:
  - エイリアスと通常の `A` を同じ重み付けセットに混ぜること、エイリアスにヘルスチェックを付けること。
  - Azure の lego が CNAME の先の名前に TXT を書けること（`AZURE_ZONE_NAME` と CNAME の先のゾーンの一致）。
  - Azure のアラート 2 種（コンソールの `[cert-renew]` の失敗行（`returned HTTP` / `ERROR`）と、環境のシステムログの `Error`）が、実際の失敗に一致すること。スクリプトはバックエンドと共用なので変えていない（ERR トラップは、バックエンドの synth も変わるため見送り。承認が要る）。Microsoft のドキュメントには、ジョブ実行の失敗の理由は載っていない（テーブル名と列名は確認済み。docs/configuration/frontend.md）。
  - Google の DNS 認証のレコードを Route 53 に書いたとき、証明書が発行されること。
- 未実装・残り: Azure の synth テスト（CNAME と App Gateway の名前）は jest にない。`publicName` の既存ゾーン（`createZone: false`）は未対応（§12）。証明書が無効なクラウドに公開の名前があるときの検査は、各クラウドの orchestrator にある（AWS: `src/stacks/frontend/aws/staticsites.ts`、Google: 専用の入り口、Azure: `planGateways`）。`src/stacks/frontend/publicName.ts` の synth 時の検査はクラウドの built と名前の形式だけを見る。

## 16. PR6 の配信と API への経路（API-23）の設計（2026-12-12）

状態: 方針決定（2026-12-12、利用者）。§16.6 の要決定も同日に決めた。§16.5 の 1〜3 は 2026-12-12 に実装した（アプリ PR #14 の API-23a、cdktn PR #15 の API-23b、PR6a の frontend の経路。設定は `src/config/frontend/sites.ts` の `api`、経路は `src/stacks/frontend/apiroute.ts`）。4（PR6b: 配信の ID と GitHub のプロバイダー、`src/config/frontend/delivery.ts`）は 2026-12-13 に実装したが、2026-12-24 に PR #22 で置き換えた（GitHub Actions の部分は削除）。5（フロントエンドのリポジトリ）と 6 の単体の確認は 2026-12-24/25 に済んだ（§16.7）。3 クラウドを同時に確かめる部分は残る。§16.7 は §16.1・§16.4・§16.5・§16.6 の GitHub Actions の部分に優先する。
この節は §10（パイプライン）、§11 の「各クラウドのパイプライン」「Azure の CI/CD」「フロントエンドのリポジトリ名」、§12 の Blob の保留の記述を置き換える。

### 16.1 決定事項

| 項目 | 決定 | 理由・比べた案 |
|---|---|---|
| 配る仕組み | （2026-12-24 に変更。§16.7）フロントエンドのリポジトリの GitHub Actions で 1 回ビルドし、3 クラウドへ配る。各クラウドへは OIDC で入る（鍵を置かない） | ビルドが 1 回で 3 クラウドに同じものが届く。静的サイトは VPC の中に入らない。比べた案: 各クラウドのパイプライン（CodeBuild・Cloud Build・Azure DevOps。バックエンドと同じ形だが 3 回ビルドし、Azure DevOps は 1 本しか作れない作りの改修が要る）。frontend に Azure DevOps は使わない |
| 以前の決定の扱い | （2026-12-24 に変更。§16.7）§11 の「各クラウドのパイプラインでビルドして配る」は「各クラウドへ配る」に、「Azure は GitHub Actions」は 3 クラウドとも GitHub Actions に置き換える | — |
| リポジトリ | `Otazoman/multipleclouds-frontend-app`（API の `multipleclouds-api-app` と対）。利用者が手で作る | — |
| ブランチと環境 | バックエンドと同じ: `dev` → dev、`staging` → stg、`prod` → prod、`main` は記録のみ。（2026-12-24 に変更。§16.7）GitHub の environment を環境ごとに作り、OIDC の信頼も environment で絞る部分は使わない（ブランチの対応は残す） | — |
| GitHub 側の値 | （2026-12-24 に変更。§16.7）cdktn が GitHub のプロバイダー（`@cdktn/provider-github` 19.0.0。cdktn ^0.25 に対応）で、environment と Variables を作る。値はどれも秘密ではない（ロールの ARN など）ので Secrets は使わない | 比べた案: output に `gh variable set` の一覧を出して手で実行（依存関係が増えない）。値をリポジトリにコミットする案は、ARN にアカウント ID が入るので不可。依存関係の追加は実装の PR で承認を取る |
| API への経路（API-23） | フロントエンドの入口が `/api/*` を同じクラウドの API に転送し、そのとき秘密のヘッダーを付ける。API はヘッダーのない要求を 403 にする | ブラウザで動くサイトに置いた秘密は誰でも読めるので、「フロントエンドからだけ」は保証できない。防ぐのは API の入口への直接のアクセス（スキャナーなど）。WAF（API-25）は、あとで設定で切り替えられるようにした（feat11。既定は無効） |
| D1 ヘッダーを確かめる場所 | アプリ（API）のミドルウェア。3 クラウドで同じ | LB で断れるのは AWS の ALB だけ（Google は Cloud Armor で月約 12 ドル〜か未確認の回避策、Azure Application Gateway は WAF_v2 なしでは断れず月約 190 ドル増）。混在すると値の入れ場所と確かめ方が 3 通りになる |
| D2 確認の対象から外すパス | `/`・`/healthz`・`/readyz`（と `/api` を付けた同じパス）。GET でデータを返さない | LB のヘルスチェックと Route 53 のヘルスチェックは任意のヘッダーを付けられない |
| D3 入口からの経路 | `/api/*` は同じクラウドの API へ（他のクラウドには振り分けない）。公開の名前のヘルスチェックのパスは、API の経路を持つサイトでは `/api/readyz` にする（API が落ちたクラウドも重み付けから外れる） | — |
| D4 ヘッダーの値 | `.env.<env>` に 1 つ置く（DB の管理者のパスワードと同じ扱い。Terraform の state にも入る）。cdktn が入口の設定に入れ、API には AWS は Secrets Manager、Google Cloud は Secret Manager（どちらも cdktn が値を入れる）、Azure は Container App のシークレット（Key Vault はプライベートエンドポイントからしか入れないため）で渡す。新旧 2 つを受け付ける仕組みは作らない（入れ替えのときの短い 403 は許容） | 利用者の判断（移行は考えない） |
| D5 `api.<cloud>test…` | 残す（入口からの転送先と、D2 のパスのため）。ヘッダーのない要求は 403 | — |
| D6 スタックの独立 | 保つ。入口からの転送先は名前（設定）で指定し、frontend は backend の値を参照しない | — |
| D7 ヘッダーと値の名前 | ヘッダーは `X-Origin-Verify`、値の環境変数は `ORIGIN_VERIFY_TOKEN`（cdktn の `.env.<env>` と API のコンテナで同じ名前） | Google のカスタムヘッダーで使えない接頭辞（`X-Google`・`X-Goog-`・`X-GFE`・`X-Amz-`）に当たらず、アプリの環境変数とも重ならない |
| 運用者の確認 | ヘッダー付きで直接呼ぶ（`curl -H "<ヘッダー名>: $値" https://api.<cloud>test…/graphql`）。手順書の基本にする | フロントエンドがない構成でも使える |
| 消えたファイル | 3 クラウドとも、ビルドにないファイルを配信先からも消す（AWS `aws s3 sync --delete`、Google `gcloud storage rsync --delete-unmatched-destination-objects`、Azure `azcopy sync --delete-destination=true`） | 3 クラウドで同じ動きにし、古いファイルを残さない。`az storage blob upload-batch` は消さない。`az storage blob sync` はプレビューで、中身は azcopy。ストレージの論理削除（Microsoft の推奨）は使わない（サイトは git から配り直せる） |
| GitHub の認証 | （2026-12-24 に変更。§16.7）GitHub App。利用者が App を作り、`multipleclouds-frontend-app` にだけインストールする。権限は Administration（environment の作成）と Environments（environment の Variables）の書き込み、Metadata の読み取り。cdktn には App の ID、インストールの ID、秘密鍵のファイルのパスを `.env.<env>` で渡す（鍵そのものはリポジトリの外に置く） | 期限切れの作り直しがない。比べた案: fine-grained のトークン（作るのは簡単だが期限がある）。repo 単位の Variables は使わないので、Variables の権限は要らない |
| Blob の匿名読み取り | 開けたまま（§12 の保留を継続）。GitHub の実行環境の IP は決まっていないため（2026-12-24 に変更。§16.7: Azure DevOps のホステッドエージェントも固定の IP がないため、理由は同じ）、ストレージのファイアウォールで閉じる案は採らない。アップロードは RBAC（Storage Blob Data Contributor）で行う | — |

### 16.2 利用者の要求の流れ

```
ブラウザ ──https://feweb.<domain>/...────────▶ Route 53（重み付け、ヘルスチェック /api/readyz）
                                                  │ 正常なクラウドを 1 つ
                         ┌────────────────────────┼────────────────────────┐
                         ▼                        ▼                        ▼
                   CloudFront             グローバル LB（Google）   App Gateway（Azure）
                   /*     → S3            /*     → GCS               /*     → Blob
                   /api/* → api.awstest   /api/* → api.googletest    /api/* → api.azuretest
                          ＋ヘッダー              ＋ヘッダー                 ＋ヘッダー
                         │                        │                        │
                         ▼                        ▼                        ▼
                   ALB → ECS（API）       リージョンの LB → Cloud Run  App Gateway → Container Apps
                   ヘッダーがなければ 403（/、/healthz、/readyz を除く）
```

- ブラウザからは同じ名前（`/api/graphql`）で呼ぶので、CORS は要らなくなる。
- API は `/api` を付けたパスでも同じ応答をする（入口でパスを書き換えない。Azure の Basic SKU は URL の書き換えができず、CloudFront も関数なしでは書き換えられないため）。

### 16.3 クラウドごとの作り（cdktn の frontend スタック）

| クラウド | `/api/*` の経路 | ヘッダーの付け方 | 未確認（§16.6） |
|---|---|---|---|
| AWS | CloudFront にオリジン（カスタム、`api.awstest…`、HTTPS）と、`/api/*` のキャッシュの動作（キャッシュしない、Host 以外のヘッダーとクエリを転送）を足す | オリジンのカスタムヘッダー | — |
| Google | グローバル LB に、インターネット NEG（`INTERNET_FQDN_PORT`、`api.googletest…`、HTTPS）のバックエンドサービスと、URL マップのパスのルール（`/api` と `/api/*`）を足す | バックエンドサービスのカスタムのリクエストヘッダー（`customRequestHeaders`。cdktn のプロバイダーにある） | — |
| Azure | App Gateway に、FQDN（`api.azuretest…`）のバックエンドプールと、パスのルール `/api/*` を足す | 書き換えのルール（リクエストヘッダーの追加。Basic でも使える） | Basic のルール数の上限（5）とパスのルール |

- 設定: `src/config/frontend/sites.ts` のサイトに、API の経路（使うか、転送先の名前の決め方）を足す。名前は既定で `api.<そのクラウドの PUBLIC_DOMAIN>`。
- backend: API には AWS は Secrets Manager、Google Cloud は Secret Manager、Azure は Container App のシークレット（Key Vault はプライベートエンドポイントからしか入れないため）でヘッダーの値を渡し、API の環境変数に渡す。値は cdktn が入れる（DB のパスワードの A' と違い、ダミーではない）。

### 16.4 GitHub Actions の配信（cdktn が作るもの）（2026-12-24 に廃止。§16.7）

| クラウド | ID | 信頼の条件 | 権限 |
|---|---|---|---|
| AWS | GitHub の OIDC のプロバイダー（`token.actions.githubusercontent.com`。アカウントに 1 つ）と、ロール 1 つ | `repo:Otazoman/multipleclouds-frontend-app:environment:<env>` | サイトのバケットへの書き込み・削除・一覧、CloudFront のキャッシュの削除 |
| Google | Workload Identity のプールと OIDC のプロバイダー、サービスアカウント | 属性の条件でリポジトリと environment を絞る | サイトのバケットのオブジェクトの管理者、サービスアカウントの `workloadIdentityUser` |
| Azure | ユーザー割り当てのマネージド ID と、連携の資格情報 | 同上（subject） | ストレージアカウントの Storage Blob Data Contributor |
| GitHub | environment `<env>` と Variables（ロールの ARN、Workload Identity のプロバイダー、サービスアカウント、クライアント ID・テナント ID・サブスクリプション ID、各クラウドのバケット・ストレージアカウント・CloudFront の ID） | — | cdktn は GitHub App で入る（§16.1「GitHub の認証」） |

ワークフロー（フロントエンドのリポジトリに置く）: ビルドのジョブ 1 つ（成果物を保存）→ クラウドごとの配信のジョブ（互いに独立。1 つのクラウドが失敗しても他は続く）。AWS は `s3 sync --delete` と `cloudfront create-invalidation`、Google は `gcloud storage rsync --delete-unmatched-destination-objects`、Azure は `azcopy sync --delete-destination=true`（`azure/login` の後、Entra ID で入る）。どのクラウドに配るかは、GitHub の Variables の有無で決める。

### 16.5 作業の順番

1. **アプリ（API-23a）**: ヘッダーのミドルウェア（値が設定されていれば確かめる）、`/api` を付けたパスの受け付け、テスト。
2. **cdktn backend（API-23b）**: ヘッダーの値のシークレットと、API の環境変数。
3. **cdktn frontend（PR6a）**: 3 クラウドの `/api/*` の経路とヘッダー、公開の名前のヘルスチェックのパス。
4. **cdktn frontend（PR6b）**: 配信の ID（3 クラウド）と GitHub のプロバイダー（依存関係の追加の承認）。
5. **フロントエンドのリポジトリ（PR6c）**: 利用者がリポジトリを作り、サンプルのサイトとワークフローを置く。
6. 構築で確認（課金あり）。

### 16.6 未確認（調べた結果、2026-12-12）

- 決めた: ヘッダーと値の名前（§16.1 D7）、消えたファイル、GitHub の認証（§16.1）。
- 分かった（Google）: バックエンドサービスのカスタムのリクエストヘッダーは、インターネット NEG でも使える。URL マップのルールはバックエンドサービスとバケットのどちらも指せる。グローバルのインターネット NEG は LB のヘルスチェックを持てない（ヘルスチェックは Route 53 で行うので影響はない）。`/api` 単体が `/api/*` に一致するかは書かれていないので、両方をルールに書く。
- 構築で確認（Azure）: Basic SKU で、パスのルールと、リクエストヘッダーを足す書き換えが使えるか。公式の表では書き換えは Basic でも使えると読めるが、パスのルールと Basic の書き換えの上限は書かれていない。URL の書き換えは Basic では使えない（今回は使わない）。
- 実装で確認: GitHub のプロバイダーの App での認証（`app_auth` の ID、インストールの ID、秘密鍵の渡し方）（2026-12-24 に不要。§16.7）。GitHub Actions で `azcopy` が Entra ID（`azure/login` の後）で動く設定（Azure DevOps では 2026-12-25 に確認済み。§16.7）。
- 未確認: ALB のヘルスチェックはリスナーのルールを通らない（アプリで確かめるので影響はないが、記録として dev で確かめる）。
- 構築で確認: 3 クラウドで `/api/graphql` が入口経由で動き、直接のアクセスが 403 になること。API が落ちたクラウドが重み付けから外れること。

### 16.7 各クラウドの CI/CD への変更（2026-12-24）

状態: 決定（2026-12-24、利用者）。cdktn PR #22（merge `40fbde8`）で実装し、PR #23（merge `e73f9e0`）で Google の権限を 1 つ足した。dev で単体テストした（下の「単体テストの結果」）。この節は §16.1・§16.4・§16.5・§16.6 の GitHub Actions の部分に優先する。

**理由と要求**

- 利用者の要求: バックエンドから独立していること、VPC が要らないこと、CI/CD の作成を flag で ON/OFF できること。
- 受け入れた結果: サイトを各クラウドで 1 回ずつ、計 3 回ビルドする。

**比べた結果（§16.1 の GitHub Actions 案との比較）**

| 案 | 得るもの | 失うもの |
|---|---|---|
| 各クラウドのサービス（採用） | GitHub の environment・Variables・GitHub App・OIDC の設定が要らない。cdktn の GitHub プロバイダーと App の秘密鍵が要らない（`@cdktn/provider-github` を削除）。バックエンドの GitHub 接続を使い回せる（新しい接続は作らない）。各クラウドの中で完結する | 1 回のビルドで 3 クラウドに同じものを届ける形ではなくなる（3 回ビルドする）。各クラウドのビルド結果が同じになることは確かめていない。ビルドの定義が 3 つになる（`buildspec.yml`・`cloudbuild.yaml`・`azure-pipelines.yml`） |

**クラウドごとの作り**（`src/constructs/frontend/` の `aws`・`google`・`azure` の各 construct。ビルドの定義はフロントエンドのリポジトリ）

| クラウド | サービス | 実行の ID | 権限（対象） | ビルドに渡す値 | 開始 |
|---|---|---|---|---|---|
| AWS | CodeBuild（VPC なし。`buildspec.yml`） | サービスロール（プロジェクトごと） | ロググループへの書き込み。CodeConnections の接続の利用。サイトのバケットの一覧・取得・書き込み・削除。CloudFront の配信の無効化（`CreateInvalidation`） | 環境変数 `S3_BUCKET`、`CLOUDFRONT_DISTRIBUTION_ID` | 環境のブランチへの push（Webhook） |
| Google | Cloud Build（`cloudbuild.yaml`。GitHub 接続は 2nd gen） | サービスアカウント（専用） | プロジェクトの `logging.logWriter`。サイトのバケットの `storage.objectAdmin` と `storage.legacyBucketReader`（バケットだけ） | 置換変数 `_GCS_BUCKET` | 環境のブランチへの push（トリガー） |
| Azure | Azure DevOps（Microsoft のホステッドエージェント。`azure-pipelines.yml`） | ユーザー割り当てマネージド ID（サービス接続はワークロード ID 連携。秘密なし） | サイトのストレージアカウントの Storage Blob Data Contributor | パイプラインの変数 `STORAGE_ACCOUNT` | 環境のブランチへの push（パイプラインのブランチの指定） |

- 設定: `src/config/frontend/cicd.ts`（リポジトリ、ブランチの対応: `dev` → dev、`staging` → stg、`prod` → prod、各クラウドの値）。
- 作る条件: `clouds.<cloud>.features.frontendCicd`（`src/config/commonsettings.ts`。既定は `false`）が true で、そのクラウドが有効で、サイトを作る（`build: true`）とき。そのクラウドがサイトを作らないときは、警告を出してそのクラウドの CI/CD を作らない。
- AWS の CodeBuild は、ロールの権限の反映を 30 秒待つ（バックエンドと同じ。待たないと最初の deploy で `OAuthProviderException`）。

**単体テストの結果**（dev、1 クラウドずつ。フロントエンドと CI/CD だけ。バックエンドなし）

- AWS と Google は 2026-12-24、Azure は 2026-12-25。
- 3 クラウドとも: 手動のビルドでサイトが配られた。`dev` への push で自動でビルドが始まり、新しいコミットが出た（push から約 90 秒（AWS）、75 秒（Google）、45 秒（Azure））。リポジトリから消したファイルがサイトからも消えた。
- Azure は秘密なしで動いた（ワークロード ID 連携）。`azcopy` は Azure CLI のログインで動いた。cdktn のサービスプリンシパルでサービス接続を作れた。
- 環境はクラウドごとにテストの後で destroy した（AWS と Google は 2026-12-24、Azure は 2026-12-25）。

**まだ確かめていないこと**

- 証明書、公開の名前と DNS、`/api/*`。
- 3 クラウドの CI/CD を同時に動かすこと（FEATURE-PLAN §2 の ④ で確かめる）。
- ビルドの失敗の通知（未実装。提案のみ。FEATURE-PLAN の FE-CICD）。
- フロントエンドのリポジトリの `staging`・`prod` ブランチ（未作成）。
