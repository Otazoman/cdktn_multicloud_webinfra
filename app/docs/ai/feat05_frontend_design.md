# FEAT-05: フロントエンド（静的サイト）の設計

- 状態: 設計中（初版 2026-12-05）。関連: アプリの `docs/ai/FEATURE-PLAN.md` の FE-01、API-23（API にフロントエンドからだけ届く仕組み）、API-25（WAF・レート制限）。

## 1. 目的と要件

- 静的サイトのホスティング（StaticWebsiteHosting）。フロントエンドとバックエンドをセットで扱える。フロントエンドだけ・バックエンドだけ・両方のどれでも構築できる。
- 公開の名前は、本番はルートドメイン（ゾーンのルート）、検証は `feweb.tohonokai.com`（独立したゾーンのルート。親ゾーン `tohonokai.com` から NS で委任）。設定で切り替える。3 クラウドで同時に稼働（Active-Active-Active）し、落ちたクラウドは自動で外す。どのクラウドにつながっても証明書のエラーを出さない。
- フロントエンドのコードは新しい専用のリポジトリ。各クラウドのパイプラインでビルドして配る。
- 静的サイトを複数作れるようにする（設定は §9。相談中）。

## 2. 全体の構成

```
利用者
  │ DNS 問い合わせ
  ▼
Route 53（検証: ゾーン feweb.tohonokai.com。親 tohonokai.com から NS で委任）
  ゾーンのルート（feweb.tohonokai.com）の重み付けレコード × 3（各レコードにヘルスチェック）
  │ 正常なクラウドを重みで 1 つ返す
  ▼
  ├─ AWS:    CloudFront のエイリアス → CloudFront → S3
  ├─ Google: A レコード（固定 IP）→ グローバル外部 LB → GCS（バックエンドバケット）
  └─ Azure:  A レコード（固定 IP）→ Application Gateway → Blob（静的サイト）

各クラウドの名前（仮: feweb.awstest.tohonokai.com / feweb.googletest.tohonokai.com / feweb.azuretest.tohonokai.com）
  ※ ヘルスチェックの対象と直接アクセス用。各クラウドの公開ゾーンに置く。名前は設定で決める（§12）
```

- ゾーンのルートには CNAME を置けないので、重み付けは CloudFront のエイリアスと A レコード（固定 IP）で作る。
- エイリアスと A レコードを 1 つの重み付けのまとまりに混ぜられるかは未確認（検証で必ず確かめる。§13）。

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

**3 つとも異常のとき**

- Route 53 は全部を正常とみなして、全部を返す（仕様）。

**中身（ビルド）**

- 3 クラウドで同じにする。

## 4. クラウドごとの入り口

| クラウド | 配信 | 証明書 | 備考 |
|---|---|---|---|
| AWS | S3（非公開。Object Ownership = Bucket owner enforced）＋ CloudFront（OAC、HTTP → HTTPS 転送） | ACM（us-east-1。CloudFront と同じアカウント）。`feweb.tohonokai.com` と AWS の名前を含める。DNS の確認用 CNAME は、検証では `feweb` のゾーンに置く（§5.3） | 代替ドメイン名は 2 つの名前。同じ名前を登録できる CloudFront は 1 つだけ |
| Google | GCS（非公開。LB のサービスエージェントに `roles/storage.objectViewer`）＋ グローバル外部アプリケーション LB（バックエンドバケット、HTTP → HTTPS 転送、固定 IP） | Certificate Manager の Google 管理の証明書（DNS 認証）。`PER_PROJECT_RECORD` を使い、Let's Encrypt の TXT `_acme-challenge.feweb…` とぶつからないようにする | 今の API の LB はリージョン単位。フロントエンドはグローバル（2026-12-05 決定）。LB に直接付ける方式の証明書は、DNS が他を向いていると発行できないので使わない |
| Azure | Blob の静的サイト（`$web`。エンドポイントは匿名で読める）＋ Application Gateway（Standard_v2。新しく作る。VNet のサブネットが必要） | Let's Encrypt（lego、DNS-01、Route 53 に TXT を書く。最小限の IAM 権限）→ Key Vault → Application Gateway | 待ち受けに 2 つの名前（マルチサイト）。Blob への転送は Host を Blob の名前に置き換え、ヘルスプローブも Blob の名前で行う |

