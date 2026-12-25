# FEAT-08: 書籍管理サンプルアプリの設計

状態: 方針決定（2026-12-25、利用者）。実装は §9 の順

対象: バックエンド `multicloud_api_apps`、フロントエンド `multipleclouds-frontend-app`。cdktn 側は SESSION_SECRET の渡し方だけ（詳細は feat09）。

目的: 3 クラウドで単純な CRUD を試せる、小さい業務アプリを作る。大げさな仕組みにはしない。

## 0. 読み方

- 「確認済み」: コードや文書で確かめた事実（ファイルと行を付ける）。
- 「仮定」: まだ確かめていない前提。実装の PR で確かめる。
- 「承認」: 利用者の承認が要る変更。§11 にまとめる。
- §10 は設計どおりに書いたが、コードと合わない点の一覧。

## 1. 決定事項（利用者、2026-12-25）

| 項目 | 決定 |
| --- | --- |
| 題材 | 書籍管理。本の表 1 つだけ。冊数・予約・棚卸・貸出履歴・メールは作らない |
| 貸出 | 本の編集で行う（別の表は作らない）。延長は返却日の編集 |
| 画面 | React + Vite + TypeScript（`multipleclouds-frontend-app`。既存のサンプル画面を置き換える。3 つのパイプラインは残す） |
| 書き込みの保護 | 個人ごとのログイン（メールアドレスとパスワード）。利用者の登録は管理者が行う。自己登録はない |
| 認可（2026-12-25 決定） | すべての GraphQL の操作（読み取りを含む）にログインが要る。§4.6 |
| 権限 | 役割は設けない。有効な利用者は全員、本を編集できる |
| API の守り | フロントエンドの入口からの要求だけを受け付ける。`X-Origin-Verify` を LB でも確かめる（Azure の API の入口は WAF_v2）。feat09 で扱う |
| 文書 | フロントエンドの文書はバックエンドと同じ規則にそろえる。書籍アプリの API の規則はバックエンドの文書に入れる |

## 2. 全体の流れ

```
ブラウザ（React、/ と /api）
  │ 同じ名前の入口（feat05 §16）が /api/* を同じクラウドの API へ転送し、X-Origin-Verify を付ける
  ▼
API（各クラウド）
  1. X-Origin-Verify の確認（既存）
  2. /auth/* はここで処理（JSON。GraphQL を通さない）
  3. /graphql は Cookie のセッションを確認してから実行（新規）
  4. 読み取りはそのクラウドの DB、書き込みは primary（既存の PrimaryWriter）
```

- 認証は API 内で完結する。外部の認証サービスは使わない（費用と依存関係を増やさないため）。
- 登録の仕組みは持たない。管理者が `scripts/user-set.sh` で利用者を作る（§4.2）。

## 3. 本のデータ（books）

### 3.1 models/book.yaml（案）

```yaml
# Book management sample (docs/models.md). Table app.books, GraphQL Book.
name: Book
description: A book in the library. Lending is an update of borrowerName and dueOn.
fields:
  title:
    type: string
    required: true
    maxLength: 200
  author:
    type: string
    maxLength: 200
  isbn:
    type: string
    maxLength: 20
  note:
    type: string
    maxLength: 1000
  borrowerName:
    type: string
    maxLength: 100
    description: Name of the person who has the book. Null when it is in stock.
  dueOn:
    type: date
    description: Return date while the book is lent out. Null when it is in stock.
list:
  defaultLimit: 20
  maxLimit: 100
  filterable:
    title: [ilike]
    author: [ilike]
    borrowerName: [isNull]
    dueOn: [lt, lte]
  sortable: [title, author, dueOn, createdAt, updatedAt]
  defaultOrder:
    - field: title
      direction: asc
```

- 系のフィールド（`id`、`ownerCloud`、`version`、`createdAt`、`updatedAt`）は生成される。
- 索引は付けない（サンプルの件数では不要。件数が増えたら `indexes` を足す）。
- 確認済み: 型 `string`、`date` の `lt`・`lte`・`ilike`・`isNull` は `docs/models.md` の表で使える。`isNull` は必須でないフィールドに使う（`borrowerName` は必須でない）。`sortable` の `dueOn` は `date` 型なので使える。

### 3.2 在庫と貸出の決め方

| 操作 | 送るもの | 意味 |
| --- | --- | --- |
| 在庫の判定 | `borrowerName` が null | 在庫。`where: {borrowerName: {isNull: true}}` |
| 貸し出す | `updateBook(id, version, input: {borrowerName, dueOn})` | 両方を設定する |
| 返す | `updateBook(id, version, input: {borrowerName: null, dueOn: null})` | 両方を null にする |
| 延長 | `updateBook` で `dueOn` を変える | 貸出中の本だけ（画面で制御） |
| 二重の貸し出し | `version` の比較 | 古い版の要求は `VERSION_CONFLICT` で断られる（確認済み: `src/data/service.ts` の `update`） |

