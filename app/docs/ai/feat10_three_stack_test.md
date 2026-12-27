# FEAT-10: 3 スタックの通しテスト（FEATURE-PLAN §2 の ④）の手順

- 作成: 2026-12-25。一時的なメモ。終わったら結果を FEATURE-PLAN と各設計書に移して消す。
- 対象: dev。base・backend・frontend を 3 クラウドで構築し、書籍管理アプリを画面から API・DB まで通して確かめる。課金あり。
- 詳しい説明は `../operations.ja.md`（構築・destroy・シークレット）と、アプリの `docs/getting-started.ja.md`・`docs/operations.ja.md`。ここには順番と、今回だけの注意を書く。
- WAF と回数制限（`src/config/shared/waf.ts`）は、初めは既定のまま構築し、§3.1〜§3.4 のあとに §3.5 で有効にする。先に有効にすると、失敗の原因が WAF かどうか分からなくなるため。
- §1 の設定での synth は、段階 1 と 3 で通ることを確認済み（2026-12-25。ダミーのシークレット、deploy はしていない）。

## 1. 準備（課金なし）

### 1.1 設定（ローカルだけ。コミットしない）

コミット済みの設定では、VPN・プライベート DNS と、多くの機能が無効になっている。次のように変える。

| ファイル（`app/src/config/`） | 変えるもの | 値 |
|---|---|---|
| `commonsettings.ts` | `useVpn`、`hostZones` | `true` |
| `commonsettings.ts` | 3 クラウドの `enabled` と、`features` の `vms`・`dbs`・`containers`・`cicd`・`dns`・`alerting`・`frontend`・`frontendCicd` | `true`（`storage` と `logArchive` は `false` のまま） |
| `backend/google/cloudsql/cloudsql.ts` | `name` の末尾の日時 | 当日の日時（例: `cloudsql-postgres-instance-2026-1226-1000`） |

### 1.2 シークレット

`.env.dev` には `ORIGIN_VERIFY_TOKEN` がある。`SESSION_SECRET` はまだないので足す。ホストの `cdktn_multicloud_webinfra` で実行する。

```bash
grep -q '^SESSION_SECRET=' .env.dev || printf '\nSESSION_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env.dev
```

コンテナは `.env.dev` を起動のときにしか読まない。動いているコンテナには、どちらの値も入っていない（2026-12-25 に確認）。コンテナは作り直さず、値を渡してシェルを開く。**この手順書の `cdktn` のコマンドは、diff・deploy・destroy のすべてを、このシェルで実行する。** 別のシェルで deploy すると、ヘッダーの確認とセッションの鍵が消える計画になる。

```bash
export ORIGIN_VERIFY_TOKEN="$(grep '^ORIGIN_VERIFY_TOKEN=' .env.dev | cut -d= -f2- | tr -d "\"'")"
export SESSION_SECRET="$(grep '^SESSION_SECRET=' .env.dev | cut -d= -f2- | tr -d "\"'")"
docker exec -it -e ORIGIN_VERIFY_TOKEN -e SESSION_SECRET cdktn-dev-cdktn-webinfra-1 bash
```

コンテナの中で確かめる（値は表示しない）。`dev 64 64` と出ればよい。

```bash
echo "$DEPLOY_ENV ${#ORIGIN_VERIFY_TOKEN} ${#SESSION_SECRET}"
```

### 1.3 決めておく値

- API 用とレプリケーション用の DB パスワード（2 つ。3 クラウドで同じ値）。
- 最初の利用者のメールアドレスとパスワード（12 文字以上）。

## 2. 構築

「コンテナ」は §1.2 で開いたシェル。

| # | 場所 | やること |
|---|---|---|
| 1 | コンテナ | `npm run build-stage -- 1`（今は 3 になっている） |
| 2 | コンテナ | `cdktn diff base backend frontend`、続けて `cdktn deploy base backend frontend` |
| 3 | メール | SNS の確認のメールを承認する。トピックは 3 つ（`multicloud-aws-alerts-ops` は東京、`multicloud-frontend-cert-alerts` と `multicloud-frontend-api-health-alerts` は us-east-1） |
| 4 | 各クラウド | DB パスワードを入れる: `scripts/secrets-set.sh aws`・`google`・`azure`（Azure は Azure の VM から） |
| 5 | コンテナ | `npm run build-stage -- 2`、続けて `cdktn deploy base backend frontend` |
| 6 | どれか 1 台の VM | `scripts/cluster-setup.sh <その VM のクラウド>`（アプリの repo のブランチは `dev`）。書籍と利用者の表もここでできる |
| 7 | 同じ VM | 最初の利用者を作る（§2.1） |
| 8 | 各クラウド | API のパイプラインを 1 回ずつ実行する（§2.2） |
| 9 | 各クラウド | フロントエンドのパイプラインを 1 回ずつ実行する（§2.2） |
| 10 | コンテナ | `npm run build-stage -- 3`、続けて `cdktn deploy base backend frontend` |

