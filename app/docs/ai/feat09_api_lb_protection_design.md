# FEAT-09: API の入口での保護（ヘッダーの確認を LB に足す）と、フロントエンドの最低限の防御の設計

状態: 方針決定（2026-12-25、利用者）。未実装

## 1. 目的と決定事項

- 利用者の決定（2026-12-25）: API はフロントエンドの入口（CloudFront・グローバル LB・Application Gateway）からの要求だけ受け付ける。秘密のヘッダーの確認を LB の段階で行う。
- feat05 §16.1 の D1（ヘッダーの確認はアプリだけ）を変更する。アプリの確認は残す。
- フロントエンドにも最低限のセキュリティ（セキュリティヘッダー）を入れる。
- 注意: このヘッダーは「入口からの要求」を区別するだけで、誰でも公開サイトの `/api/*` を呼べる。書き込みの保護は個別ユーザーのログイン（feat08）で行う。

## 2. 二層の構成

| 層 | 場所 | 確認すること | 状態 |
|---|---|---|---|
| 1 | LB（AWS ALB・Google の URL マップ・Azure WAF_v2） | ヘッダーがなければ 403。確認しないパスは §4 の一覧だけ | 新設 |
| 2 | アプリ（API） | 同じヘッダーの値を比べる（`timingSafeEqual`）。GET の 7 パス以外は必ず確認 | 既存（API-23a） |

- 層 2 は残す。層 1 は LB の設定ミスや、LB を通らない経路（Cloud Run の直接の URL など）の保険。
- 層 1 の例外のパスが層 2 より広くても、層 2 が 403 を返すので安全。狭いと監視が失敗する。そのため Google と Azure の例外は層 2 と一致させる。AWS は例外を置かず、監視を入口経由にする（§5）。

## 3. ヘッダーの値と設定

| 項目 | 値 | 根拠 |
|---|---|---|
| ヘッダー名 | `X-Origin-Verify` | 確認済み: `src/config/shared/apicontainer.ts`（originVerify.header） |
| 環境変数 | `ORIGIN_VERIFY_TOKEN`（`.env.<env>`） | 確認済み: 同ファイル。アプリ `src/server.ts` も同じ名前 |
| 値の作り方 | 英小文字と数字だけ、32 文字以上 | 確認済み（AWS）: ALB のヘッダーの値は大文字小文字を区別せず、`*` と `?` が使える。英数字だけにすると、ALB の判定で値の幅が狭くならず、ワイルドカードにもならない |
| 比較 | アプリは完全一致（大文字小文字を区別する）。ALB は大文字小文字を区別しない | 確認済み（AWS 公式） |
| 秘密の置き場 | AWS: Secrets Manager、Google: Secret Manager、Azure: Container App のシークレット | 確認済み: `apicontainer.ts`（secretKey・azure の注釈） |

- ALB の判定が甘くても、層 2 が完全一致で止めるので、迂回にはならない。
- 値は Terraform の state にも入る（D4 で決定済み）。Azure の WAF のポリシーにも入る（§7）。

## 4. ヘッダーなしで通すパス（例外）

アプリ `src/server.ts` を読んだ結果（確認済み）:

- GET のときだけ、次の 7 パスをヘッダーなしで答える。クエリ文字列は無視する。
  `/`、`/healthz`、`/readyz`、`/api`、`/api/`、`/api/healthz`、`/api/readyz`
- `/api/` は `/` と同じに扱われるので、一覧に入れる必要がある。`/healthz/`（末尾のスラッシュ）や `/HEALTHZ` は答えない（ヘッダーが必要）。
- GET 以外（例: POST `/`）は、例外のパスでも層 2 が 403 を返す。

監視と probe が例外を必要とする先（確認済み: コードの場所）:

| 呼び出し元 | 呼ぶ先と経路 | パス | 例外が必要か |
|---|---|---|---|
| AWS Route 53 ヘルスチェック（クラウドごとの ALB） | `api.<domain>`（HTTPS）→ ALB の 443 | `/readyz` | ALB では例外を置けない（§5）。値があるときはこの監視を作らず、入口経由の `/api/readyz` の監視に替える（今の場所: `src/stacks/backend/clouds/aws/monitoring.ts`） |
| AWS ALB のターゲットグループのヘルスチェック | ALB → タスクへ直接 | `/`（段階 3 前）、`/readyz`（段階 3 後） | 不要（リスナーのルールを通らない。AWS の仕組みとして要確認。FEATURE-PLAN §16.6 に既出） |
| Google のアップタイムチェック | 地域 LB のアドレス | `/readyz` | 必要（`src/constructs/observability/googleuptime.ts`） |
| Google 地域 LB のバックエンド | 通常は ヘルスチェックなし（サーバーレス NEG） | — | 不要 |
| Azure の可用性テスト（Application Insights） | `api.<domain>` の Application Gateway | `/readyz` | 必要（`src/stacks/backend/clouds/azure/monitoring.ts`）。WAF の検査対象になる（要確認） |
| フロントエンドの Azure ゲートウェイのバックエンドの probe | 公開の名前 `api.azuretest…` 経由 | `/healthz` | 必要（`src/stacks/frontend/azure/staticsites.ts:745`）。API のゲートウェイの WAF を通る |
| フロントエンドの Route 53（公開の名前） | 入口（`/api/readyz`） | `/api/readyz` | 不要（入口がヘッダーを付ける。`src/config/frontend/sites.ts`） |

## 5. AWS（ALB）