- 確認済み: `update` は `version` を必ず受け取り、一致しないと書き込まない。`null` は必須でないフィールドで「消去」になる（`docs/models.md`「updateOrder」の説明）。
- 確認済み（不一致）: 「借り手と返却日は両方そろっているか」はサーバーで確かめられない。`models/*.yaml` の `CHECK` は列ごとの条件（`maxLength`、`min`、`max`、`values`）だけ（`src/models/ddl.ts` の `columnSql`）。
- 画面で両方そろえる。サーバーで守る手書きの `CHECK` は、サンプルなので足さない（§11）。
- 延長を別の操作にしないのは、`version` の確認を 1 つの仕組みに保つため。

## 4. 利用者とログイン

### 4.1 テーブル app.users（手で書く migration）

```sql
-- migrations/0007_create_users.sql（番号は PR の順で決める）
CREATE TABLE IF NOT EXISTS app.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  display_name text NOT NULL,
  password_hash text NOT NULL,
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
```

- `models/*.yaml` にしない理由: 定義した項目はすべて GraphQL に出る。パスワードのハッシュを API に出さないため。`write_journal` と同じ扱いにする。
- 確認済み: `src/models/load.ts` の `RESERVED_TABLES`（34 行目）は `["write_journal"]` だけ。後から `users` という名前のモデルを作って衝突するのを防ぐため、`users` も足す（表を作ること自体には要らない）。
- 確認済み: `npm run generate` は `models.snapshot.json` にあるテーブルだけを比べる。`write_journal` は snapshot にない手書きのテーブルで、同じ仕組みで無視される（仮定: `users` も同じ。PR で `npm run generate -- --check` を通して確かめる）。
- 複製: `app` スキーマなので publication に入る。新しいテーブルは `scripts/replication-setup.sh` を実行してから使う（`AGENTS.md` §6）。
- 確認済み（不一致）: `scripts/api-role-setup.sh` の 31 行目は、API のロールに `app` の全テーブルへの SELECT・INSERT・UPDATE・DELETE を与える。`users` も書き換えられる。ログインに必要なのは SELECT だけ。`users` だけ権限を絞るには `api-role-setup.sh` の変更が要る（§10）。

### 4.2 管理者の操作（scripts/user-set.sh と hash-password）

| 操作 | 手順 |
| --- | --- |
| パスワードのハッシュを作る | 管理者の手元で `npm run hash-password`。パスワードを入力欄に表示せずに読み、ハッシュを標準出力に出す |
| 追加・変更・無効化 | `scripts/user-set.sh add|update|disable <email> <表示名>`。ハッシュは標準入力で渡す（引数にしない。シェルの履歴に残さない） |

- `user-set.sh` は primary だけで動く。`scripts/journal-prune.sh` と同じく `ops.assert_primary` を各トランザクションで呼ぶ（確認済み: `journal-prune.sh` の DELETE のトランザクション）。
- 平文のパスワードは、どのクラウドにも、write journal にも、ログにも入らない（ハッシュだけが入る）。
- `user-set.sh` は `psql_admin`（管理者のロール）で直接書く。`PrimaryWriter` を通らないので、`AGENTS.md` §6 に 2 つ目の例外として書く（§8）。
- 無効化は削除ではなく `disabled = true`。書いた本の履歴の名前が残るように。
- `users` も複製されるので、primary が切り替わっても登録し直さない。変更はその時点の primary で行う。

### 4.3 パスワード

- 方式: `node:crypto` の `scrypt`（新しい依存なし）。ソルトは乱数（16 バイト）、ハッシュの中に N・r・p とソルトを入れる（例: `scrypt$N=16384$r=8$p=1$<salt>$<hash>`）。
- 初期値（提案。実装時に 1 回の計算時間を測る）: N=16384、r=8、p=1（Node の既定と同じ）。
- 長さ: 12 文字以上、128 文字以下。長すぎる入力は scrypt の負荷になるため上限を置く。
- 比較は `timingSafeEqual`。
- 存在しない利用者でも同じ計算を 1 回行う（ダミーのハッシュ）。応答の時間で利用者の有無が分からないようにする。

### 4.4 ログイン API（GraphQL の外）

