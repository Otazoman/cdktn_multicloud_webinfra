# FEATURE-PLAN: multicloud_api_apps と cdktn_multicloud_webinfra の残課題

- 最終更新: 2026-12-27。**再開時は §2「次にやる順番」から。**
- このファイルには、今の状態・次にやること・残課題・今も有効な決定・注意点だけを書く。終わった課題の経緯は Git の履歴と各設計書にある（この書き換えの前の版: アプリの repo で `git show a4cdb1d:docs/ai/FEATURE-PLAN.md`）。2026-12-12 にアプリの repo から cdktn に移した。それまでの履歴はアプリの repo（`docs/ai/FEATURE-PLAN.md`）。
- 設計書（このフォルダ）: `feat05_frontend_design.md`（FE-01。配信と API-23 は §16）、`feat06_replication_monitoring_design.md`（API-20a）、`feat07_layout_cleanup_design.md`（ディレクトリとファイル名の整理）、`feat08_book_app_design.md`（書籍管理アプリ）、`feat09_api_lb_protection_design.md`（API の LB での保護とフロントエンドのヘッダー）、`feat10_three_stack_test.md`（④ の手順）、`feat11_waf_design.md`（WAF と回数制限）。削除済みの FEAT-01・03・04 の設計書は cdktn で `git show c423582^:app/docs/ai/<file>`。
- 手順: 構築・destroy・既知の問題は `../operations.ja.md`（英・日）。アプリ側はアプリの `docs/getting-started.md`・`docs/operations.md`。

## 1. 今の状態

**リポジトリ**

| 対象 | 状態 |
|---|---|
| アプリ（`multicloud_api_apps`） | `dev` は `a47bc23`（PR #19 まで。#16〜#19 は書籍管理アプリの API: 本、利用者とログイン、`ALLOWED_ORIGIN`、脆弱性の検査。仕様はアプリの `docs/books-app.md`。#14 は API-23a: ヘッダー `X-Origin-Verify` の確認と `/api` 付きのパス）。`staging`・`prod`・`main` は `cfe7426`（2026-10-12）のまま |
| フロントエンドのリポジトリ（`Otazoman/multipleclouds-frontend-app`） | `dev` は `d19f4ff`（PR #3 まで）。#3 は配信のときの `Cache-Control`（`assets/*` は 1 年、ほかは `no-cache`）。#1 は React・Vite・TypeScript の土台と脆弱性の検査、#2 は書籍管理の画面（ログイン、一覧、作成と編集、貸し出し）。画面の説明は `docs/screens.md`。手元の 3 ノードのバックエンドと Chromium で確認済み、クラウドでは未確認。`staging`・`prod` ブランチはまだ無い |
| cdktn（`cdktn_multicloud_webinfra`） | `main` は `2ec443c`（PR #35 まで）。#32 は ④ の手順、#33 は全部の LB の TLS 1.2 以上と Azure の API の WAF の DRS 2.2、#34 は API の LB の WAF と回数制限（`src/config/shared/waf.ts`。既定は無効）、#35 はフロントエンドの入口の WAF と回数制限（同じ設定ファイル。既定は無効）。#24・#25 は計画と設計（feat08・feat09）、#26 は `SESSION_SECRET`・`ALLOWED_ORIGIN`、#27〜#29 は API の LB でのヘッダーの確認（AWS の ALB、Google の URL マップ、Azure の WAF_v2。SKU は設定で切り替えられる）、#30 は WAF のルールを個別に無効にする設定、#31 はフロントエンドのセキュリティヘッダー。どれも構築では未確認。PR #23 は Google の配信に `roles/storage.legacyBucketReader` を足した（サイトのバケットだけ）。PR #22 はフロントエンドの CI/CD を各クラウドのサービスにし、GitHub Actions の配信を削除した（`clouds.<cloud>.features.frontendCicd`、既定は無効）。PR #21 は計画の更新。PR #20 は初めての Azure の構築で見つかった 2 つの不具合の修正（証明書ジョブの Container Apps 環境に `logs_destination = "log-analytics"` がなかった。更新の 2 つのアラートは `skipQueryValidation` で作る。`_CL` のテーブルは最初のログが届くまで無いため）。#19 は前回の計画の更新。PR #18 は `CDKTN_STACKS`（synth するスタックを選び、frontend だけの deploy・destroy を backend の設定から切り離す）と frontend の Log Analytics の判定の修正、#17 は FE-01 PR6b（配信の ID と GitHub のプロバイダー。既定は無効。#22 で置き換えた）、#16 は PR6a（frontend の `/api/*` の経路）、#15 は API-23b（`ORIGIN_VERIFY_TOKEN` を API に渡す）、#13・#14 は feat05 §16 の設計と決定、#11・#12 は資料の 3 スタック化と FEAT-07 PR-c2、#10 は FEAT-07 PR-c1。PR #1〜#9: スタックを base・backend・frontend に分割、3 クラウドの静的サイト、公開の名前（FE-01 PR1〜5）、レプリケーションの監視（API-20a）、`api-errors` を段階 3 から（API-20b、`b34b289`）、設定の整理と `src/` への移動（FEAT-07 PR-a・PR-b） |
| dev の環境 | destroy 済み。`state/dev/` の `base`・`backend`・`frontend` の state は空。backend は分割後の構成でまだ一度も構築していない。frontend は 3 クラウドを一緒に（DNS と証明書付きで）構築して destroy した（2026-12-20）。frontend の CI/CD は 1 クラウドずつ単体テストし、そのたびに destroy した（AWS・Google は 2026-12-24、Azure は 2026-12-25） |
| バージョン | cdktn 0.25.1、プロバイダー aws 26.0.1・azurerm 19.1.0・google 22.1.0。構成は cdktn の `app/src/config/commonsettings.ts` |