**実装済み（2026-12-25、構築で未確認）**: 実装したファイル:
- `src/constructs/loadbalancer/awsalb.ts`: `requiredHeader`。主のリスナーの既定の動作は 403（`application/json`、`{"status":"forbidden"}`）、優先度 1 のルールの条件はヘッダー。主のリスナーの `listenerRules` にもヘッダーの条件を足す。
- `src/config/shared/aws/albs.ts`: `verifyOrigin`（両方のエントリで `true`。`plain-http-alb` は平文のため本番では使わない）。
- `src/stacks/backend/clouds/aws/container.ts`: `requiredHeader` を渡す（トークンがあるときだけ）。`src/stacks/backend/clouds/healthurls.ts`: 出力 `api-health-urls` の説明に 403 の注記。
- `src/stacks/backend/clouds/apicontainer.ts`: トークンの形式（英数字 32〜128 文字、どの環境でもエラー）。
- 死活監視: `src/stacks/backend/clouds/aws/monitoring.ts`（ヘッダーを要求する ALB は作らない。AWS のフロントエンドがなければ警告）、`src/stacks/frontend/monitoring.ts`（`createFrontendApiHealthAlarms`、`warnAwsApiWithoutPublicName`）、`src/stacks/frontend/publicname.ts`（ヘルスチェックを返す）、`src/stacks/frontend/frontendstack.ts`、`src/config/frontend/notification.ts`（`aws.apiHealth`）。
- テスト: `__tests__/backend/originverify.test.ts`、`__tests__/frontend/frontendapihealth.test.ts`、`__tests__/backend/apicontainer.test.ts`（トークンの検査）。

現状（確認済み。実装前の記述）:
- 本番のリスナーの既定の動作は `forward`（`src/config/shared/aws/albs.ts`）。`listenerRules` は空。
- `src/constructs/loadbalancer/awsalb.ts:221` が、`forward` のリスナーごとに優先度 1 の「`/*` に一致する」ルールを作る（ECS の Blue/Green 用。`lifecycle.ignore_changes = action` は 230 行）。
- API の ECS は `BLUE_GREEN`（`src/config/backend/aws/ecs.ts:70`）。`productionListenerRule` にこのルールの ARN を渡す（`src/stacks/backend/clouds/aws/container.ts:218`）。

問題（不一致）:
- 優先度 1 の `/*` が全部に一致するので、あとから足すヘッダーのルール（優先度 2 以上）は届かない。ヘッダーのルールは、この ECS のルールそのものにする必要がある。
- ECS の Blue/Green は本番ルールの「動作」（転送先のターゲットグループ）を書き換える（AWS 公式、確認済み）。ヘッダーの条件は書き換えられない。
- そのため、健康確認のパス用のルールを別に作ると、切り替え後に古い（空の）ターゲットグループを指す。ALB のルールは条件の「否定」も、種類の違う条件の「または」も書けないので、1 つのルールにまとめることもできない。

比べた案（2026-12-25 に案 A に決定）:

| 案 | 内容 | 利点 | 欠点 |
|---|---|---|---|
| A（採用） | 既定の動作を `fixed-response` 403 にし、ECS の本番ルール（優先度 1）の条件を「ヘッダーが一致」にする。ヘッダーなしで通すパスは作らない。ALB を直接見る `/readyz` の監視は、入口経由の `/api/readyz` の監視（frontend のヘルスチェックにアラームを足す）に替える | Blue/Green を残せる。ルールが 1 つで単純。例外のパスがない | frontend を作らない構成では、AWS の API の外からの監視がなくなる（ALB の 5xx・遅延・異常ターゲットのアラームは残る）。運用者が直接 `/readyz` を見るときもヘッダーが要る |
| B | デプロイの方式を `ROLLING` に変え、本番ルール（ヘッダー）と健康確認のルールを同じターゲットグループに向ける | 直接の監視を残せる | Blue/Green の切り替えとロールバックがなくなる。`buildspec.yml` と FEATURE-PLAN §4 の確認も変わる |

- 採らない案: 健康確認のルールで Blue と Green の両方へ重み 1:1 で転送する。片方のターゲットグループが空でも、ALB は正常な側へ自動で切り替えない（確認済み: AWS 公式のターゲットグループの説明）ので、監視の約半分が失敗する。
- どちらの案でも `awsalb.ts:221` の「forward のときだけルールを作る」条件を変える必要がある（既定の動作が 403 になるため）。
- テストリスナー（8080）は SG で閉じている（`src/config/backend/aws/vpc/securitygroups.ts` の `alb-sg` は 80・443 だけ開く。確認済み）。ECS のテスト用ルールはそのまま。SG を変えたら、テストリスナーにも同じ確認が必要。
- HTTP の 80 はリダイレクトだけ（`redirect-listener`）なので、ヘッダーは不要。
- `plain-http-alb`（`build: false`）は 80 だけで API を出す。ヘッダーの値が平文で流れるため、この形は本番に使わない（要決定）。
- ルール数の上限: リスナーごとに 100（要確認）。足すのは 3 つ程度なので問題ない。
- パスの条件は大文字小文字を区別し、クエリ文字列を除いて比べる（確認済み: AWS 公式）。

SG を CloudFront のマネージドプレフィックスリストに絞る案は使わない（確認済み: AWS 公式の数え方）:
- このプレフィックスリストは 1 つのルールで 55 の枠を使う。SG のルールの既定の上限は 60 なので、残りは 5 しかない。
- Route 53 のヘルスチェックは ALB を直接呼ぶ（CloudFront を通らない）。SG で絞ると、`/readyz` の監視が失敗する（推論。実構築で確認）。
- 利点より欠点が大きいので、層 1 は LB のルールだけにする。