| パス | メソッド | 入力 | 成功 | 失敗 |
| --- | --- | --- | --- | --- |
| `/auth/login` | POST | JSON `{email, password}` | 200、`user`（id、email、displayName）と Set-Cookie | 401 `INVALID_CREDENTIALS`（未登録・誤り・無効を区別しない） |
| `/auth/logout` | POST | なし | 204、Cookie を消す | — |
| `/auth/me` | GET | Cookie | 200、`user` | 401 `UNAUTHENTICATED` |

- `/api` を付けたパスでも同じ（既存の `stripApiPrefix` の仕組み）。
- 入力は `application/json` のみ、本文は 4 KB まで（提案）。
- GraphQL を通さないのは、パスワードが GraphQL のログや `write_journal`（mutation の引数を保存する）に入らないため。
- 確認済み: `X-Origin-Verify` の確認は `src/server.ts` でリクエストごとに行われ、GraphQL の実行より前。`/auth/*` もその後に置く。
- ログインは読み取りだけ（そのクラウドの `users`）。primary がなくても動く。
- ログインなしで届いてよいのは、ヘルスの経路（`/`、`/healthz`、`/readyz`）、`POST /auth/login`、`GET /auth/me`、`POST /auth/logout`。それ以外はすべてログインが要る（§4.6）。

### 4.5 セッション

| 項目 | 内容 |
| --- | --- |
| 形式 | 署名付き Cookie。サーバーに表は持たない |
| 中身 | 利用者の id と期限（8 時間）。HMAC-SHA256 で署名（鍵は `SESSION_SECRET`） |
| 鍵 | `SESSION_SECRET` は 3 クラウドで同じ値（クラウドを切り替えてもログインが続く）。32 バイト以上 |
| Cookie | 名前 `__Host-session`、`HttpOnly`、`Secure`、`SameSite=Strict`、`Path=/` |
| 無効化 | 利用者の `disabled` を、要求ごとにそのクラウドの DB から読んで確かめる。無効なら即座に 401 |
| ログアウト | Cookie を消すだけ。署名が正しい Cookie は期限まで有効（サーバーで取り消せない。§11） |
| 鍵の変更 | 全員が再ログインになる（運用の手順に書く） |

- 仮定: 無効化は、無効化の書き込みがそのクラウドに複製された後に効く。複製の遅れの大きさは未確認（PR で測る）。
- ローカル開発（http）: `Secure` の Cookie は、ブラウザが `http://localhost` を安全な文脈とみなす場合だけ届く（仮定: 利用するブラウザで確かめる）。Vite の開発サーバーで `/api` を転送すれば、画面と API が同じ `localhost` になる。
- `SameSite=Strict` は、利用者が見ている名前（`feweb.<domain>`）と API の入口が同じサイトになるので届く（確認済み: feat05 §16.2 の図）。

### 4.6 認可（2026-12-25 決定: 案 A）

- 決定: すべての GraphQL の操作（読み取りを含む）にログインが要る。`borrowerName`（人の名前）を匿名の利用者に見せない。規則が 1 つで単純なため。
- 退けた案 B: 読み取りは誰でも、書き込みはログインが要る、`borrowerName` は匿名に隠す。一覧を公開できるが、フィールドごとに隠す仕組みと、応答の形が 2 通りになるため採らない。
- 実装の場所: リゾルバーではなく、`/graphql` の処理の前に 1 か所で確かめる。Cookie が無効なら GraphQL のエラー形式で `UNAUTHENTICATED` を返す（HTTP 401）。
- 利用者への影響: ログインしていないと、どの画面を開いてもログイン画面が出る。作業中にセッションの期限が切れたら、ログイン画面へ戻す。入力中の内容は、できる限り画面に残して再ログイン後に戻す（§5.2）。
- 認証がある間は `/graphql` の GET を断り、POST だけ受け付ける（Cookie と JSON の規則を簡単にするため）。

### 4.7 SESSION_SECRET が未設定のとき

- `ORIGIN_VERIFY_TOKEN` と同じく、未設定なら認証を行わない（既存の方式に合わせる）。起動時にログで警告を出す。
- 危険: 設定を忘れると、API が誰でも書けるまま動く。cdktn は dev では警告、stg・prod では synth のエラーで止める（feat09）。
- 確認済み（参考）: 既存の `ORIGIN_VERIFY_TOKEN` は未設定で確認を省く（`src/config.ts`、`src/server.ts`）。

### 4.8 誰が何を変えたか（actor）