手順 2 で synth が止まるか、次のどれかを Azure・AWS が受け付けなければ、そこで止めて内容を見る（まだ一度も実際に作っていない）: Azure の WAF のカスタムルール、Azure の Basic SKU のヘッダーの書き換えと TLS のポリシー、Azure の WAF のルールセット（DRS 2.2）、CloudFront の応答ヘッダーポリシーの `Cache-Control`。

### 2.1 最初の利用者

VM に Node.js は入っていないので、ハッシュは自分の PC で作る。`multicloud_api_apps`（`dev`、`npm ci` 済み）で実行し、パスワードを 2 回入力する。出てくる `scrypt$…` の 1 行を控える。

```bash
docker run --rm -it -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/app -w /app node:24 npm run -s hash-password
```

VM のアプリの repo で、接続先を書いて管理者のパスワードを読み込む（`.env.dev` の DB 管理者のパスワード。画面にもファイルにも残らない）。

```bash
cat > replication/nodes.env <<'EOF'
NODES="aws google azure"
DB_NAME=appdb
NODE_AWS_HOST=aurora-postgres.aws.inner
NODE_AWS_ADMIN_USER=root
NODE_GOOGLE_HOST=cloudsql-postgres.google.inner
NODE_GOOGLE_ADMIN_USER=root
NODE_AZURE_HOST=postgres-prod.azure.inner
NODE_AZURE_ADMIN_USER=azuredbadmin
EOF
for n in AWS GOOGLE AZURE; do read -rsp "$n admin password: " p; echo; export "NODE_${n}_ADMIN_PASSWORD=$p"; done; unset p
```

控えたハッシュを貼り付けて登録する（貼り付けた内容は表示されない）。

```bash
read -rsp "hash: " h; echo; printf '%s\n' "$h" | scripts/user-set.sh add <メールアドレス> "<表示名>"; unset h
```

終わったら `unset NODE_AWS_ADMIN_PASSWORD NODE_GOOGLE_ADMIN_PASSWORD NODE_AZURE_ADMIN_PASSWORD`。

### 2.2 パイプライン

| クラウド | API | フロントエンド |
|---|---|---|
| AWS（CloudShell） | `aws codebuild start-build --project-name api-service-cicd --source-version dev --region ap-northeast-1` | `aws codebuild start-build --project-name multicloud-aws-frontend-cicd-feweb --source-version dev --region ap-northeast-1` |
| Google（Cloud Shell） | `gcloud builds triggers run github-push-trigger --region=asia-northeast1 --branch=dev` | `gcloud builds triggers run multicloud-google-fe-cicd-feweb --region=asia-northeast1 --branch=dev` |
| Azure（Azure DevOps の Run pipeline。ブランチ `dev`） | `multicloud-api-deploy` | `multicloud-azure-frontend-cicd-feweb` |

どれも脆弱性の検査の段が入ってから初めて動く。検査で止まったら、その出力を見る。

## 3. 確認

### 3.1 入口の確認（コマンド）

ホストの、§1.2 で `ORIGIN_VERIFY_TOKEN` を export したシェルで実行する。値は表示しない。

```bash
code() { curl -s -m 15 -o /dev/null -w '%{http_code}' "$@"; }
Q='{"query":"{ __typename }"}'; J='content-type: application/json'; O='Origin: https://feweb.tohonokai.com'
for c in aws google azure; do
  api="https://api.${c}test.tohonokai.com"; fe="https://feweb.${c}test.tohonokai.com"
  echo "== $c"
  echo "1 直接・ヘッダーなし      $(code "$api/graphql")"
  echo "2 直接・違う値            $(code -H 'X-Origin-Verify: wrong' "$api/graphql")"
  echo "3 直接・正しい値          $(code -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" -H "$O" -H "$J" -d "$Q" "$api/graphql")"
  echo "4 直接・/readyz           $(code "$api/readyz")"
  echo "5 直接・/readyz?x=1       $(code "$api/readyz?x=1")"
  echo "6 直接・/healthz/         $(code "$api/healthz/")"
  echo "7 直接・HTTP の 80 番     $(code "http://api.${c}test.tohonokai.com/graphql")"
  echo "8 入口・/api/readyz       $(code "$fe/api/readyz")"
  echo "9 入口・ログインなし      $(code -H "$O" -H "$J" -d "$Q" "$fe/api/graphql")"
  echo "10 入口・違う Origin      $(code -H 'Origin: https://example.com' -H "$J" -d "$Q" "$fe/api/graphql")"
  echo "11 クラウド               $(curl -s -m 15 "$fe/api/healthz")"
done
```