CI/CD への影響:
- Blue/Green の切り替えは本番ルールの動作だけを変えるので、ヘッダーの条件は残る。
- 案 A ではルールが 1 つなので、切り替えで古い先を指すルールは残らない。

## 6. Google（地域の外部 Application Load Balancer）

**実装済み（2026-12-25、構築で未確認）**: 実装したファイル:
- `src/constructs/loadbalancer/googlelb.ts`: `requiredHeader`（`name`、`value`、`exemptPaths`）。地域の LB だけ。URL マップに `hostRule`（`hosts: ["*"]`、`pathMatcher: "origin-verify"`）と、`pathMatcher` `origin-verify`（上の 3 つの優先度の `routeRules`）を足す。`defaultService` と名前、構築の ID は変えない。GLOBAL は例外を投げる。`hostRules`・`pathMatchers` との併用も例外を投げる。
- `src/config/shared/google/cloudloadbalancing.ts`: `verifyOrigin: true`（両方の項目。HTTP の項目は平文のため本番では使わない）。
- `src/config/shared/apicontainer.ts`: `originVerify.exemptPaths`（7 パス）。
- `src/stacks/backend/clouds/google/container.ts`: トークンがあり `verifyOrigin` のとき `requiredHeader` を渡す。`verifyOrigin` は構築に渡さない。
- テスト: `__tests__/backend/googleoriginverify.test.ts`。uptime check（`/readyz`）は例外のパスなので作られたまま。
- 文書: `docs/configuration/google.md`（`verifyOrigin`）、`docs/operations.md`（オリジン検証の節）、この設計（§6）。

provider の型定義（`@cdktn/provider-google` 22.1.0、`compute-region-url-map`、read-only で確認）: この構成はすべて書ける。`hostRule`・`pathMatcher`・`pathMatcher.defaultService`・`routeRules[].priority`・`service`・`matchRules[].prefixMatch` と `fullPathMatch`・`headerMatches[].headerName` と `exactMatch`・`routeAction.weightedBackendServices[].backendService` と `weight`・`routeAction.faultInjectionPolicy.abort` の `httpStatus` と `percentage`。`routeRules[].service` と `routeAction` は同じ規則で 1 つだけ使う（この実装は、優先度 3 だけ `routeAction` を使う）。

**訂正**: 前の設計の「地域 URL マップは `hostRules` も使えるが、この設計では不要」は誤り。`pathMatcher` は `hostRule` からしか使われないため、`hosts: ["*"]` の `hostRule` が 1 つ要る。

現状（確認済み。実装前の記述）:
- API の LB は地域の LB（`src/config/shared/google/cloudloadbalancing.ts` の `run-regional-https-lb`）。URL マップは `defaultService` だけ（`src/constructs/loadbalancer/googlelb.ts:397`）。`pathMatchers` は全域 LB にしか作らない（`googlelb.ts:208-216`）。
- Cloud Run は `useLb: true` で、入口は内部 LB のみ（`src/config/backend/google/cloudrun.ts:25`、`googlecloudrun.ts:64-66`）。直接の URL からは入れない（確認済み）。

設計（URL マップの `pathMatcher` の `routeRules`。優先度の小さい順に評価）:

| 優先度 | 条件（matchRules） | 動作 |
|---|---|---|
| 1 | `headerMatches`: `X-Origin-Verify` が `exactMatch` で値に一致 | `service` = API のバックエンド |
| 2 | `fullPathMatch` の 7 パス（§4。1 パスを 1 つの matchRule にする。matchRule 同士は OR） | `service` = API のバックエンド |
| 3 | `prefixMatch: "/"`（残り全部） | `routeAction` に `weightedBackendServices`（API・重み 100）と `faultInjectionPolicy.abort`（`httpStatus: 403`、`percentage: 100`） |

確認済み（provider 型定義 `@cdktn/provider-google` の compute-region-url-map、`docker exec` で読んだ read-only の結果）:
- `routeRules[].matchRules[].headerMatches[].exactMatch` がある。
- `routeRules[].service` と `routeRules[].routeAction` と `urlRedirect` は 1 つだけ（型定義の説明。確認済み）。
- `routeAction.faultInjectionPolicy.abort` は `httpStatus` と `percentage` を持つ。
- よって、fault injection は `routeAction` の中（`weightedBackendServices` と同じ場所）に置く。バックエンドサービスは要る（確認済み: 型定義と公式の設定例）。
- 公式（検索で確認）: 地域の外部 ALB のトラフィック管理で fault injection が使える。abort は転送せずに指定の HTTP ステータスを返す。
- `matchRules` の中の条件は AND、`matchRules` 同士は OR（公式の説明で確認）。`fullPathMatch` の `ignoreCase` は既定で false。
- `headerMatches` の `exactMatch` が大文字小文字を区別するかは、公式の説明で確認できず（要確認）。

注意:
- `pathMatcher` は `defaultService`（または `defaultRouteAction`）が要る。優先度 3 が全部に一致するので既定には届かない。
- 地域 URL マップの `pathMatcher` は `hostRule` から使う。この設計では `hosts: ["*"]` の `hostRule` を 1 つ入れる（上の訂正）。
- 例外の外（GET 以外）は層 2 が 403 にする。
- 実構築でだけ確かめられること（コードと型定義からは分からない。構築の後に確認する）:
  - 地域の外部 ALB で、優先度 3 の `faultInjectionPolicy.abort`（`httpStatus: 403`、`percentage: 100`）が本当に 403 を返すか（公式の説明では abort は転送せずに指定のステータスを返す。実際の応答は未確認）。
  - LB のログで、この 403 がどう見えるか（ログの項目は未確認）。アプリの 403 と区別できるか。
  - `headerMatches` の `exactMatch` が大文字小文字を区別するか（公式の説明で確認できず）。アプリは完全一致（大文字小文字を区別する）で確認するため、LB の判定が甘くても迂回にはならない。
  - 例外のパス（`/readyz`）が、ヘッダーなしで 200 を返すこと（uptime check の確認）。