- `app.write_journal` に `actor uuid`（NULL 可）の列を足す（手で書く migration）。既存の行は NULL。
- `WriteMeta` に `actor` を足し、`PrimaryWriter` が journal に書く。すべての GraphQL の操作にログインが要るので、書き込みには必ず actor がある。
- 確認済み（不一致）: 冪等キーの再送は、同じキーで保存済みの結果を返す（`src/cluster.ts` の `replay` と `previous.result`、264 行目付近）。キーが同じ別の利用者の再送は、保存済みの本の内容を返してしまう。
- 決めたこと: 同じキーでも actor が違えば `IDEMPOTENCY_KEY_REUSED` にする（他人の結果を見せない）。`cluster.ts` の比べる部分の変更が要る。
- 画面に「最終更新者」は出さない（提案）。

### 4.9 CSRF と乱用

| 対策 | 内容 |
| --- | --- |
| SameSite | `Strict`（4.5） |
| 形式 | POST は `application/json` だけ受け付ける（フォームの送信を断る） |
| Origin | 書き込みと `/auth/*` で `Origin` を確かめる。許す値は設定で決める（§10: 同じホストとの比較は、入口が Host を変えるため使えない） |
| CORS | オフ（Yoga の `cors: false`。確認済み: 現在の `createYoga` に指定はない。既定の動きは仮定） |
| イントロスペクション | クラウドではオフ（現在は指定なし。新しい設定が要る。§10） |
| 深さ・別名 | ネストの深さ 10、同じ応答に出す別名 15 まで（提案）。依存を増やさず、Yoga のプラグインで検証規則を書く |
| 本文の大きさ | GraphQL は 100 KB まで（提案） |
| ログイン試行 | 下の 4.10 |

### 4.10 ログイン試行の制限

- 同じメールアドレスで 5 回失敗すると、15 分間ロックする（提案）。存在しないメールアドレスも数える（利用者の有無を分からせないため）。
- ロック中の応答は `429 LOCKED`（メッセージはメールアドレスの存在に関係しない）。
- 弱い点（はっきり書く）: メモリに持つので、コンテナごと・再起動で消える。3 クラウドはそれぞれ別に数えるので、3 倍まで試せる。Cloud Run は複数のインスタンスで別々に数える。
- WAF のレート制限は後の課題（FEATURE-PLAN ⑤、API-25 は費用のため保留）。
- メモリの上限を置く（件数の上限を超えたら古いものから消す。提案）。

## 5. エラーと画面の扱い

### 5.1 新しいコード

| コード | 出どころ | 意味 |
| --- | --- | --- |
| `UNAUTHENTICATED` | GraphQL（`/graphql`）と `/auth/me` | ログインしていない、期限切れ、無効な利用者 |
| `INVALID_CREDENTIALS` | `/auth/login` | メールアドレスかパスワードが違う、無効 |
| `LOCKED` | `/auth/login` | 試行の制限でロック中 |

既存のコード（README の「Errors」）も使う。

### 5.2 画面が扱うコード

| コード | 画面の動き |
| --- | --- |
| `UNAUTHENTICATED` | ログイン画面へ。入力中の内容は画面に残す（再ログイン後に戻す） |
| `VERSION_CONFLICT` | その本だけ読み直す。「他の人が更新しました」と表示し、利用者にやり直してもらう |
| `NOT_FOUND` | 「この本は削除されました」と表示し、一覧へ戻る |
| `BAD_USER_INPUT` | 入力欄の近くに表示（サーバーのメッセージを表示。例: 長すぎる） |
| `PRIMARY_UNAVAILABLE` | 「一時的に保存できません」。何も書かれていないので、同じ内容をもう一度送ってよい |
| `COMMIT_UNCONFIRMED` | 「保存されたか確認中」。同じ `idempotencyKey` で 1 回だけ自動で再送し、それでも不明なら利用者に任せる（保存済みかは一覧の再読み込みで確かめる） |
| `IDEMPOTENCY_KEY_REUSED` | 起きないはず（キーは本ごとに新しく作る）。出たら新しいキーで送り直す |
| `CONSTRAINT_VIOLATION`、`TOO_MANY_ROWS`、`QUERY_TIMEOUT` | 画面では使わない。出たら一般的なエラーを表示 |
| ネットワークの失敗、403、500 | 一般的なエラーを表示。書き込みはキーを残して再送できる |

- 読み取りは、そのクラウドの DB（複製の遅れがある）から行う。書き込みの直後は、返ってきた本の内容で画面を更新し、一覧を読み直さない。

## 6. 画面

画面は 4 つ。スマートフォンで使える 1 列の作り。ログインしていなければ、どの画面を開いてもログイン画面が出る（§4.6）。

### 6.1 ログイン

| 要素 | 操作 | 呼び出し | エラー |
| --- | --- | --- | --- |
| メールアドレス、パスワード（入力欄） | 入力 | — | — |
| ログイン | 送信 | `POST /api/auth/login` | `INVALID_CREDENTIALS`、`LOCKED` を文で表示 |