**できていること（分割前の構成で、dev で確認済み）**

- 3 クラウドのクラスタ: 書き込みはプライマリ 1 か所、読み取りは自クラウド、準同期（他ノード 1 つ以上の確定を待つ）、変更履歴と冪等キー。プライベート DNS あり・なし、VPN `haBgp`・`singleTunnel`、HTTP・HTTPS で動作。
- 切り替え（計画的・強制）、旧プライマリの初期化と復帰。DB のフェイルオーバーの後もレプリケーションが続く。API 各 2 台で同時書き込みと冪等キーが正しく動く。
- 変更履歴の削除ジョブ、アラート、証明書の自動発行と更新、NS の委任。
- 実測（東京の 3 リージョン）: クラウド間の往復 5〜6ms。書き込みはプライマリと同じクラウドから 19ms、他から 31〜38ms。

**実装済み・構築で未確認**: `/api/*` の経路、API-23（ヘッダーの確認）、レプリケーションの監視、`api-errors` の段階 3 化。確認の項目は §4。FEAT-09 §5（AWS の ALB が `X-Origin-Verify` のないリクエストに 403 を返す。死活監視は入口経由の `api-health` アラームに替える）も実装済み・構築で未確認。FEAT-09 §6（Google の地域 LB の URL マップが `X-Origin-Verify` のないリクエストに 403 を返す。例外のパスは `/`、`/healthz`、`/readyz`、`/api`、`/api/`、`/api/healthz`、`/api/readyz`）も実装済み・構築で未確認。FEAT-09 §7（Azure の API の Application Gateway（dev は WAF_v2）が、`X-Origin-Verify` のないリクエストに 403 を返す。2 つのカスタムルール。WAF のログは `AGWFirewallLogs`。stg・prod の SKU は未決定）も実装済み・構築で未確認。FEAT-09 §10（フロントエンドの入口のセキュリティヘッダー。3 クラウドの静的ファイルと `/api/*`、`/api/*` の `Cache-Control: no-store`。値は `src/config/frontend/securityheaders.ts`）も実装済み・構築で未確認（確認の項目は feat09 §10 の「構築でしか分からないこと」）。

**フロントエンドは確認済み**（2026-12-20、`/api/*` なし）: 3 クラウドの HTTPS、公開の名前 `feweb.tohonokai.com`、ACM・Google・Let's Encrypt の証明書（いずれも SAN に入る）、親ゾーンへの NS の委任、エイリアスと A の混在の重み付け（3 つすべてが返る）、Azure（停止）と AWS（ヘルスチェックを反転）で外れて戻ること、Basic SKU の固定 IP とプローブ。GCS を非公開のまま LB から読めることは 2026-12-13 に確認済み。