- Cloud Armor の拒否ルールは使わない（費用。feat05 §16.1 の月約 12 ドル〜）。fault injection が使えなければ、Google は層 2 だけにする。

## 7. Azure（Application Gateway WAF_v2）

**実装済み（2026-12-25、構築で未確認）**: 実装したファイル:
- `src/constructs/loadbalancer/azureappgw.ts`: `requiredHeader`（`name`、`value`、`exemptPaths`）。WAF_v2 と `wafConfig` が要る（なければ例外）。WAF ポリシーに 2 つの Block ルールを作る（`OriginHeaderMissing` 優先度 1、`OriginHeaderWrong` 優先度 2）。どちらも例外のパスの条件（否定の Equal、`RequestUri`）を持つ。`matchVariables` の `selector`、一致の条件の `transforms`（トークンには使わない）、演算子 `Any` のときの `matchValues` の省略（型定義では省略可）を足した。`wafConfig` の `requestBodyCheck`・`maxRequestBodySizeInKb`・`requestBodyInspectLimitInKb`・`fileUploadLimitInMb` を渡す（指定したものだけ）。`wafCustomRules` は残す。名前か優先度 1・2 が衝突すると例外。`wafLogWorkspaceId` があれば、診断設定を 1 つ作る（カテゴリ `ApplicationGatewayFirewallLog` だけ、`Dedicated`、テーブル `AGWFirewallLogs`）。
- `src/config/shared/azure/applicationgateways.ts`: API の 2 つの Gateway。SKU は `byEnv`（dev は `WAF_v2`、それ以外は `Standard_v2`。共通の定数 `API_GATEWAY_SKU`）。`wafConfig` は Prevention、Microsoft DRS 2.2（2026-12-27 に OWASP 3.2 から変更）、`requestBodyCheck`、`maxRequestBodySizeInKb: 128`。`verifyOrigin: true`、`wafLogs: true`。フロントエンドのゲートウェイは変えていない。
- `src/stacks/backend/clouds/azure/container.ts`: トークン、`verifyOrigin`、WAF_v2 がそろうとき `requiredHeader` を渡す（`verifyOrigin` は渡さない）。SKU が WAF_v2 でないときと、WAF_v2 が Detection のときは警告を出す。WAF のログは WAF_v2 で、Log Analytics のワークスペースがあるときだけ作る（ワークスペースは段階 1.5 で作られ、Gateway は 6b で作られるので、順序は合う）。
- テスト: `__tests__/backend/azureoriginverify.test.ts`。
- 文書: `docs/configuration/azure.md`（と `.ja.md`）、`docs/operations.md`（と `.ja.md`）のオリジン検証の節と「Azure の API の WAF」の節。

**二つのルールにした理由**: Microsoft の文書では、否定の Equal が「ヘッダーがない」要求に一致するかが書かれていない。そこで、ヘッダーがない場合は演算子 `Any` の否定（ヘッダーが存在しない）で、別の値の場合は否定の Equal で、別々に判定する。Allow のルールは作らない（Allow は後ろの管理ルールを飛ばすため）。

**誤検知の調べ方と例外**: 運用の節（operations.md「Azure の API の WAF」）に書いた。特定の標準ルールだけを無効にするのは、設定の `wafConfig.disabledRules`（`ruleGroupOverride` で `enabled: false`。既定は空）。項目単位の除外（`exclusion`）は設定に出していない。

現状（確認済み。実装前の記述）:
- API のゲートウェイ `plain-https-appgw` は `Standard_v2`、WAF なし（`src/config/shared/azure/applicationgateways.ts`）。
- 構築の部品 `src/constructs/loadbalancer/azureappgw.ts` は `WAF_v2` と `wafConfig`・`wafCustomRules` を扱える（`:202` 付近）。
- API の Container App は内部環境の外部 ingress（`externalEnabled: true`、`internal: true`）で、IP 制限で `web-appgw-subnet` だけ許可（`src/config/backend/azure/containerapps.ts`、`src/stacks/backend/clouds/azure/container.ts:178`）。

設計:
- SKU は設定で選ぶ（`WAF_v2` か `Standard_v2`）。`Standard_v2` と層 2 だけに戻せる。フロントエンドのゲートウェイは Basic のまま。
- ポリシーは Prevention。dev の構築の最初に Detection で画面の操作を一通り行い、誤検知をログで調べて調整してから、同じ構築の中で Prevention にする。
- カスタムルール 1 つ（Block）: 「`X-Origin-Verify` が値と等しくない（否定）」かつ「パスが例外の 7 パスのどれでもない（否定）」なら遮断。
- Allow のルールは作らない。Allow は後ろの管理ルールを飛ばす（確認済み: Microsoft の説明）。
- テスト: ヘッダーなし、間違った値 → 403。正しい値 → 200。`/readyz` はヘッダーなしで 200。

7.1 制約と要確認:

| 項目 | 内容 | 状態 |
|---|---|---|
| 管理ルールセット | カスタムルールと一緒に使う（OWASP 3.2 か Microsoft DRS）。構築の既定は Microsoft DRS 2.2 | 決定（2026-12-27、利用者）: API の WAF のルールセットを OWASP 3.2 から Microsoft DRS 2.2 に変える。DRS 2.2 が Microsoft の推奨（現行）で、CRS 3.2 は legacy と説明されている（2026-12-25 に公式の文書で確認）。設定の `wafConfig` の `ruleSetType`・`ruleSetVersion` で OWASP 3.2 に戻せる。ポリシーが管理ルールを必須にするかは未確認（要確認）。`disabledRules` のルールグループ名は DRS 2.2 の名前（`SQLI` など）に変えた |
| 構築の部品の型 | `matchVariables` は `variableName` だけ（`selector` と `transforms` がない。`azureappgw.ts:96`）。`RequestHeaders` の `selector` が必要 | 解決（実装）: `selector` と `transforms` を部品に足した |
| 要求の本文 | `policySettings` の `requestBodyCheck`・`maxRequestBodySizeInKb` などは型にあるが、部品は渡していない | 解決（実装）: 指定したものだけを渡す。API の Gateway は `requestBodyCheck` と 128 KB（API は 100 KB を受け付ける）。GraphQL の本文の誤検知は構築で確認 |
| 誤検知 | GraphQL の本文や検索の文字列が SQLi などに当たるおそれ | 対策: 書籍の登録・検索・貸出を一通り行ってログを読む → 必要なら `exclusion`（型にあり）か `ruleGroupOverride` で該当のルールだけ外す。全体は外さない |
| 健康確認の probe | WAF を通るか未確認 | 要確認（構築で確かめる）。通らないなら `/readyz` の例外は監視だけに効く |
| `RequestUri` と query | 公式の説明は不明確（コミュニティは「query を含まない」と言う） | 要確認（構築で確かめる）。含むなら `QueryString` の変数を別に使う |
| ヘッダーの値のログ | WAF のログにヘッダーの値が出るか | 要確認。`policySettings.logScrubbing`（型にあり）で `X-Origin-Verify` を隠せるか、動作の説明が見つからない（要確認） |
| ログの送り先 | `ApplicationGatewayFirewallLog` を Log Analytics に送るかは、この repo の診断設定を未調査 | 解決（実装）: 診断設定 1 つ（`Dedicated`、テーブル `AGWFirewallLogs`。メトリクスとアクセスログは送らない） |
| 値の置き場所 | ポリシーの `matchValues` と Terraform state | 承知（D4）。Log Analytics には出さない前提で確認 |
| 費用 | WAF_v2 は Standard_v2 より、東日本で容量 1 のとき約 0.30 ドル/時高い（価格 API で確認）。環境がある間だけ。dev だけ WAF_v2、stg・prod は未決定 | 解決（dev の設定）。stg・prod の SKU は環境を作るときに決める |
| Basic の書き換え | 公式の SKU の比較表では、ヘッダーの書き換えは Basic でも使える（URL の書き換えは不可）。書き換えの手順の文書は Standard_v2 と WAF_v2 だけを挙げる | 公式の文書どうしが食い違う。dev の構築で確認（`/api/*` の要求ヘッダーと §10 の応答ヘッダーの両方に関わる） |

**実構築でだけ確かめられること**（コードと型定義からは分からない。dev の構築の後に確認する）:
- ヘッダーのない要求が、Prevention で本当に 403 になること（2 つのルールが一致すること）。
- `RequestUri` の Equal が、query 文字列の付いた `/readyz?x=1` などで一致するか。
- 健康確認の probe（`/readyz` 以外も含む）が WAF で止められていないこと。
- GraphQL の本文が、管理ルールの誤検知に当たらないこと（運用の節の手順で調べる）。
- WAF のログ（`AGWFirewallLogs`）に、ヘッダーの値が出ているか（出ていれば、ログの扱いを決める）。
- 演算子 `Any` で `matchValues` を省いた規則を、Azure が受け付けること（型定義では省略できる。実際の受け付けは未確認）。
- HTTP の 80 番のリスナーでも、ヘッダーのない要求が 403 になること（リダイレクトより前に判定されるか）。

## 8. ORIGIN_VERIFY_TOKEN が未設定のとき

- 3 クラウドとも、ルールを作らない。入口にヘッダーを付けない（`src/stacks/frontend/apiroute.ts` の `headers` が空）。API も確認しない。今の動作と同じ。
- synth は dev では警告、stg・prod ではエラーにする。`SESSION_SECRET` も同じ（§11）。

## 9. ヘッダーの値を変える手順

1. 新しい値を作り、`.env.<env>` に入れる（`ORIGIN_VERIFY_TOKEN`）。
2. backend（API の側）を deploy する。API は新しい値だけ受け付ける（新旧の両方は受け付けない。D4）。
3. frontend（入口の側）を deploy する。
4. 2 と 3 の間は、入口経由の API が 403 になる。AWS の ALB ルール・Google の URL マップ・Azure の WAF の反映、CloudFront の配信の反映にかかる時間がこの窓になる（構築で測る。見積もりは数分）。
5. 順序は、先に backend（ECS の Blue/Green は数分で切り替わる）、後に frontend（CloudFront の配信に数分）。どちらの順でも窓は同じくらい。
6. 変更の後、§13 の確認をする。

## 10. フロントエンドの防御

**実装済み（2026-12-25、構築で未確認）**: 3 クラウドの入口に、§10.1 の 6 つのヘッダーと、§10.2 の `/api/*` の `Cache-Control: no-store` を付けた。ヘッダーの値の設定は `src/config/frontend/securityheaders.ts`（`enabled: false` で付けない）、表の組み立ては `src/stacks/frontend/securityheaders.ts`。組み込み先は、AWS `src/constructs/frontend/awsstaticsite.ts`（応答ヘッダーのポリシーを静的ファイル用と `/api/*` 用の 2 つ）、Google `src/constructs/frontend/googlestaticsite.ts`（`customResponseHeaders`）、Azure `src/constructs/loadbalancer/azureappgw.ts`（書き換えルールセットの応答ヘッダー、リスナーの既定の経路への付け方）と `src/stacks/frontend/azure/staticsites.ts`。各 `src/stacks/frontend/<cloud>/staticsites.ts` が呼ぶ。テストは `__tests__/frontend/frontendsecurityheaders.test.ts`。