成功したら、戻り先（ハッシュ）の画面へ。`/auth/me` で起動時に確かめる。

### 6.2 本の一覧

| 要素 | 操作 | GraphQL | エラー |
| --- | --- | --- | --- |
| 検索欄と対象の選択（書名・著者） | 入力で絞り込み | `books(where: {title: {ilike: "%…%"}})`、著者なら `author` | §5 |
| 絞り込み（すべて・在庫・貸出中） | 切り替え | 在庫は `borrowerName: {isNull: true}`、貸出中は `isNull: false` | §5 |
| 延滞の印 | 表示のみ | — | — |
| 行ごとの削除 | 確認のあと削除 | `deleteBook(id, version)` | §5 |
| もっと見る | 次のページ | `limit` と `offset`（件数の合計はない） | §5 |
| 新規作成 | 画面を開く | — | — |

- `where` は AND だけなので、書名と著者を同時には探さず、対象を選ぶ形にする（API の変更なし。§10 の 4）。検索語の中の `%`・`_`・`\` は画面でエスケープする。
- 延滞の印: `borrowerName` があり、`dueOn` が今日より前。今日の日付は画面の時計（端末の時刻。提案）。
- 削除は確認のダイアログを出す。

### 6.3 本の作成・編集

| 要素 | 操作 | GraphQL | エラー |
| --- | --- | --- | --- |
| 書名（必須）、著者、ISBN、メモ | 入力 | `createBook` / `updateBook` | `BAD_USER_INPUT` |
| 貸出の欄（借り手、返却日） | 両方そろえて入力 | `updateBook` | 片方だけなら送らず、入力欄に文で表示 |
| 保存 | 送信 | `createBook`、`updateBook(id, version, input)` | §5 |
| 貸し出す | 借り手と返却日が両方あるときだけ有効 | `updateBook` で両方を設定 | `VERSION_CONFLICT` |
| 返却 | 貸出中のときだけ有効 | `updateBook` で両方を null | `VERSION_CONFLICT` |
| 延長 | 貸出中のときだけ。返却日を変える | `updateBook` で `dueOn` | `VERSION_CONFLICT` |

- 編集画面は開いたときの `version` を持つ。保存はその `version` で送る。
- 冪等キー: 送信ごとに UUID を作る。同じ送信を再送するときは同じキーを使う。内容を変えたら新しいキー。

### 6.4 共通の表示（フッター）

- 表示: ビルドしたコミット（短い形と完全な形）、Node.js のバージョン（`dist/version.json`）、提供しているクラウドと API のバージョン。
- クラウド名の出どころ: ビルドには入れない（同じビルドが 3 クラウドで動く）。画面が `GET /api/healthz` を呼び、応答の `cloud` と `version` を表示する。入口は同じクラウドの API へ転送するので、表示のクラウドは実際に応答したクラウド。
- 確認済み: `/healthz` は GET で、`X-Origin-Verify` の確認を免除される（`src/server.ts`）。応答は `{status, cloud, version}`（README「Endpoints」）。ログインは要らない（§4.4）。

## 7. フロントエンドの作り

| 項目 | 方針 | 理由 |
| --- | --- | --- |
| 言語・ビルド | React、Vite、TypeScript（strict） | 利用者の決定 |
| 通信 | `fetch` で GraphQL を直接呼ぶ（GraphQL のクライアントライブラリは使わない） | 依存を増やさない。API の形は小さい |
| 画面の切り替え | ハッシュ（`#/books`）。ルーターのライブラリは使わない | 3 つの静的配信先は SPA の戻し先（フォールバック）がない前提（feat05 §16 の経路。仮定） |
| テスト | Vitest + Testing Library | 既存は `node:test`（§10） |
| CSP | インラインのスクリプトとスタイルを使わない。`dangerouslySetInnerHTML` を使わない | 配信側で厳しい CSP を入れられるように（CSP のヘッダーは FEATURE-PLAN ⑤） |
| 秘密 | 秘密の値を入れない。`VITE_` の変数は公開される値だけ | ブラウザに出る値は誰でも読める |
| 開発 | Vite の開発サーバーで `/api` をローカルの compose の API へ転送 | 同じ名前で動かす |
| Node | `.nvmrc` の `22.24.0`（現在のまま） | 仮定: 最新の Vite が Node 22.24 で動くか未確認。FE-a で確かめ、だめなら上げる（要承認） |
| 依存 | 固定版、`package-lock.json` を入れる。CI で `npm audit --omit=dev --audit-level=high` を実行し、配信するコードの依存に high 以上があれば失敗にする | 依存は承認が要る（§8） |