- 未確認（構築で確かめる）:
  - Google のバケットを非公開にして、グローバル LB だけから読ませる設定。
  - Application Gateway → Blob の Host の置き換えとプローブ。

## 5. DNS と親ゾーン

### 5.1 今の仕組み（cdktn が NS の委任を書いている）

親ゾーン `tohonokai.com` は別の AWS アカウントの Route 53 にある。cdktn は、各クラウドの公開ゾーンの NS レコードを、この親ゾーンに書いている。

| 項目 | 今の作り | 根拠（ファイル） |
|---|---|---|
| 書き込みの方法 | `state/<env>/parent-dns.json` があるとき、親アカウントの IAM ロールを AssumeRole して、親ゾーンに NS レコードを書く。ファイルがなければ何も作らず、NS は手動で登録する（synth で警告） | `app/config/parentdns.ts`、`app/resources/publicDnsDelegation.ts` |
| ファイルの中身 | ロールの ARN と親ゾーンの ID（Git 管理外。ARN にアカウント ID が含まれる）。合成のたびに読む | `app/config/parentdns.ts`（`parentDnsFile`、`parentDnsSettings`） |
| プロバイダー | alias `parent-dns` の AWS プロバイダーを作る。`assumeRole` でロールを引き受け、`allowedAccountIds` に親アカウントだけを許可する（ほかのアカウントには書けない） | `app/providers/providers.ts`（`awsParentDns`） |
| 作るレコード | 公開ゾーンごとに NS レコード 1 つ（TTL 60 秒）。`allowOverwrite: true` で、手動で登録していた同じ名前のレコードを上書きする。destroy で消える | `app/constructs/dns/delegation/awsnsdelegation.ts` |
| 順序 | 証明書の検証を待つ Azure の Let's Encrypt のジョブは、委任のレコードの後に動くように依存を付ける | `app/resources/publicDnsDelegation.ts`（`addTerraformDependency`） |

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

### 5.3 検証の形（`feweb` を独立したゾーンにする）

- `feweb.tohonokai.com` を独立したホストゾーンにする（ワークロードのアカウント）。親ゾーン `tohonokai.com` には、その NS の委任レコードだけを書く。
- 書く場所と、今のポリシーで書けるか:

| 書くもの | 書く場所 | 今のポリシーで書けるか |
|---|---|---|
| `feweb` の NS（委任） | 親ゾーン | 書ける。サブドメインの一覧に `feweb` を足すだけ |
| 公開の名前（ゾーンのルート）の重み付けレコード × 3（CloudFront のエイリアス、固定 IP の A レコード。ヘルスチェック付き） | `feweb` のゾーン | 親ゾーンには書かない。対象外 |
| ACM の確認用 CNAME（`_xxx.feweb.tohonokai.com`） | `feweb` のゾーン | 同上（名前は ACM が決める。未確認） |
| Google の DNS 認証の CNAME | `feweb` のゾーン | 同上（名前は Certificate Manager が決める。未確認） |
| Let's Encrypt の TXT（`_acme-challenge.feweb.tohonokai.com`） | `feweb` のゾーン | 同上。Azure のジョブ用に最小限の権限を作る（下の注記） |

- 親ゾーンに増えるのは `feweb` の NS 1 つだけ。親ゾーンの権限は、今の形（`NS` だけ・サブドメイン一覧）のまま一覧に 1 つ足す。
- Azure の更新ジョブの権限（TXT `_acme-challenge` だけ）は、ワークロードのアカウントの `feweb` のゾーンに付ける。
- 親ゾーンの権限をどこまで広げるかは、検証では決めなくてよい（§12）。

### 5.4 本番（ルートドメインの公開ゾーン）

- 本番の公開の名前はルートドメインなので、重み付けレコードと証明書の確認用レコードは、本番のルートドメインのゾーンに置く。
- そのゾーンと親ゾーンの権限の形（どのアカウントに、どの権限を置くか）は**未決**（§12）。