決めたこと:
- Google は URL マップではなく、サイトのバックエンドバケット（静的ファイル）と API のバックエンドサービスの `customResponseHeaders` に付けた。URL マップは複数のサイトで共有されるため使わない。HSTS は証明書のあるサイトごとに付くので、サイトごとの値が要る。リダイレクトの URL マップと HTTP プロキシーは変えない。
- HSTS は証明書のあるサイトだけ（HTTPS の応答）。Azure で HTTP だけのリスナーには付けない。
- Azure: 静的ファイルの書き換えルールセット `static-headers-<サイト>` は、リスナーの既定の経路に付ける（パスのルールがなければルーティングルール、あれば URL パスマップの既定）。リダイレクトのリスナーには付けない。`/api` のルールのセット `api-headers-<サイト>` は、`ORIGIN_VERIFY_TOKEN` がなくても作る（応答ヘッダーが入るため）。API のゲートウェイ（バックエンドのスタック）は変えていない。
- AWS の応答ヘッダーのポリシーの名前は、ディストリビューション名から作る（`<ディストリビューション名>-security-headers`、`-api-headers`）。
- `enabled: false` のときは、出力が変更前と同じになる（後述の合成の比較で確認）。

構築でしか分からないこと（未確認。構築のときに確認する）:
- Azure の Basic SKU が、ヘッダーの書き換えを受け付けるか（§7.1 と同じ未決。受け付けなければ、CSP を `index.html` の `<meta>` にする案など、§10.1 の代わりの形を検討する）。
- CloudFront が、応答ヘッダーのポリシーのカスタムヘッダーに `Cache-Control` を受け付けるか（synth は通るが、AWS の受け付けは未確認）。
- 入口が自分で返す応答（403 や 404、SPA のフォールバック、WAF の 403）にもヘッダーが付くか。
- 画面が CSP で動くか（インラインのスクリプトとスタイル、第三者のソース、React の `style` 属性）。
- HSTS が証明書のあるサイトだけに付くこと（ブラウザーの開発者ツールで確認）。

10.1 ヘッダー（全サイトの HTML と静的ファイル）:

| ヘッダー | 値 | 注意 |
|---|---|---|
| Content-Security-Policy | `default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'` | `'unsafe-inline'` は使わない。React の `style` 属性はブラウザでは DOM の操作で設定され、CSP に当たらない見込み（画面のテストで確認）。GraphiQL は開発用で、クラウドでは無効（確認: `config.graphiql`） |
| Strict-Transport-Security | `max-age=31536000` | HTTPS の応答だけ。証明書のあるサイトだけ |
| X-Content-Type-Options | `nosniff` | — |
| Referrer-Policy | `strict-origin-when-cross-origin` | — |
| Permissions-Policy | `camera=(), microphone=(), geolocation=()` など | — |
| X-Frame-Options | `DENY`（古いブラウザ用） | CSP の `frame-ancestors` と同じ意味 |

作る場所:

| クラウド | 方法 | 確認 |
|---|---|---|
| AWS（CloudFront） | 応答ヘッダーのポリシー（自前のポリシー。`securityHeadersConfig` と `customHeadersConfig`）を各ビヘイビアに付ける | 確認済み: 型定義（`cloudfront-response-headers-policy`）。公式: 応答ヘッダーのポリシーで、オリジンの値を残すかは「override」の設定で決まる。CSP の既定の扱いは要確認 |
| Google | 静的サイトのバケット: 応答ヘッダーは `customResponseHeaders`（バックエンドバケット）、または URL マップの `headerAction.responseHeadersToAdd`（型にある） | 確認済み: 型定義。URL マップの方が全サイトにまとめて付けやすい（要確認） |
| Azure | 応答ヘッダーの書き換え（`responseHeaderConfiguration`。型にある） | 要確認: Basic で使えるか（§7.1）。使えなければ、CSP は `index.html` の `<meta>` で入れ（`frame-ancestors` は meta では効かない）、残りは見送って記録する |

10.2 `/api/*` の応答:
- `Cache-Control: no-store` を付ける（アプリの `sendJson` は `content-type` だけを付けている。確認済み）。CloudFront は `/api/*` のキャッシュを無効（既存）なので、ヘッダーのポリシーで付ける。
- セキュリティヘッダーは `/api/*` にも付ける（JSON には CSP は不要だが害はない）。

10.3 feat08 のログインの Cookie が通ること（確認項目。feat08 の設計と合わせる）:
- CloudFront: `/api/*` は `CachingDisabled` と `AllViewerExceptHostHeader`（既存。確認済み: `awsstaticsite.ts` のコメント）。このポリシーは Cookie を転送する（要確認: 公式のポリシーの一覧）。応答の `Set-Cookie` は、キャッシュしないので返る（要確認）。
- Google: API のバックエンドサービスは `customRequestHeaders` だけ（`googlestaticsite.ts:129`）。`Set-Cookie` は LB を通る（要確認）。
- Azure: `cookieBasedAffinity` は Disabled（`azureappgw.ts` の設定）。Cookie は通る（要確認）。
- Cookie の属性（`Secure`・`HttpOnly`・`SameSite`）はアプリ（feat08）が付ける。入口では変えない。
- CloudFront は、ビューワーが送った同じ名前のヘッダーを上書きする（公式で確認）。`X-Origin-Verify` の偽装は効かない。