- 新しい依存（承認が要る。想定）: 実行時 `react`、`react-dom`。開発時 `vite`、`@vitejs/plugin-react`、`typescript`、`@types/react`、`@types/react-dom`、`vitest`、`@testing-library/react`、`@testing-library/dom`、`jsdom`。
- 版は PR で決めて記録する。
- `dist/version.json` は残す。Vite のビルドで、`COMMIT_SHA` と Node のバージョンを書き出す小さな処理を入れる（置き換えの仕組みは使わない）。

### 7.1 脆弱性の検査（フロントエンドとバックエンド）

基準は同じ: `npm audit --omit=dev --audit-level=high`。本番で使う依存に high 以上があれば、配信・デプロイの前に止める。開発だけの依存は止めない。

| 対象 | 入れる場所 | 理由 |
| --- | --- | --- |
| バックエンド | `Dockerfile` のビルドの段階（`npm ci` の後） | 3 クラウドのパイプラインは同じ `Dockerfile` を使い、`npm test` もここで動く。1 か所で 3 クラウドに効き、パイプラインの定義は変えない |
| フロントエンド | 3 つのパイプラインの `npm ci` の後 | イメージを作らないため |
| バックエンドの OS の部分 | 今の設定のまま。ECR が push のときに検査する（確認済み: cdktn `src/config/backend/aws/cicd.ts` の `scanOnPush: true`） | 3 クラウドのイメージは同じ `Dockerfile` から作る。結果は ECR の画面で見る（デプロイは止めない） |

- 急ぎの修正を出せるように、バックエンドはビルドの引数 `AUDIT_LEVEL`（既定 `high`）で基準を変えられるようにする。フロントエンドは変数 1 つで同じことをする。
- 修正版がまだない脆弱性が公表されると、コードを変えていなくてもデプロイが止まる。そのときの判断と手順を両方の `docs/operations.md` に書く。
- 今の状態（2026-12-25 に確認）: バックエンドの `dev` は、この検査で失敗する。`graphql-yoga` 5.24.1 とその依存 `@graphql-tools/utils` に high が 2 件ある。写しで `npm audit fix` を試し、`graphql-yoga` 5.24.6 などへの更新で 0 件になり、型チェックと単体テスト 131 件が通った（`package.json` は変わらず、`package-lock.json` だけ）。開発だけの依存の critical 2 件も消え、moderate が 18 件残る。

## 8. ドキュメント（規則をそろえる）

フロントエンドは、今は `README.md` だけで、日本語だけ（§10 の 9）。バックエンドの規則（`AGENTS.md` が正、`CLAUDE.md` と `docs/ai/PROJECT_RULES.md` はそれを指す、人向けは英語 `*.md` と日本語 `*.ja.md` を同時に更新、AI 向けは英語のみ）に合わせる。

### 8.1 バックエンド（multicloud_api_apps）

| ファイル | 新規・変更 | 中身 |
| --- | --- | --- |
| `models/book.yaml` | 新規 | §3.1 |
| `migrations/0006_*.sql`（生成） | 新規 | 書籍の表 |
| `migrations/0007_create_users.sql` | 新規（手書き） | §4.1 |
| `migrations/0008_write_journal_actor.sql` | 新規（手書き） | actor の列 |
| `migrations/models.snapshot.json`、`generated/schema.graphql` | 変更（生成） | 書籍の分 |
| `src/auth/`（password.ts、session.ts、login.ts、limiter.ts） | 新規 | §4.3〜4.10 |
| `src/server.ts` | 変更 | `/auth/*`、`/graphql` の確認、`createYoga` の設定 |
| `src/config.ts`、`.env.sample` | 変更 | `SESSION_SECRET`、許す Origin（§10） |
| `src/cluster.ts` | 変更 | `WriteMeta.actor`、journal の actor、冪等キーの比べ方（§4.8） |
| `src/models/load.ts` | 変更 | `RESERVED_TABLES` に `users` |
| `src/hash-password.ts`、`package.json` | 新規・変更 | `npm run hash-password` |
| `scripts/user-set.sh` | 新規 | §4.2 |
| `Dockerfile`、`package-lock.json` | 変更 | 脆弱性の検査と依存の更新（§7.1） |
| `__tests__/` | 新規・変更 | 認証、試行の制限、冪等キー、書籍の規則 |
| `docs/books-app.md`、`docs/books-app.ja.md` | 新規 | 書籍の API の規則（フィールド、貸出の決め方、ログイン、エラー、例） |
| `docs/models.md`（.ja） | 変更 | `users` が `models/` の外にある理由 |
| `docs/architecture.md`（.ja） | 変更 | 認証、セッション、actor |
| `docs/operations.md`（.ja） | 変更 | 利用者の追加・無効化、`SESSION_SECRET` の変更、試行の制限 |
| `README.md`、`README.ja.md` | 変更 | 変数、エンドポイント、エラーコード |
| `AGENTS.md` | 変更 | §6 の 2 つ目の例外、§7 の構成 |