**フロントエンドの CI/CD は確認済み**（2026-12-24/25、dev、1 クラウドずつ。フロントエンドと CI/CD だけ）: 手動のビルドでサイトが配られること、`dev` への push で自動でビルドされて新しいコミットが出ること（push から AWS 約 90 秒、Google 約 75 秒、Azure 約 45 秒）、リポジトリから消したファイルがサイトからも消えること。Azure は秘密なし（ワークロード ID 連携）。未確認: 証明書、公開の名前・DNS、`/api/*`、3 クラウドの CI/CD を同時に動かすこと、ビルドの失敗の通知（未実装。提案のみ）。詳細は feat05 §16.7。

## 2. 次にやる順番

上から順に進める。① は 2026-12-20、②・③ は 2026-12-25、⑤（フロントエンドと API のセキュリティ。④ より先に行った）は 2026-12-27 に終わったので消した。次は ④。番号は他の場所から参照しているので詰めていない。コードを直したら、ブランチで作業し、`main` への PR にする（マージは利用者）。終わった行は消す。

| 順 | やること | 内容・前提 | 課金 |
|---|---|---|---|
| ④ | フロントエンドとバックエンドを組み合わせたテスト | 3 スタックを 3 クラウドで構築し、書籍管理アプリを画面から DB まで通して確かめる。**手順は `feat10_three_stack_test.md`**（設定の変更、シークレット、構築、最初の利用者、確認の一覧、片付け）。§4 の項目も一緒に確かめる。WAF は、初めは既定（無効）で構築し、確認のあとで有効にして試す（feat10 §3.5） | あり |

## 3. 残課題（テーマ別）

優先度: P2 = 本番の前に必要、P3 = 改善。

### 3.1 構成の整理・資料（cdktn）

| ID | 優先度 | 内容 | 状態と次の一手 |
|---|---|---|---|
| DOC | P3 | 資料の重複の整理・長い文書の分割・日本語版の同期 | 3 スタック構成への書き直しは PR #11 で済み。残りは必要なら |
| INFRA | P3 | deploy のたびに出る差分の整理、Google のアラートの部品の型から使えない比較を外す。backend の合成マトリクスで 32 ケース中 8 ケースが合成エラー（PR-a の前から。原因は未調査） | 未着手 |

### 3.2 監視

| ID | 優先度 | 内容 | 状態と次の一手 |
|---|---|---|---|
| API-20a | P2 | レプリケーションの遅延・停止、スロットの WAL のたまり | 実装済み（2026-12-06。アプリ PR #10・#11、cdktn PR #3）。構築で確認（§4。feat06 §7） |
| API-20b | P2 | Azure の `api-errors` の誤報 | 実装済み（`api-errors` を段階 3 から。cdktn `b34b289`）。destroy の確認は §4 |
| API-20c | P2 | 台数が上限に達した | AWS は Container Insights が必要。見送り中 |
| API-20e | P2 | Google のアラートに severity がない | 軽微 |
| CERT | — | Azure の Let's Encrypt の自動更新（期限の 30 日前） | 環境を 60 日以上残したときだけ関係する。未確認 |

### 3.3 フロントエンド・セキュリティ

| ID | 優先度 | 内容 | 状態と次の一手 |
|---|---|---|---|
| FE-01 残り | P3 | 公開の名前の既存ゾーン（`createZone: false`）、Azure の synth テスト、stg・prod での `feweb` の扱い（`clouds` が環境ごとでないため `build: true` になる。feat07 §9.3） | PR6 の後か本番の構成を決めるとき |
| FE-CICD | P3 | フロントエンドの CI/CD の残り: ビルドの失敗の通知（未実装。提案のみ）、フロントエンドのリポジトリの `staging`・`prod` ブランチ | 未着手。ENV と一緒に（feat05 §16.7） |
| API-26 | P2 | 本番の DB の管理者パスワード | dev は公開されているサンプルの値（了承済み）。stg・prod では必ず変える。state は作業端末だけに置く |
| API-27 | P3 | API から DB への TLS の証明書の検証 | 今は `require`。`verify-full` と CA の配布 |
| API-28 | P3 | 作業用 VM のセキュリティグループ | AWS の VM が 3 クラウドと Cloud SQL の範囲から全ポートを受け付ける。必要なポートだけに |

### 3.4 性能・運用・環境

