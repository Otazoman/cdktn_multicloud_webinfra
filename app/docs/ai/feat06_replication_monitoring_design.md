# FEAT-06: レプリケーションの監視（API-20a）の設計

- 状態: 設計（2026-12-05 決定）。実装は未着手。
- 関連: アプリの `docs/ai/FEATURE-PLAN.md` の API-20a（§3.1）。レプリケーションの仕組みは `docs/architecture.md`。

## 1. 目的と現状

- 目的: 3 ノード（aws・google・azure）の論理レプリケーションが止まったとき、または遅れて WAL がたまり続けるとき、人が気づけるようにする。
- 構成: 3 ノードの全対全の論理レプリケーション。スロットは `mc_sub_<publisher>_to_<subscriber>`。
- 今の状態:
  - レプリケーションが止まっても、何も鳴らない。
  - 確認待ちのタイムアウト（`COMMIT_UNCONFIRMED`）は、クライアントに返すだけでログに出ない。
  - `/readyz` は自クラウドの DB だけを見る。
  - 間接的には、日次の削除ジョブが失敗したときだけ鳴る。
- `max_slot_wal_keep_size` は、どのクラウドでも未設定（既定 -1 = 上限なし）。相手が止まると、送り元の WAL がたまり続ける。設定できるかは 3 クラウドとも未確認（構築で確かめる）。
- 状態を見る SQL は、既にアプリの `scripts/replication-status.sh` にある。管理者で実行する。次を見る:
  - `pg_stat_subscription`（受信の状態と `latest_end_time`）
  - `pg_replication_slots` の `pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)`（スロットの WAL のたまり）
  - `pg_stat_subscription_stats`（エラーの回数）

## 2. 方針（案 C = 標準のメトリクス ＋ 定期チェックのジョブ）

監視は 2 つを組み合わせる。

- B: 各クラウドの標準のメトリクスでアラームを作る（§3）。
- A: 定期チェックのジョブで、レプリケーションの状態を SQL で見る（§4）。

| 検知すること | どこで | 理由 |
|---|---|---|
| スロットの WAL のたまり・ディスクの使用量 | B（標準メトリクス）。Google は A | Azure と AWS は標準のメトリクスがある。Google はスロット用のメトリクスがない |
| サブスクリプションの停止・無効・エラー、受信の途絶 | A | 標準メトリクスでは 3 クラウドとも取れない |
| 使えなくなったスロット（`wal_status = lost`） | A | 標準メトリクスでは取れない |

## 3. B: 標準のメトリクスのアラーム（cdktn）

閾値は、すべて仮の値（§5 の設定で変えられる）。最初の構築で実測して見直す。

**Azure**

| メトリクス | 条件（仮の値） | 備考 |
|---|---|---|
| `Max Logical Replication Lag`（`logical_replication_delay_in_bytes`。論理スロットが対象。既定で有効） | > 1 GiB | — |
| `storage_percent` | > 80% | 95% または空き 5 GiB 未満で読み取り専用になる |

- ストレージの自動拡張（storage autogrow）を有効にする（2026-12-05 決定。費用が増える）。
- WAL が原因のときは拡張されない。

**AWS（Aurora）**

| メトリクス | 条件（仮の値） | 備考 |
|---|---|---|
| `TransactionLogsDiskUsage` | > 1 GiB | `ReplicationSlotDiskUsage` も候補 |

- ストレージは自動で増える。止まらないが、費用が増える。
- `OldestReplicationSlotLag` が論理スロットを含むかは未確認（構築で確かめる）。

**Google（Cloud SQL）**

| メトリクス | 条件（仮の値） | 備考 |
|---|---|---|
| `cloudsql.googleapis.com/database/disk/utilization` | > 0.8 | スロット用のメトリクスはない（A で見る） |

- ストレージの自動増加は既定で有効。上限はない。

## 4. A: 定期チェックのジョブ（アプリ ＋ cdktn）

**作り**

- 削除ジョブと同じ型にする。削除ジョブは、アプリの `src/prune.ts`、cdktn の `app/config/apicontainer.ts` の journalPrune 設定、各クラウドのスケジュール実行で動く。
- 実行するもの: API のイメージ、各クラウドのスケジューラー、5 分ごと。
- 各クラウドのジョブは、自クラウドの DB だけを見る。
- 1 クラウドが丸ごと止まっても、他の 2 クラウドからは、そのクラウドのスロットのたまり・受信の途絶として見える。

**確認すること**

閾値（1 GiB・15 分）は仮の値（§5 の設定で変えられる）。

1. 自分が送り元のスロット:
   - たまりが 1 GiB を超える（仮の値）。
   - `active = false` が続く。
   - `wal_status = lost`。
2. 自分が受け手のサブスクリプション:
   - `subenabled = false`。
   - 受信のワーカーがない。
   - `latest_end_time` が 15 分（仮の値）より古い。
   - `apply_error_count`・`sync_error_count` が前回より増えた。