| # | AWS | Google | Azure |
|---|---|---|---|
| 1・2・6 | 403 | 403 | 403 |
| 3 | 401 | 401 | 401 |
| 4 | 403 | 200 | 200 |
| 5 | 403 | 200 | 要確認（403 なら `RequestUri` が query を含む） |
| 7 | 301 | 要確認 | 403 の見込み（301 なら判定がリダイレクトの後） |
| 8 | 200 | 200 | 200 |
| 9 | 401 | 401 | 401 |
| 10 | 403 | 403 | 403 |
| 11 | `"cloud":"aws"` | `"cloud":"google"` | `"cloud":"azure"` |

3 と 9 の 401 は「入口を通って API まで届き、ログインがないので断られた」という意味で、正しい。

1・2 の 403 が LB で返ったのか API で返ったのかは、API のログにそのリクエストがないことで確かめる。

### 3.2 応答のヘッダー

```bash
for c in aws google azure; do for p in / /api/healthz /does-not-exist; do
  echo "== $c $p"; curl -s -m 15 -D - -o /dev/null "https://feweb.${c}test.tohonokai.com$p" \
    | grep -iE '^(HTTP|content-security-policy|strict-transport|x-content-type|x-frame|referrer-policy|permissions-policy|cache-control)'
done; done
```

TLS は 1.2 以上だけを受け付ける。6 つのホスト名とも、1 行目（TLS 1.1）は `Cipher is (NONE)`、2 行目（TLS 1.2）は暗号の名前が出ること。

```bash
for h in api feweb; do for c in aws google azure; do n="$h.${c}test.tohonokai.com"; echo "== $n"
  openssl s_client -connect "$n:443" -servername "$n" -tls1_1 -cipher 'ALL:@SECLEVEL=0' </dev/null 2>/dev/null | grep 'Cipher is'
  openssl s_client -connect "$n:443" -servername "$n" -tls1_2 </dev/null 2>/dev/null | grep 'Cipher is'
done; done
```

- `/` に 6 つのヘッダーが付く。`/api/*` には `Cache-Control: no-store` も付く。
- キャッシュ: `/` は `Cache-Control: no-cache`。`/assets/` のファイル（名前は `/` の HTML にある）は `public, max-age=31536000, immutable`。フロントエンドのパイプラインを実行したあとに見る。
- ないパスの応答にもヘッダーが付くかを記録する（付かなくても失敗ではない）。

### 3.3 画面（`https://feweb.tohonokai.com`）

ログインは公開の名前でだけできる（`ALLOWED_ORIGIN` が公開の名前のため、`feweb.awstest…` などからは 403 になる）。フッターの「クラウド」で、どのクラウドが応答したかを見る。

| # | 操作 | 見ること |
|---|---|---|
| 1 | ログイン | 一覧が出る。開発者ツールのコンソールに CSP の違反がない |
| 2 | 本の作成、検索（`100%`、`_`、`'`、日本語）、メモに記号や SQL に似た文 | Azure でも 403 にならない（WAF の誤検知） |
| 3 | 貸し出す、延長、返却、削除 | それぞれ成功のメッセージ |
| 4 | 別のブラウザで同じ本を編集 | 競合のメッセージと「他の人が保存した値」 |
| 5 | プライマリでないクラウドが応答しているときに作成して、すぐ開く | 「見つかりませんでした」にならない（複製の遅れ） |
| 6 | フッター | コミットがフロントエンドの `dev` の最新、API のバージョンがアプリの `dev` の最新 |

どのクラウドにつながるかは DNS しだいなので、特定のクラウドを試すときは、PC の hosts で `feweb.tohonokai.com` を `cdktn output` の `google-static-feweb-lb-ip` か `azure-static-gateway-site-feweb-ip` に向ける（終わったら消す）。

### 3.4 クラウドの側

| # | 確認 | 見ること |
|---|---|---|
| 1 | AWS の API のパイプラインを 2 回実行する | Blue/Green の切り替えが 2 回とも成功し、その後も §3.1 の AWS の結果が同じ（ALB のヘッダーのルールが残っている） |
| 2 | Azure の WAF のログ（`AGWFirewallLogs \| where TimeGenerated > ago(1h) \| take 50`） | 拒否が §3.1 のものだけ。ヘッダーの値がログに出ていないか |
| 3 | Azure の Application Gateway のバックエンドの正常性、可用性テスト | 正常、3 地点とも成功 |
| 4 | Google の LB のログ | 403 がどう記録されるか |
| 5 | フロントエンドの `dev` への push | 3 クラウドとも新しいコミットになる |
| 6 | 1 つのクラウドの API を止める | 公開の名前から外れ、戻すと戻る。AWS なら `api-health` のアラームのメールが届く |