### 8.2 フロントエンド（multipleclouds-frontend-app）

| ファイル | 新規・変更 | 中身 |
| --- | --- | --- |
| `AGENTS.md` | 新規（英語） | 規則の正。バックエンドと同じ章立て |
| `CLAUDE.md`、`docs/ai/PROJECT_RULES.md` | 新規（英語） | `AGENTS.md` を指すだけ |
| `README.md`、`README.ja.md` | 変更（英語を新規、日本語は `.ja.md`） | 概要、ビルド、ブランチと環境 |
| `docs/architecture.md`（.ja） | 新規 | 画面の構成、API との関係 |
| `docs/getting-started.md`（.ja） | 新規 | ローカルの起動（API は compose）、テスト |
| `docs/operations.md`（.ja） | 新規 | 配信、監視、利用者の追加（管理者の手順へのリンク） |
| `docs/screens.md`（.ja） | 新規 | §6 の表 |
| 書籍の API | リンクだけ | `docs/books-app.md` を参照し、重複させない |
| `package.json`、`package-lock.json` | 変更 | 依存（承認後） |
| `vite.config.ts`、`tsconfig*.json`、`index.html`（ルート）、`src/*.tsx` | 新規・変更 | 既存の `src/` の構成を変える（§10） |
| `scripts/build.mjs`、`test/build.test.mjs` | 削除（承認後） | Vite に置き換え |
| `buildspec.yml`、`cloudbuild.yaml`、`azure-pipelines.yml` | 変更（承認後） | `npm audit` の段階（CI/CD の変更は承認が要る） |

フロントエンドの文書は、API の規則を書かずに `docs/books-app.md` へリンクする。

## 9. 作業の順番（PR）

| 順 | リポジトリ | 内容 | 試験 |
| --- | --- | --- | --- |
| 0 | バックエンド（最初） | 依存の更新（今ある high の解消）と脆弱性の検査（§7.1）、文書 | 型チェック、単体テスト、イメージのビルド |
| 1 | バックエンド a | 書籍の model、生成、テスト | 単体テスト、ローカル compose で CRUD と貸出 |
| 2 | バックエンド b | users、ログイン、セッション、actor、GraphQL の認可 | 単体テスト、ローカル compose でログイン、無効化、primary の切り替え中のログイン |
| 3 | バックエンド c | 乱用対策（深さ・別名・イントロスペクション・Origin・試行の制限） | 単体テスト、ローカル compose |
| 4 | cdktn | `SESSION_SECRET` を 3 クラウドの API に渡す（feat09） | cdktn のテスト。dev での確認は ④ |
| 5 | フロントエンド a | ツール、文書、規則（画面はまだ作らない） | ビルドと `npm audit` |
| 6 | フロントエンド b | 画面（§6） | 単体テスト、ローカルの compose と Vite の転送で通し操作 |

- 単体テスト: 認証（パスワード、Cookie、無効化、試行の制限）、冪等キーの actor、貸出の規則（画面側）。
- ローカル compose: 3 ノードで、ログイン中に primary を切り替えても操作が続くこと（切り替えの前後で Cookie を変えない）。
- 確かめられるのは ④（dev の 3 クラウド）だけ: 複製の遅れによる無効化の遅さ、入口の経由でのログイン、`__Host-` の Cookie が 3 クラウドで届くこと、WAF_v2 の付け方（feat09）。

## 10. コードとの不一致・要確認

実装の前に知っておく点。「案」は §11 で決めた形にそろえた。