**注意**

- 書き込みがないときに `latest_end_time` が更新されるかは未確認（構築で確かめる）。確かめるまで、この条件は外すか、長めにする。
- エラーの回数が増えたかを見るには、前回の値が要る。保存先は実装時に決める（例: `ops` のテーブル）。

**結果**

- 異常があれば、`Replication check failed: <内容>` をログに出し、終了コード 1 にする。
- 各クラウドで、この文言に対するログのアラートを 1 つ作る（名前: `replication-check-failed`）。
- 正常なら、1 行の要約を出す。

**権限**

- `ops` に、所有者（管理者）の権限で動く関数（例: `ops.replication_health()`、SECURITY DEFINER）を作る。ジョブは `app_api` でその関数を呼ぶ。
- `ops.wait_for_peers` と同じ方式。
- 管理者がこれらのビューを読めることは、`scripts/replication-status.sh` で確認済み。
- `pg_monitor` の付与が各マネージド DB でできるかは未確認（構築で確かめる）。そのため、それに頼らない。

**段階**

- 削除ジョブと同じく、構築の段階 3 から作る。

**費用**

- 5 分ごとに 3 クラウドで起動する。月数ドルの見込み（未実測）。

**注意（AWS）**

- AWS では、ジョブのログが API と同じロググループ（`/aws/ecs/api-service`）に出る。そのため、ログに `failed` を含むと `api-errors` も鳴る（削除ジョブと同じ）。
- 文言で避けるかは、実装時に決める。

## 5. 閾値の設定

- 閾値と間隔は、cdktn の設定ファイルで定義する。新しく `app/config/replicationmonitoring.ts` を作る（設定はデータだけ。既存の config と同じ）。
- 共通の値を 1 か所に書き、必要ならクラウドごとに上書きできる。環境ごと（dev・stg・prod）は `byEnv` で変えられる（`app/config/environment.ts`）。

| 項目 | 使う場所 | 初期値（仮） |
|---|---|---|
| スロットの WAL のたまり（バイト） | B のアラーム（Azure `Max Logical Replication Lag`、AWS `TransactionLogsDiskUsage`）と A のチェック | 1 GiB |
| ディスクの使用率 | B のアラーム（Azure `storage_percent`、Google `disk/utilization`） | 80% |
| 受信が止まっている時間（分） | A のチェック（`latest_end_time`） | 15 分（未確認の間は無効にできる） |
| チェックの間隔 | A のスケジュール | 5 分 |
| チェックを作るか | A | 有効（段階 3 から） |

- 渡し方:
  - B: cdktn が、この設定からアラームを作る。
  - A: cdktn が、この設定を環境変数でジョブに渡す（削除ジョブの `journalPrune.retentionDays` → `JOURNAL_RETENTION_DAYS` と同じ方式）。
  - アプリには閾値を書かない。アプリ側は、環境変数がないときの既定値だけ持つ。使う変数名は実装時に決める（例: `REPLICATION_MAX_SLOT_WAL_BYTES`、`REPLICATION_MAX_RECEIVE_DELAY_MINUTES`）。

## 6. 決定事項

| 2026-12-05 に決めたこと | 内容 |
|---|---|
| 方針 | 案 C（標準のメトリクス ＋ 定期チェックのジョブ）で進める |
| Azure のストレージ | 自動拡張を有効にする（費用が増える） |
| 閾値 | 仮の値で始める。最初の構築で実測して見直す |
| 閾値の定義 | cdktn の設定ファイル（`app/config/replicationmonitoring.ts`）で定義する。ジョブには環境変数で渡す |
| 設計書の置き場所 | cdktn（`app/docs/ai/`）に置く |

## 7. 未確認・構築で確かめること

- `OldestReplicationSlotLag` が論理スロットを含むか（AWS）。
- 3 クラウドで `max_slot_wal_keep_size` を設定できるか。
- `latest_end_time` が、書き込みがないときに更新されるか。
- 閾値（1 GiB・80%・15 分など）が妥当か。
- チェックジョブの費用（見込みは月数ドル。未実測）。
- `pg_monitor` を各マネージド DB で付与できるか。
- Azure の自動拡張の発動条件。Microsoft のドキュメントの中で、10% / 64 GiB と 20% の記載が食い違っている。どちらが正しいかは未確認。

## 8. 実装の分担（見込み）

**アプリ（`multicloud_api_apps`）**

- `ops.replication_health()` のマイグレーション。
- チェックのエントリポイント（例: `src/replication-check.ts`）。
- 閾値を環境変数から読む。
- テスト。
- 手順書。

**cdktn（`cdktn_multicloud_webinfra`）**

- 閾値の設定ファイル（`app/config/replicationmonitoring.ts`）。
- 標準メトリクスのアラーム（3 クラウド）。
- チェックジョブとスケジュール（3 クラウド）。
- ログのアラート（`replication-check-failed`）。
- Azure の自動拡張。
- テスト。
- 手順書。