### 3.5 WAF と回数制限を有効にして確かめる

設計は `feat11_waf_design.md`、使い方は `../operations.ja.md` の「WAF と回数制限」。課金が少し増える（feat11 §6）。deploy に使うアカウントに WAF の権限が要る（`../getting-started.ja.md`）。

1. `src/config/shared/waf.ts` を変える（ローカルだけ。コミットしない）: `api.aws`・`api.google` の `enabled` を `true`、`api.azure` の `rateLimit` を `true`、`frontend.aws`・`frontend.google` の `enabled` を `true`。`managedRules` は `"log"` のまま。
2. §1.2 のシェルで、**frontend、backend の順**に deploy する。逆にすると、入口が利用者の IP アドレスを伝える前に数え始める。

   ```bash
   cdktn diff frontend && cdktn deploy frontend
   cdktn diff backend && cdktn deploy backend
   ```

3. ログインの上限（5 分で 30 回）。ホストで実行する。存在しない利用者で 90 回試す（1 クラウド約 1 分。3 クラウドを同時に行う）。偽の IP アドレスを毎回変えて付け、それでも止まることを見る。

   ```bash
   for c in aws google azure; do (
     for i in $(seq 90); do
       curl -s -m 15 -o /dev/null -w '%{http_code}\n' -H 'Origin: https://feweb.tohonokai.com' -H 'content-type: application/json' \
         -H "X-Client-Ip: 198.51.100.$i" -H "X-Forwarded-For: 198.51.100.$i" \
         -d "{\"email\":\"waf-test-$i@example.com\",\"password\":\"not-a-password\"}" "https://feweb.${c}test.tohonokai.com/api/auth/login"
       sleep 0.3
     done | sort | uniq -c | sed "s/^/$c /" ) & done; wait
   ```

   AWS と Google は途中から 429、Azure は 403 になること。API 自身も、同じメールアドレスの失敗 5 回で 429 を返すので、毎回違うアドレスを使う。止まる前は 401。数え方はおおよそなので、30 回ちょうどでなくてよい。
4. 止まっている間に、別の回線（スマートフォンなど）から `https://feweb.tohonokai.com` にログインできること。5 分ほど待つと、元の回線も戻ること。
5. どのルールが止めたか:
   - AWS: WAF のコンソールで、東京の Web ACL の `api-login-rate-limit`。サンプルに `X-Origin-Verify` と Cookie の値が出ていないこと。
   - Google: LB のログの、ポリシー `…-armor-policy-api-…` の優先度 2000。
   - Azure: `AGWFirewallLogs` の `ApiLoginRateLimit`。
6. 入口の上限（5 分で 3000 回）。AWS は静的ファイル、Google は `/api/healthz` に 4000 回送る（Google の静的ファイルには上限がない）。

   ```bash
   for u in https://feweb.awstest.tohonokai.com/version.json https://feweb.googletest.tohonokai.com/api/healthz; do
     echo "== $u"; seq 4000 | xargs -P 20 -I{} curl -s -m 15 -o /dev/null -w '%{http_code}\n' "$u" | sort | uniq -c
   done
   ```

   AWS は途中から 429。Google は API の上限（1000 回）が先に効くので、入口で止まったことは LB のログのポリシー `…-armor-policy-frontend` で見る。AWS は数え始めるまでに時間がかかることがある。429 が出なければ、もう一度送る。
7. 標準ルールの誤検知: §3.3 の 1〜3 をもう一度行い、AWS のサンプルと Google のログ（preview）に、正しい操作の一致がないかを見る。あれば、ルールの名前を記録する。
8. Azure の入口は、最後に単独で試す。`frontend.azure.enabled` を `true` にして `cdktn diff frontend` を見る。Gateway が作り直しになるか、deploy が失敗したら、記録して `false` に戻す（Basic から WAF_v2 への変更は、動いている Gateway で試したことがない）。通ったら、§3.1 の Azure の 8〜10 が同じで、手順 6 と同じ回数を `https://feweb.azuretest.tohonokai.com/version.json` に送ると 403 になること。
9. 元に戻すときは、`waf.ts` の値を戻して **backend、frontend の順**に deploy する。そのまま片付けるなら、戻さなくてよい（有効のまま destroy できるかも確かめられる）。

FEATURE-PLAN §4 の残り（レプリケーションの監視、強制切り替え、パスワードの変更、同時の書き込み）は、時間があれば続けて行う。

## 4. 片付け

§1.2 のシェルで実行する。

```bash
npm run before-destroy
cdktn destroy frontend backend base
```

Google が Cloud Run のサブネットで止まったら、`../operations.ja.md` の「既知の問題」。ローカルの設定（§1.1）は、変更を戻す前に差分を控える。