### 5.5 ヘルスチェック・CAA・IPv4

- ヘルスチェックを親ゾーンのアカウントとワークロードのアカウントのどちらに作るか: **本番は未確認**（レコードに付けられる条件に関わる）。検証は、レコードもヘルスチェックもワークロードのアカウントにあるので、この問題は出ない。
- CAA: 親ゾーンに CAA があるなら、Amazon・Google（`pki.goog`）・Let's Encrypt を許可する。CAA がなければ何もしない。
- 最初は IPv4 だけ。

## 6. 証明書

| クラウド | 方式 | 検証 | 更新 |
|---|---|---|---|
| AWS | ACM（us-east-1） | DNS（`feweb` のゾーンに確認用 CNAME） | ACM の自動更新 |
| Google | Certificate Manager（Google 管理） | DNS 認証（`PER_PROJECT_RECORD`） | Google の自動更新（未確認） |
| Azure | Let's Encrypt（lego、DNS-01） | `feweb` のゾーンに TXT | ジョブで更新（置き場所は未決。§8） |

- Let's Encrypt の上限:
  - 登録ドメイン（`tohonokai.com`）全体で 7 日に 50 枚（API の証明書と共有）。
  - 同じ名前の組み合わせは 7 日に 5 枚。dev を作り直すたびに 1 枚使う。
- Route 53 のヘルスチェックは証明書を検証しない。そのため、証明書の期限の監視を別に用意する（方法は未決。§12）。

## 7. 監視

- Route 53 のヘルスチェック:
  - 対象: 各クラウドの名前（`feweb.<cloud>test…`）。
  - 方式: HTTPS、パス `/`、30 秒間隔、3 回で異常。
  - 用途: 切り替え。異常の通知もする。
- API の死活監視（`apiHealthTargets`）とは**別の一覧**にする。
- 証明書の期限の監視: 未決。

## 8. cdktn の構成

- リポジトリは 1 つ。名前を `cdktn_multicloud_backend` → `cdktn_multicloud_webinfra` に変えた（2026-12-05 決定、同日に GitHub 上のリポジトリ名を変更済み）。手元のフォルダー名も `cdktn_multicloud_webinfra` に変える予定。作業用のコンテナを作り直すときに、ユーザーが合わせて変更する。
- スタックを分ける:

| スタック | 中身 | 備考 |
|---|---|---|
| `base` | 各クラウドの公開ゾーン、親ゾーンへの委任、通知先。ほかに共有するものは相談 | 構築は base が先 |
| `backend` | 今のもの | — |
| `frontend` | 新規 | フロントエンドだけ・バックエンドだけは、スタックの選び方で |

- state はスタックごと（例: `state/<env>/<stack>.tfstate`）。
- フロントエンドのオーケストレーター（例: `frontends/<cloud>/`）が constructs を使い回す。設定は `config/frontend/`。
- 今の作りから変えること:
  - 公開ゾーンは、今は API の LB の設定から作っている。base で、ゾーンの設定から作る形に変える。
  - スタックのクラス `MultiCloudBackendStack` を組み替える。
  - 通知先を移す。
- 未決:
  - Azure の Let's Encrypt の更新ジョブを、フロントエンドでどこに置くか。今は backend の Container Apps の環境と Key Vault の上で動く。
  - Azure の Application Gateway の VNet を、どのスタックが持つか。
  - スタックをまたぐ値の受け渡し（リポジトリに前例がない）。

## 9. 設定ファイル（複数サイト）— 相談中

- 方針: backend の設定（配列 ＋ `build`、`byEnv`）を踏襲し、静的サイトを複数作れるようにする。
- 叩き台: `config/frontend/sites.ts` にサイトの配列を置く。各サイトの項目:

| 項目 | 内容 |
|---|---|
| 名前 | サイトの識別子 |
| `build` | ビルドの設定 |
| 公開の名前 | 例: `feweb.tohonokai.com` |
| クラウドごとの設定 | 有効か、クラウドの名前、重み、入り口の設定 |
| ヘルスチェックのパス | 例: `/` |
| パイプライン | リポジトリ、環境ごとのブランチ |

