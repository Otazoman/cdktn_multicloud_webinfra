# FEAT-11: WAF と回数制限（API のロードバランサーとフロントエンドの入口）の設計

- 作成: 2026-12-27。**実装済み（cdktn PR #34・#35）。構築では未確認（§7。手順は feat10 §3.5）。** FEATURE-PLAN の ⑤（API-25）。TLS と DRS 2.2 は PR #33、キャッシュはフロントエンドのリポジトリ。
- PR の分け方: PR-A = 設定ファイルと API 側、PR-B = フロントエンドの入口側。

## 1. 決定（2026-12-27、利用者）

| # | 決定 |
|---|---|
| 1 | API の守りは、3 クラウドとも **API 側のロードバランサー**に統一する（`X-Origin-Verify` の確認と同じ場所） |
| 2 | フロントエンドの入口にも、本番を見すえて WAF を作れるようにしておく |
| 3 | ON/OFF は**設定ファイル**で、API とフロントエンド、クラウドごとに切り替える。固定にしない |
| 4 | 既定は OFF（Azure の API の WAF_v2 は、ヘッダーの確認のため dev で今までどおり ON。回数制限は OFF） |
| 5 | Blob の匿名読み取りは閉じない。中身は公開のサイトと同じで、閉じると Microsoft のホステッドエージェントからの配信のたびにファイアウォールの変更が要る |

## 2. 設定ファイル `src/config/shared/waf.ts`

ON/OFF と上限は、このファイルだけに書く。

```ts
export const wafSettings: WafSettings = {
  api: {
    aws:    { enabled: byEnv({ default: false }), rateLimit: true },
    google: { enabled: byEnv({ default: false }), rateLimit: true },
    // Azure の enabled は API の Gateway の SKU（true: WAF_v2、false: Standard_v2）
    azure:  { enabled: byEnv({ default: false, dev: true }), rateLimit: false },
    managedRules: "log",
    rateLimits: { windowSeconds: 300, all: 1000, login: 30 },
  },
  frontend: {
    aws: { enabled: false }, google: { enabled: false }, azure: { enabled: false },   // どれも byEnv
    rateLimits: { windowSeconds: 300, all: 3000 },
  },
};
```

- `rateLimit` は `enabled` が true のときだけ効く。`azure` で `rateLimit: true`、`enabled: false` なら何も作らない。
- `managedRules`: `"log"` は記録だけ、`"block"` は拒否する。AWS と Google の標準ルールに効く。Azure の標準ルールは今までどおり Prevention（`API_GATEWAY_WAF`）。最初は `"log"` にし、④ で誤検知を見てから変える。
- `windowSeconds` は 60 か 300（3 クラウドで共通に使える値）。
- 上限は IP アドレスごと。値は 1 以上の整数、`login` は `all` 以下。違えば synth をエラーにする。
- API の WAF を有効にするには `ORIGIN_VERIFY_TOKEN` が要る。なければ synth をエラーにする（§3 の理由。Azure は今までどおり、`rateLimit` が true のときだけエラー）。
- AWS の回数制限を使うときの上限は 10 以上（AWS WAF の最小値）。
- 全部 OFF のときの出力は、変更前と同じにする。
- ON にするときは frontend → backend、OFF にするときは backend → frontend の順に deploy する。入口が IP アドレスのヘッダーを付ける前に数え始めると、Google では全員で 1 つの上限を共有する。

## 3. 利用者の IP アドレスの伝え方

API のロードバランサーから見た送信元は入口になる。入口から利用者の IP アドレスを伝える。

- `X-Forwarded-For` の先頭は利用者が偽装できる。AWS WAF と Cloud Armor はどちらも先頭の値を使う。
- そのため、入口が自分で見た送信元の IP アドレスで**上書き**したヘッダーを使う。
- 偽の IP アドレスを付けて API を直接呼び、他人の回数を使い切らせることを防ぐため、数えるのは**正しい `X-Origin-Verify` を持つリクエストだけ**にする。持たないリクエストは、今までどおりロードバランサーが 403 にする。

| クラウド | 入口での上書き | 数えるキー |
|---|---|---|
| AWS | CloudFront Functions（viewer-request、`/api/*` だけ）が `X-Client-Ip` に `event.viewer.ip` を入れる。転送はオリジンリクエストポリシー（AllViewerExceptHostHeader）で足りる | レートベースのルール、`FORWARDED_IP`、ヘッダー `X-Client-Ip` |
| Google | 全域のバックエンドサービスの `customRequestHeaders` に `X-Client-Ip:{client_ip_address}`（同じ名前のヘッダーは上書きされる） | `rateLimitOptions`、`HTTP_HEADER`、`X-Client-Ip` |
| Azure | 書き換えルールで `X-Forwarded-For` を `{var_client_ip}` にする（WAF の回数制限で選べるヘッダーは `X-Forwarded-For` だけ） | `ClientAddrXFFHeader` |