| ID | 優先度 | 内容 | 状態と次の一手 |
|---|---|---|---|
| API-05 | P2 | 同時の書き込みの実測 | 構築で確認（§4） |
| API-06 | P2 | 接続数の見直し | 最大の台数で Google か Azure がプライマリのとき、`max_connections = 100` への余裕は 10〜15 本（§5）。台数の上限を上げるときと本番の前に見直す |
| API-09 | P2 | 運用手順のリハーサルの残り（パスワードの変更、`--force` をクラウドで） | 構築で確認（§4） |
| ENV | P2 | stg・prod の環境 | WAF を有効にするかの決定（`src/config/shared/waf.ts`。費用は feat11 §6）、各アカウントの CI/CD の接続、`.env.stg`・`.env.prod`、`dev` → `staging` → `prod` → `main` への昇格（アプリは 2026-10-12 から未昇格） |

### 3.5 機能拡張

| ID | 優先度 | 内容 | 状態と次の一手 |
|---|---|---|---|
| API-10 | P3 | MySQL 対応 | 3 クラウドのマネージド MySQL で双方向の複製・確認待ち・切り替えができるかの PoC から |
| API-11 | P3 | 強制切り替えで受信が少なかったノードを、変更履歴から修復 | 今はアプリの `journal-diff.sh` で一覧にするだけ |
| API-12 | P3 | 名前付きクエリの SQL の検証（起動時か `npm run generate` 時） | 今は実行するまで分からない |

### 3.6 完了

API-01〜04、API-06（プールの分離）、API-07、API-08、API-13〜19、API-21、API-22、API-24、API-29、PR #9（アプリの `cluster-setup.sh --status`・`--force`、アプリの `buildspec.yml`）、FE-01 PR1〜5、FE-01 PR6（フロントエンドの CI/CD。cdktn PR #22・#23、設計は feat05 §16.7）、FEAT07 PR-a・PR-b・PR-c1・PR-c2（cdktn PR #10・#12）、資料の 3 スタック化（PR #11）、API-20a・API-20b の実装、API-23（アプリ PR #14 の API-23a、cdktn PR #15 の API-23b、frontend の経路は PR6a。設計は feat05 §16。dev の `.env.dev` には `ORIGIN_VERIFY_TOKEN` を入れてある）、⑤ と API-25（TLS 1.2 以上、Azure の API の WAF の DRS 2.2、WAF と回数制限、`Cache-Control`。cdktn PR #33〜#35、フロントエンド PR #3。設計は feat11。構築での確認は §4）。内容は Git の履歴と各設計書。

## 4. 次の構築で確認すること

構築が要る（課金あり）。3 スタック（`cdktn deploy base backend frontend`）で行う初めての構築。

| 確認 | 見ること | 関連 |
|---|---|---|
| 3 スタックの deploy と destroy | base → backend → frontend の順で通り、`npm run before-destroy` の後の `cdktn destroy frontend backend base` で全部消える。「Provider configuration not present」が出ず、`api-errors` が削除の対象に入る | FE-01 PR1、API-20b |
| 3 クラウドの HTTPS のクラスタ | 証明書の発行、`/readyz` が 200、死活監視が 443 で緑 | — |
| WAF・回数制限、TLS、キャッシュ | 手順は feat10 §3.2 と §3.5、項目は feat11 §7。`index.html` の応答が `Cache-Control: no-cache`、`assets/*` が 1 年 | API-25 |
| Azure の可用性テスト | `AppAvailabilityResults` に 3 地点の `Success = True` | API-20d |
| アプリの `cluster-setup.sh --force` をクラウドで | プライマリの DB を止めて、生きているクラウドの VM から実行 | API-09 |
| アプリの `buildspec.yml` | ECS のデプロイを 20 分まで待ち、ロールバックで失敗になる | PR #9 |
| パスワードの変更 | `app_api`・`app_repl` を変え、API を作り直してつながる | API-09 |
| 同時の書き込み | 毎秒 700〜800 件という上限の想定 | API-05、API-06 |
| PSA の接続 | `deletion_policy = "REMOVE_PEERING"` で、手で消さずに destroy が通る | — |
| レプリケーションの監視 | チェックジョブが 3 クラウドで 5 分ごとに動き、止めると `replication-check-failed` が鳴る。標準メトリクスのアラーム。未確認の項目は feat06 §7（`OldestReplicationSlotLag`、`pg_monitor`、閾値、費用、Azure の自動拡張） | API-20a |
| API-23 と `/api/*` の経路 | 3 クラウドで `https://feweb…/api/graphql` が入口経由で動き、`api.<cloud>…/graphql` への直接のアクセスがヘッダーなしで 403 になる。API を止めたクラウドが重み付けから外れる（ヘルスチェック `/api/readyz`）。Azure の Basic SKU がパスのルールとヘッダーの書き換えを受け付けるか。AWS はパイプラインを 1 回実行してから（タスク定義に値が入る） | API-23、FE-01 PR6a |
| フロントエンドの CI/CD（3 クラウド同時） | 3 クラウドの CI/CD を同時に動かし、`dev` への push で 3 クラウドとも新しいコミットが出ること。証明書と公開の名前（`feweb.tohonokai.com`）で配信されること。単体は dev で確認済み（§1）。`clouds.<cloud>.features.frontendCicd` を true にする | FE-01、feat05 §16.7 |
| フロントエンド | 未確認（確認済みの項目は §1）: Google を止めたときに DNS の応答から外れるか。実際の更新の失敗でアラートメールが届くか。Azure の自動更新（期限の前）。同じサブネットに複数の Application Gateway。Basic SKU の課金。一覧は feat05 §13・§15.5 | FE-01 |