10.4 SPA とAPI の同居: AWS の `spaFallback` と API の経路は同じ配信に置けない（`awsstaticsite.ts:103-107` で止まる。確認済み）。`feweb` は `spaFallback: false` なので問題ない（`src/config/frontend/aws/staticsites.ts:62`）。

## 11. SESSION_SECRET（feat08）

- API のコンテナにも、`ORIGIN_VERIFY_TOKEN` と同じ方法で渡す（AWS Secrets Manager、Google Secret Manager、Azure の Container App のシークレット）。
- 値は `.env.<env>` から cdktn が入れる（ダミーでない）。
- 値がなければ、synth は dev では警告、stg・prod ではエラーにする（§8）。
- 現在のコードには SESSION_SECRET はない（確認済み: 検索で見つからない）。feat08 の実装で入る。
- **実装済み（2026-12-25）**: `src/config/shared/apicontainer.ts`（`session`）、`src/config/shared/frontendname.ts`（フロントエンドの公開名。1 か所）、`src/stacks/backend/clouds/apicontainer.ts`（共通の一覧と検査）、3 クラウドの secret・コンテナ。`ALLOWED_ORIGIN` は既定で `https://<公開名>`、`.env.<env>` で上書きできる。検査: SESSION_SECRET が 32 バイト未満はエラー（値は表示しない）、未設定は dev で警告・stg/prod でエラー。フロントエンドの検査は `src/stacks/frontend/apiroute.ts`。

## 12. 変更するファイル・テスト・文書・作業の順番

12.1 変更するファイル（予定）:

| 対象 | ファイル |
|---|---|
| AWS | `src/constructs/loadbalancer/awsalb.ts`（既定の動作、本番ルールの条件）、`src/config/shared/aws/albs.ts`、案 A: `src/stacks/backend/clouds/aws/monitoring.ts` と `src/stacks/frontend/publicname.ts`・`monitoring.ts`（監視の置き換え） |
| Google | `src/constructs/loadbalancer/googlelb.ts`（地域 LB の `pathMatcher`）、`src/config/shared/google/cloudloadbalancing.ts`、`src/stacks/backend/clouds/google/container.ts` |
| Azure | `src/constructs/loadbalancer/azureappgw.ts`（`selector`・`transforms`・`policySettings`・応答ヘッダー）、`src/config/shared/azure/applicationgateways.ts`、Azure の監視の診断設定（要確認） |
| 入口（§10 の応答ヘッダー） | `src/constructs/frontend/awsstaticsite.ts`、`googlestaticsite.ts`、`src/stacks/frontend/azure/staticsites.ts` |
| 設定と検査 | `src/config/shared/apicontainer.ts`（警告・失敗）、feat08 の SESSION_SECRET |

12.2 テスト（synth。`__tests__/` の既存の形に合わせる。`frontendapiroute.test.ts` が例）:
- トークンなし: ルールが作られず、入口にヘッダーがない。今の出力と同じこと（差分がないこと）。
- トークンあり: ALB の本番ルールの条件と既定の 403、Google の `routeRules` 3 本、Azure の WAF のカスタムルール（否定の 2 条件）、入口のヘッダー。
- 例外の 7 パスが層 2 の一覧と一致すること（2 つのリポジトリにまたがるため、テストでは定数の一致を確かめる。両方に同じ一覧のコメントを置く）。
- synth は実 API を呼ばない。実構築は §13。

12.3 文書の更新（フロントエンドの文書はバックエンドの文書と同じ決まりにそろえる。利用者の要求）:
- feat05 §16.1 の D1（変更の記録）、§13 の確認項目、`app/docs/ai/FEATURE-PLAN.md` の ⑤（FE 防御）と §4。
- `docs/operations.ja.md`（値の変え方、403 の窓）、`configuration` のフロントエンドの章。
- API の文書（`docs/` の API のルール）: 例外の 7 パスと、ヘッダーの決まりを書く（利用者の要求: バックエンドの文書に入れる）。

12.4 作業の順番（PR 単位。cdktn の PR の流れに従う。マージは利用者）:
1. AWS の ALB（案 A か B の決定後）。
2. Google の地域 URL マップ。
3. Azure WAF（Detection で dev の確認 → Prevention）。
4. フロントエンドの応答ヘッダー（3 クラウド）。
5. SESSION_SECRET の渡し方（feat08 と一緒）。
6. 文書。
7. 実構築（課金あり。dev のみ、3 スタックを一緒に、FEATURE-PLAN §2 の ④）。

## 13. 実構築の確認（コマンドの例。値は書かない）

**実際の手順は `feat10_three_stack_test.md` の §3 を使う。** 下の例はログイン（feat08）の前に書いたもの。今は `Origin` ヘッダーとセッションがないと、正しい値でも 200 にならない（`Origin` なしの POST は 403、ログインなしは 401）。

`$TOKEN` は環境変数で渡し、表示しない（`read -s` などで入れる）。`<domain>` はクラウドの公開名。