| # | 箇所 | 内容 | 案 |
| --- | --- | --- | --- |
| 1 | `src/models/load.ts:34` | `RESERVED_TABLES` は `write_journal` だけ。`users` という名前のモデルを後から作ると衝突する | `users` を足す（1 行。承認） |
| 2 | `scripts/api-role-setup.sh:31` | API のロールに `app` の全テーブルの書き込みを与える。`users` も書き換えられる | `users` の UPDATE・INSERT・DELETE を外す（スクリプトの変更。承認） |
| 3 | `src/models/ddl.ts:113` | 列どうしの `CHECK` は作れない。借り手と返却日の組み合わせを DB で守れない | 画面で守る |
| 4 | `docs/models.md`（「where」の説明）、`src/data/repository.ts:112` | `where` の条件は AND だけ。書名と著者の OR 検索はできない | 検索の対象を選ぶ（§6.2） |
| 5 | `src/cluster.ts:264`、`migrations/0003_write_journal.sql:28` | 同じ冪等キーの再送は、別の利用者でも保存済みの結果を返す。キーは全体で一意 | actor が違えば拒否（§4.8。承認） |
| 6 | `src/cluster.ts:271` | `write_journal` の `args` に借り手の名前と返却日が入り、30 日間、3 クラウドに複製される | サンプルでは架空の名前だけを使う（§11） |
| 7 | `src/server.ts`（`createYoga`） | `cors` と `introspection` の指定がない。既定の動きは未確認。`GRAPHIQL_ENABLED` は GraphiQL だけを切り替える | `cors: false` と、イントロスペクションの新しい設定（承認） |
| 8 | §4.9 の Origin | 入口は Host を変えるので（確認済み: feat05 §16.3 の「Host 以外のヘッダーを転送」）、API が見る Host と利用者の Origin が一致しない。Host との比べ方は使えない | 許す Origin を設定に持つ（`ALLOWED_ORIGIN`。承認） |
| 9 | フロントエンド `README.md:1` | 日本語だけ。規則は英語の `README.md` と `README.ja.md` | 英語版を書き、日本語は `README.ja.md` へ |
| 10 | フロントエンド `package.json`、`.nvmrc` | Node は 22.24.0。バックエンドは 24（`mise.toml`、`engines >=24.0`）。Vite の対応は未確認 | FE-a で確かめる |
| 11 | フロントエンド `scripts/build.mjs`、`src/app.js:3` | `__COMMIT_SHA__` を置き換える仕組み。Vite のビルドでは別の方法が要る。3 つのパイプラインの中身も変わる | 承認を得て置き換える |
| 12 | フロントエンド `src/index.html`、`test/build.test.mjs` | Vite はルートの `index.html` を使う。テストは `node:test`（Vitest に変わる） | 構成の変更（承認） |
| 13 | フロントエンド | `AGENTS.md`、`CLAUDE.md`、`docs/ai/` がない | §8.2 で新規作成 |
| 14 | `src/server.ts` の `/graphql` | GET でも GraphQL を実行できる（Yoga の既定。仮定） | 認証のあとは POST だけ（§4.6） |

## 11. 設計で決めたこと・作らないもの

作らないもの: 冊数、予約、棚卸、貸出履歴、督促メール、役割の区分、自己登録、パスワードの再設定メール、サーバーでのセッションの取り消し。

設計で決めたこと（この設計書の確認のときに、異論があれば変える）:

| 項目 | 決めたこと |
| --- | --- |
| 借り手と返却日の組み合わせ | 画面で両方そろえる。DB の制約は足さない |
| 検索 | 書名か著者を選んで探す |
| 別の利用者の同じ冪等キー | 拒否する |
| 変更履歴に残る借り手の名前 | 今の 30 日のまま。実在の人の名前を入れない |
| パスワードの長さ | 12 文字以上 |
| 盗まれた Cookie | 期限（8 時間）まで有効なことを許容する。急ぐときは利用者の無効化か `SESSION_SECRET` の変更 |
| ログイン試行の制限 | コンテナのメモリで数える。WAF の回数制限は FEATURE-PLAN の ⑤ |
| `SESSION_SECRET` が空のとき | cdktn は dev で警告、stg・prod でエラー |
| `npm audit` | フロントエンド・バックエンドとも、本番で使う依存に high 以上があれば失敗（§7.1） |
| Node | 22.24.0 のまま。Vite が対応しなければ相談する |
| GraphQL の GET | 認証があるときは断る |

利用者の承認が要ること: 新しい依存（§7）、バックエンドの API・データモデル・認証・スクリプトの変更（§8.1）、フロントエンドの 3 つのパイプラインの変更（§8.2）。

## 12. 確認の事実と仮定（まとめ）

- 確認済み: 3 節の型と演算子、`version` の比べ方、`CHECK` の範囲、AND の検索、`api-role-setup.sh` の権限、`write_journal` の列と索引、`RESERVED_TABLES`、フロントエンドの現在の構成（`README.md` のみ日本語、`scripts/build.mjs`、`node:test`）。
- 仮定（PR で確かめる）: `users` が `npm run generate` で無視されること、`Secure` の Cookie が `localhost` で届くこと、無効化の複製の遅れ、Vite と Node 22.24.0 の対応、GET の GraphQL の既定、Yoga の既定の CORS。
- 本文に秘密、アカウント ID、IP アドレス、メールアドレスは書かない。