## 5. 決定事項（今も有効なもの）

| 項目 | 決定 |
|---|---|
| 書き込みの方式 | プライマリに集約。障害時は数分以内の切り替えを許容。各 API がプライマリの DB に VPN 経由で直接接続（内部 LB なし）。マネージド DB は同期レプリケーションを設定できないので、アプリ側の準同期で代替 |
| 分担 | クラウド間の複製は PostgreSQL の論理レプリケーション（VPN、5432、TLS）。アプリは書き込みの集約、確認待ち、変更履歴、冪等キー、切り替え。HTTPS はクライアントからロードバランサーまで。クラウドの中の DB の冗長化は各クラウドの機能 |
| API の構成 | cdktn の `apiContainerConfig.topology`: `cluster` か `independent`。単体から後でクラスタにすると、データが残るのは 1 つのクラウドだけ |
| キュー | トランザクションのデータには使わない。後続の処理（通知など）だけ |
| シークレット（A'） | `app_api`・`app_repl` のパスワードは全ノードで同じ値。アプリの `scripts/secrets-set.sh <cloud>` で入れる。cdktn は入れ物とダミーの値だけ。Azure Key Vault（バックエンド）は公開しない。管理者のパスワードは cdktn の `.env` と state |
| 接続数 | `DB_POOL_MAX` 4、`DB_PEER_POOL_MAX` 3。プライマリへの接続は最大約 76 本。マネージドの接続プーリングは使わない。上限を超えた書き込みは 5 秒で `PRIMARY_UNAVAILABLE`。`max_connections` は Aurora 401、Cloud SQL 100、Azure B1ms 100 |
| 変更履歴の削除 | マネージドのジョブ（アプリの `src/prune.ts`、既定 30 日）。cdktn が段階 3 で作る |
| ブランチと環境 | `dev` → dev、`staging` → stg、`prod` → prod。`main` は prod に出したコードの記録。昇格はすべて PR。hotfix は `prod` から作って `staging`・`dev` に戻す。各環境では、ブランチを進める前に DB を更新する |
| リポジトリ | 両リポジトリとも公開。作成者のメールは GitHub の noreply。アカウント ID などはコミットしない |
| cdktn の構成 | スタックは base（公開ゾーン）・backend・frontend。frontend は backend に依存しない（ゾーンを名前で探す）。コードは `app/src/`（`stacks/<stack>/`、`config/` は値だけ、`loaders/`）。ファイル名の決まりは feat07 §11.2 |
| フロントエンド | 静的サイト。AWS は CloudFront＋S3、Google はグローバル LB＋GCS、Azure は Application Gateway（検証は Basic）＋Blob。公開の名前は Route 53 の重み付けとヘルスチェック。詳細は feat05 §11。CI/CD は各クラウドのサービス（AWS CodeBuild・Google Cloud Build・Azure DevOps）で、GitHub Actions は使わない（2026-12-24 決定。feat05 §16.7） |
| Blob の匿名読み取り（Azure のフロントエンド） | 閉じない（2026-12-27）。中身は公開のサイトと同じ。閉じると、Microsoft のエージェントからの配信のたびにファイアウォールの変更が要る |
| Azure の入り口（バックエンド） | Front Door は保留し、Application Gateway のまま Let's Encrypt を自動更新（2026-11-01）。WAF と回数制限は API-25 で実装した（送信元 IP の扱いは feat11 §3） |