```
# 入口を通らない直接の要求（ヘッダーなし）は 403 になること
curl -s -o /dev/null -w "%{http_code}\n" https://api.<domain>/graphql
# 間違った値も 403
curl -s -o /dev/null -w "%{http_code}\n" -H "X-Origin-Verify: wrong" https://api.<domain>/graphql
# 正しい値で 200（本文は {__typename} だけ）
curl -s -o /dev/null -w "%{http_code}\n" -H "X-Origin-Verify: $TOKEN" -H "Content-Type: application/json" -d '{"query":"{__typename}"}' https://api.<domain>/graphql
# 例外の 7 パスはヘッダーなしで 200（Google と Azure。AWS は案 A なら 403）
curl -s -o /dev/null -w "%{http_code}\n" https://api.<domain>/readyz
# 一覧にないパスは 403
curl -s -o /dev/null -w "%{http_code}\n" https://api.<domain>/healthz/
# 入口経由（ヘッダーは入口が付ける）
curl -s -o /dev/null -w "%{http_code}\n" https://feweb.<public-domain>/api/graphql
```

- 3 クラウドとも同じ確認を行い、Azure と Google は WAF と URL マップの 403 が API のログに出ないことも確かめる（要確認）。
- 入口の Route 53 の健康確認（`/api/readyz`）が、API を止めたクラウドを外すこと。
- 値を変えた後、窓の長さを測る。

## 14. 対象外

- Cloud Armor、AWS WAF、レート制限、フロントエンドのゲートウェイの WAF（API-25。あとで feat11 として実装した）。
- Blob の匿名読み取りを閉じること（閉じないと決めた。feat11 §1）。
- ヘッダーの値の自動ローテーション。

## 15. コードとの不一致・要確認

不一致（設計はそのまま書き、ここに記録）:

| # | 場所 | 内容 |
|---|---|---|
| 1 | `src/constructs/loadbalancer/awsalb.ts:221` | 優先度 1 の `/*` ルールが後のルールを隠す。ヘッダーのルールは本番ルールにする必要がある |
| 2 | `awsalb.ts:221` と `src/config/backend/aws/ecs.ts:70` | BLUE_GREEN は本番ルールの動作だけを書き換える。健康確認の別のルールは空のターゲットグループを指す（§5 の案 A/B） |
| 3 | `awsalb.ts:221` | 既定の動作を 403 にすると、forward の時だけ作るルールが作られなくなる。ECS の ARN の参照が壊れる |
| 4 | `src/constructs/loadbalancer/azureappgw.ts:96` | `matchVariables` に `selector`・`transforms` がない。WAF の要求本文の設定も渡していない |
| 5 | `azureappgw.ts`（`rewriteRuleSets`） | 応答ヘッダーの書き換えがない。Basic で使えるかは公式の文書が食い違う（§7.1） |
| 6 | `src/constructs/loadbalancer/googlelb.ts:397` | 地域 URL マップは `defaultService` だけ。`pathMatchers` は全域 LB にだけある |
| 7 | `src/config/shared/apicontainer.ts:75-89` | トークンが未設定でも警告がない（確認できた範囲） |
| 8 | `src/config/shared/azure/applicationgateways.ts` | API のゲートウェイに probe がない（既定の probe の扱いを確認） |
| 9 | `src/config/backend/azure/containerapps.ts` | 内部環境だが外部 ingress が有効（IP 制限で絞る）。WAF だけに頼らない |
| 10 | `plain-http-alb`（`albs.ts`） | ヘッダーの値が平文で流れる。本番で使わない |

要確認（実構築か公式で確かめる）:
- ALB のターゲットグループのヘルスチェックがリスナーのルールを通らないこと。
- Azure の WAF が健康確認の probe と可用性テストを検査するか。`RequestUri` が query を含むか。
- Azure の管理ルールセットの必須性、誤検知の調整、`logScrubbing` の動作、診断ログの送り先。
- 地域 ALB のヘッダーの比較（Google の `exactMatch` の大文字小文字）。
- fault injection の 403 が LB のログでどう見えるか。
- Cookie と `Set-Cookie` の通過（3 クラウド）。CSP の既定の扱い。
- WAF_v2 の費用（再計算）。

確認済み（出典）:
- AWS ALB の条件: 大文字小文字（ヘッダーは区別しない、パスは区別する）、ワイルドカード、クエリを除いてパスを比べる（docs.aws.amazon.com の listener rule の条件の説明）。
- ECS の Blue/Green は本番ルールの動作を書き換える（docs.aws.amazon.com/AmazonECS の alb-resources-for-blue-green）。
- CloudFront の同名ヘッダーは上書き（docs.aws.amazon.com/AmazonCloudFront の add-origin-custom-headers）。
- SG のプレフィックスリストは 1 ルールで 55 の枠（docs.aws.amazon.com/vpc の quotas と managed prefix lists）。
- 地域 URL マップの fault injection と `routeAction`（cloud.google.com/load-balancing の regional の traffic management）。`matchRules` は OR、`fullPathMatch` は クエリを除く（docs.cloud.google.com の URL map の概念）。
- Azure の Allow は後続の管理ルールを飛ばす（learn.microsoft.com の custom rules）。ヘッダーの書き換えは v2 だけ（learn.microsoft.com の rewrite HTTP headers）。

## 16. 未決事項と、設計で決めたこと

利用者の決定（2026-12-25）: AWS は案 A（Blue/Green を残し、監視を入口経由にする）。未決はない。

設計で決めたこと（この設計書の確認のときに、異論があれば変える）:

| 項目 | 決めたこと |
|---|---|
| `ORIGIN_VERIFY_TOKEN`・`SESSION_SECRET` が空のとき | dev は警告、stg・prod はエラー |
| Google で fault injection が使えないとき | Google は層 2（アプリの確認）だけにする |
| Azure の SKU | dev は WAF_v2。設定で Standard_v2（層 2 だけ）に戻せる。stg・prod は環境を作るときに費用を見て決める |
| CSP | `'unsafe-inline'` を許さない |
| Azure の入口の応答ヘッダー | Basic のまま試す。使えなければ §10 の代わりの形 |