- 相談したいこと:
  - 入り口をサイトごとに作るか、共有するか。
  - 目安（料金は §14）:
    - Application Gateway は 1 台で月 200 ドル前後。複数サイトで 1 台を共有する（マルチサイトの待ち受け）ほうが安い。
    - Google のグローバル LB も、1 つの転送ルールにホスト名のルールで共有できる。
    - CloudFront は基本料金がないので、サイトごとでよい。
  - サイトごとのバケット。
  - 証明書の単位。
  - パイプラインの単位。

## 10. パイプライン

- 各クラウドのパイプラインで、フロントエンドのリポジトリからビルドして配る。
- 配る先は各クラウドのバケット。AWS は CloudFront のキャッシュの削除も行う。
- AWS・Google は、今の設定の配列に足せる。
- Azure は、パイプラインを 1 本しか作らない作りなので、コードの変更が要る。

## 11. 決定事項（2026-12-05）

| 項目 | 決定 |
|---|---|
| 静的サイトのホスティング | やる |
| フロントエンド用の新しいリポジトリ | 作る |
| 各クラウドのパイプライン | 各クラウドでビルドして配る |
| 公開の名前 | 本番はルートドメイン、検証は `feweb.tohonokai.com` を独立したゾーンにしてそのルート。設定で切り替え（2026-12-05） |
| 重み付けと切り替え | 3 クラウド同時稼働。異常なクラウドは外す |
| 入り口 | AWS は CloudFront ＋ S3、Google はグローバル LB ＋ GCS、Azure は Application Gateway ＋ Blob |
| Azure の証明書 | Let's Encrypt（Route 53 への最小限の書き込み権限） |
| cdktn のリポジトリ | 1 つ。名前は `cdktn_multicloud_webinfra`（2026-12-05 に GitHub 上で改名済み。手元のフォルダー名は後で変更する）。スタックは base・backend・frontend |
| 設計書の置き場所 | cdktn（`app/docs/ai/feat05_frontend_design.md`） |

## 12. 未決・相談事項

- 複数サイトの設定（§9）。
- 各クラウドの名前の付け方（§2）。
- 親ゾーンの権限の形（§5.3・§5.4）。検証は `feweb` の NS 1 つだけ（サブドメイン一覧に追加）。本番の形は未決。
- ヘルスチェックを作るアカウント（§5.5。本番のみ）。
- Azure の VNet と証明書の更新ジョブの置き場所（§8）。
- スタックをまたぐ値の受け渡し（§8）。
- 証明書の期限の監視（§6・§7）。
- フロントエンドのリポジトリの名前。
- API のドメインと API-23 との関係。
- 費用の見積もり（§14）。

## 13. 構築で確かめること

- ゾーンのルートで、CloudFront のエイリアスと A レコードを 1 つの重み付けのまとまりに混ぜられるか。
- エイリアスのレコードにヘルスチェックを付けて外せるか。
- 重み付けレコード（エイリアスと A レコード）とヘルスチェックの切り替え（異常時の移り方と時間）。
- ACM の確認用 CNAME を、`feweb` のゾーンに置いて発行できるか。本番のルートドメインのゾーンを別アカウントに置く場合は、別途確かめる。
- Google の証明書を、DNS が他を向いている間に発行・更新できるか。
- Azure のジョブから Route 53 に TXT を書いて発行できるか。
- Application Gateway → Blob の Host の置き換えとプローブ。
- GCS を非公開にして、グローバル LB から読めるか。
- 切り替えにかかる時間。

## 14. 費用の目安（未確定）

| 項目 | 目安 |
|---|---|
| Application Gateway（Standard_v2） | 月 200 ドル前後 |
| Google のグローバル LB の転送ルール 1 つ | 月 18 ドル前後 |
| Route 53 のヘルスチェック（AWS 以外の宛先・HTTPS）1 件 | 月 2.75 ドル前後 |
| CloudFront・ストレージ・転送量 | 使った分 |

- 料金のページで確かめる（未確認）。