## 6. 構築の前に

- 手順は `../operations.ja.md`「環境を構築する」（段階 1〜3 の 3 回の deploy、シークレット、DB のセットアップ、パイプラインの手動実行）。
- Cloud SQL の名前を新しい日時に変える（`app/src/config/backend/google/cloudsql/cloudsql.ts`。今は `…-2026-1101-1600`）。
- フロントエンドを作るなら: 親アカウントのポリシーに `feweb` を足す（済み。`../configuration/frontend.ja.md`「運用者の作業」）。Azure のリソースグループと Basic SKU の機能の登録も済み。
- 削除ジョブの確認・アラートを鳴らす・死活監視の確認のコマンドは、この書き換えの前の版の §5 にある（アプリの repo で `git show a4cdb1d:docs/ai/FEATURE-PLAN.md`）。

## 7. 運用で分かった注意点

**構築・destroy**

- ALB の DNS 名と Cloud SQL の IP は構築のたびに変わる。確認には `cdktn output` の `api-health-urls` を使う。Azure の DB はふだん `10.2.32.4`、HA のフェイルオーバーで `.5`（プライベート DNS なしでは記録し直す）。
- 段階 3 の deploy は API のビルドの後に行う（先に行うと仮のイメージが `/readyz` に落ちる）。
- 最初の deploy で CodeBuild の `OAuthProviderException` が出ることがある（再実行で通る）。
- Google の destroy は、PSA の接続と Cloud Run のサブネット（1〜2 時間）で止まることがある。`../operations.ja.md` の「既知の問題」。手で消したリソースが state に残ったら `terraform state rm`。
- 段階 3 でしか作らないリソースのプロバイダー（AWS の us-east-1）は、段階 1 でも定義しておく（destroy は段階 1 で合成するため）。

**シークレット・作業用 VM**

- AWS の VM では `aws login` に `--remote`。Google の VM では自分のアカウントで `gcloud auth login`。Cloud Shell では先に `gcloud config set project`。
- アプリの `cluster-setup.sh` は export 済みの `NODE_<N>_ADMIN_PASSWORD` をそのまま使う。作業の後は unset し、CLI からサインアウトする。
- SNS の購読は確認のメールを承認するまで届かない。死活監視（us-east-1）は別のトピックで、確認のメールも別。

**DB・レプリケーション**

- 管理者ユーザー: Aurora `root`、Cloud SQL `root`、Azure `azuredbadmin`。どれもスーパーユーザーではない。
- Cloud SQL と Azure の管理者はレプリケーションのスロットを削除できない。`app_repl` で削除する。
- アプリの `journal-diff.sh` は書き込みを止めてから実行する。`SINCE` は日付とタイムゾーンつき。
- 戻したノードの状態は `cluster-setup.sh` では配り直されない。最後にアプリの `switchover.sh <現在のプライマリ>`。
- Azure の HA でスロットを引き継ぐには `sync_replication_slots`・`hot_standby_feedback` とサブスクリプションの `failover = true`（常に有効）。

**監視**

- Azure の `Application Insights Smart Detection` のアクション グループは destroy で消えない。そのままにする（2026-11-23 決定）。
- `az containerapp job start --image --env-vars` は、その実行のコンテナの定義をまるごと置き換える。
- Azure の Let's Encrypt は、同じ名前の証明書が 7 日に 5 枚まで。

**フロントエンド**

- 最初の Azure の構築の後は、2 つの更新アラートのクエリを Log Analytics で直接実行して確かめる。deploy はクエリの誤りを報告しない（`skipQueryValidation`。`_CL` のテーブルは最初のログが届くまで無い）。
- Route 53 の振り分けを CloudFront を止めずに試すには `aws route53 update-health-check --health-check-id <ヘルスチェックの ID> --inverted`。元に戻すのは `--no-inverted`。その間に deploy しない。
- Google Cloud のコンソールの Cloud Build のトリガーと履歴は、リージョンに `asia-northeast1` を選ばないと表示されない。
- CodeBuild を手で開始するときは、ソースのバージョンに `dev` を指定する。
- 最初のビルドでサイトが配信されるまで、Application Gateway は 502 を返す。