上書きは、そのクラウドの API の回数制限が有効なときだけ付ける。

## 4. API 側（PR-A）

ログインの判定は、パスの末尾が `/auth/login`（入口からは `/api/auth/login`）。

| クラウド | 作るもの | ルール（優先度の順） |
|---|---|---|
| AWS | `aws_wafv2_web_acl`（REGIONAL）と ALB への関連付け。既定は Allow | 1. ログインの上限、2. 全体の上限（どちらも 429）、3. 標準ルール `CommonRuleSet`・`KnownBadInputs`・`SQLi`。`CommonRuleSet` の `SizeRestrictions_BODY` は常に記録だけ（API は 100 KB まで受け付ける） |
| Google | `google_compute_region_security_policy`（CLOUD_ARMOR）をリージョンのバックエンドサービスに付ける。既定は allow | 1. 標準ルール `sqli-v422-stable`・`xss-v422-stable`（感度 1。`"log"` なら preview）、2. ログインの上限、3. 全体の上限（429）。throttle は一致すると以後のルールを見ないので、標準ルールを先に置く。ログインは全体の数に入らない |
| Azure | 今の WAF ポリシーに `RateLimitRule` を足す | 1・2 はヘッダーの確認（既存）、3. ログイン、4. 全体（Block）。全体の条件は、公式の例と同じ「送信元が 255.255.255.255 でない」にする。`RequestUri` は query を含むかもしれないので、ログインは `Contains` で見る |

- AWS WAF のサンプルとログに `X-Origin-Verify`・`Cookie`・`Authorization` の値を残さない（`dataProtectionConfig` が使えればそれで伏せる）。
- `"log"` のときの一致は、AWS は CloudWatch のメトリクスとサンプル、Google は LB のログで見る（ポリシーを付けるときだけ、バックエンドサービスのログを有効にする）。

## 5. フロントエンドの入口（PR-B）

静的ファイルに効くのは主に回数制限。利用者が直接つながるので、送信元の IP アドレスで数える。`/api/*` も通るため、上限は API 側より大きくする。

| クラウド | 作るもの | 注意 |
|---|---|---|
| AWS | `aws_wafv2_web_acl`（CLOUDFRONT、us-east-1）を配信に付ける。全体の上限（429）だけ | — |
| Google | 全域の `google_compute_security_policy` を API のバックエンドサービスに付ける。全体の上限（429） | GCS のバックエンドバケットに付けられる edge のポリシーは許可と拒否だけで、回数制限ができない。静的ファイルは Cloud CDN（既存の `enableCdn`）で受ける |
| Azure | 入口の Gateway を WAF_v2 にし、WAF ポリシー（DRS 2.2、Prevention）と全体の上限（`ClientAddr`）を付ける | ルールセットは必須なので、`/api/*` は入口と API の 2 回検査される。無効にするルールは API と同じ設定を使う |

## 6. 費用（つけたままの場合。2026-12-27 に公式の料金で確認）

| 対象 | 費用 |
|---|---|
| AWS（API・フロントエンドのそれぞれ） | Web ACL 月 5 ドル、ルール 1 つ月 1 ドル、100 万リクエスト 0.6 ドル。2027-02-01 からは、保護するリソース 1 つにつき 0.01 ドル/時間とリクエスト分に変わる |
| Google（それぞれ） | ポリシー月約 5 ドル、ルール 1 つ月約 1 ドル、100 万リクエスト 0.6〜0.75 ドル |
| Azure の API | dev では追加なし（WAF_v2 は既に使っている） |
| Azure のフロントエンド | Basic（固定 0.0243 ドル/時間）から WAF_v2（固定 0.522 ドル/時間）へ。差は約 0.5 ドル/時間 |

## 7. 構築でしか分からないこと（④ で確認）

- 3 クラウドで、上限を超えると 429（Azure は 403 か 429）になり、別の IP アドレスは止まらないこと。
- 利用者が付けた `X-Client-Ip`・`X-Forwarded-For` で、回数制限をすり抜けられないこと。
- Azure: Basic SKU が要求ヘッダーの書き換えを受け付けるか。上書きした `X-Forwarded-For` で数えるか。
- Google: 標準ルールと throttle は、リージョンの外部 ALB で使えると公式の表にある。`HTTP_HEADER` のキーも実際に効くか。ヘッダーの確認（URL マップの 403）とどちらが先か。
- 標準ルールの誤検知（本の登録、日本語、記号）。

## 8. 分かっている限界

- IP アドレスごとなので、多くの IP アドレスを使う攻撃は止まらない。同じ IP アドレスを共有する利用者は、上限も共有する。
- ログインは API 側でも、同じメールアドレスの失敗 5 回で 15 分止まる（既存）。
