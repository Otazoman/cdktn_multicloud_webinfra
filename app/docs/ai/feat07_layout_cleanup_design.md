# FEAT-07: 設定とディレクトリ構成の整理の設計

- 状態: 設計中（初版 2026-12-06。方針はユーザーが 2026-12-06 に決定）。コードは未変更。
- 関連: `AGENTS.md` §6（層の構成）・§7（ディレクトリ構成）・§8（設定ルール）。PR #7 で分けた `base/` `backend/` `frontend/` `shared/` と `config/{base,shared,backend,frontend}` の後始末。
- 前提の注意: AGENTS.md §7 と §6 は、今の構成（`base/` `backend/` `frontend/` が app 直下）を前提にしている。PR-b で構成を変えるときは、§6・§7 と `docs/` を同時に直す。

## 1. 背景と問題

PR #7 で、コードを `base/` `backend/` `frontend/` `shared/` に、設定を `config/{base,shared,backend,frontend}` に分けた。次の問題が残っている。

1. **config/ にロジックが残る**
   - `config/base/parentdns.ts` と `config/buildstage.ts`: state ファイル（`state/<env>/parent-dns.json`・`build-stage.json`）を読み、検証している（`parentdns.ts:38`、`buildstage.ts:27`）。
   - `config/shared/apicontainer.ts:16`: 読み込み時に `buildStage()` を呼ぶ。
   - `config/backend/replicationmonitoring.ts:44`: 読み込み時に `buildStage() >= 3` を評価する。ユーザーの一覧にはないが、同じ問題。
   - 環境変数のカンマ区切り分割が 3 か所に重複: `config/shared/notifications.ts:11`、`config/frontend/notifications.ts:15`、`config/backend/azure/secrets.ts:36`。
2. **バックエンドにクラウド横断の設定の入口がない**
   - フロントエンドには `config/frontend/sites.ts` がある。バックエンドには同等のものがない。
   - CI/CD 設定が 3 か所に分散: `config/backend/cicd.ts`、`config/backend/<cloud>/cicd...`（AWS は `aws/cicd/cicdsettings.ts`、Google は `google/cicdsettings.ts`）、`config/shared/azure/cicd.ts`。
3. **フロントエンドの有効・無効を `commonsettings.ts` で制御できない**
   - 今は静的サイトごとの `build` だけ。無効なクラウドに `build: true` のサイトがあったときの扱いが、バックエンドと揃っていない。
4. **app 直下の混在と、スタックの分散**
   - app 直下に、コードのフォルダ（`base` `backend` `frontend` `shared` `constructs` `providers` `utils` `stacks` `config` `__tests__`）と非コードのフォルダ（`assets` `docs` `scripts` `sslcerts` `.clinerules`）が並ぶ。
   - スタック定義（`stacks/*.ts`）と組み立て（`base/` `backend/` `frontend/`）が別の場所にある。
5. **barrel の参照が追いにくい**
   - `config/backend/<cloud>/<cloud>settings.ts`（`awssettings.ts`・`azuresettings.ts`・`googlesettings.ts`）が設定を再エクスポートしている。どこで定義されたかが分かりにくい。
6. **テストがフラット**
   - `__tests__/` 直下に 22 ファイル。

### 1.1 実測（2026-12-06、worktree `docs/feat07-layout-plan`）

- 相対 import の行は 775 行（184 ファイル）。PR-b で書き換える件数は、移動したファイルの import と、移動先を指す import の合計。正確な件数は PR-b の中で数える。
- app 直下の `pubkey/` `authfiles/` `state/` は、この worktree には存在しない（Git 管理外か、利用者のローカルにだけある）。§4 の表には入れたが、実際の場所は利用者に確認する。
- `.clinerules/` は、ユーザーの一覧にない非コードのフォルダ。据え置きとする（§4）。
- `cdktf.json` の `app` は `npx ts-node app.ts`。`jest.config.js` は `setupFiles: ["<rootDir>/setup.js"]` を使い、`testMatch` は指定していない（jest の既定値は `__tests__` 配下の全ファイルを対象にするため、サブフォルダ化しても見つかる。PR-b で確認）。

## 2. 参考にした指針

- AWS CDK best practices: https://docs.aws.amazon.com/cdk/v2/guide/best-practices.html
  - constructs でリソースをモデル化し、stacks でデプロイする。
  - 設定は上位で読み、props で渡す。
  - synth は副作用なし。
- Google Cloud Terraform best practices（root modules）: https://docs.cloud.google.com/docs/terraform/best-practices/root-modules
- Terraform style guide: https://developer.hashicorp.com/terraform/language/style

これらは、今の方針（スタックで組み立て、設定は値として読む）と整合する。ただし、この repo の構成をそのまま当てはめることはしない。

## 3. 決定事項

| 項目 | 決定 | 理由 |
|---|---|---|
| 全体の構造 | 案 A の軽量版: `src/` にコードを集約し、`src/stacks/<stack>/` にスタック定義と組み立てを置く | 組み立ての場所を 1 か所にする。constructs と config は共有のまま、移動量を抑える |
| ファイル名 | 今の多数派（小文字の単語の連結）に揃える。ただし今回は改名しない | 改名は差分を増やす。次の段階で扱う（§7） |
| フロントエンドの有効・無効 | `commonsettings.ts` の `CloudFeatures` に `frontend` を追加する。`isFeatureEnabled(cloud, "frontend")` が真で、かつサイトの `build: true` のときだけ作る | バックエンドと同じ判定にする |
| 無効なクラウドに `build: true` のサイトがあるとき | synth 時に警告する。作らないだけで、エラーにしない | バックエンドと同じ扱い |
| config の中身 | 値・型・定数・`byEnv` だけ | AGENTS.md §8 に合わせる |
| state の読み込み | `src/loaders/`。関数を呼んだときに読む（読み込み時の副作用なし） | 設定の読み込みで副作用を起こさない |
| 環境変数のリスト分割 | `src/utils/env.ts` に 1 つだけ置く | 3 か所の重複をなくす |
| barrel | 廃止し、定義元を直接 import する | 参照元を追いやすくする |
| バックエンドのクラウド横断設定 | `config/backend/` に入口を作り、CI/CD 設定をそこと `backend/<cloud>/` 側にまとめる | フロントエンドの `sites.ts` と同じ形にする。具体的なファイル名は PR-a で提案する |
| テスト | `__tests__/{base,backend,frontend,config,...}/` に分ける | 22 ファイルのフラット配置を解消する |
| 利用者のローカル設定ファイル | パスが変わる。利用者が自分で書き換える（了承済み） | — |

### 3.1 比較した案

| 案 | 内容 | 利点 | 欠点 | 採否 |
|---|---|---|---|---|
| A（フル） | `src/` に集約し、スタックごとに `config/` と `constructs/` も分ける | 構造が最も明確 | 移動と import 書き換えが最も多い。利用者のローカル設定のパス変更も多い。constructs をスタック別に分けると共有の部品の扱いが難しくなる | 不採用（軽量版を採る） |
| B（層優先のまま整理） | 今の `base/` `backend/` `frontend/` `shared/` を維持し、config のロジックだけ移す | 変更が最小 | app 直下の混在と、`stacks/` と組み立ての分散が残る | 不採用（問題 4 が残る） |
| C（クラウド優先） | `backend/` と `frontend/` を、クラウド単位（`aws/` `azure/` `google/`）にまとめる | クラウドの追加が 1 か所で済む | AGENTS.md §6 の層構造と衝突する。VPN やクラウド横断のモジュールの置き場所がなくなる。承認の範囲が大きい | 不採用 |
| 軽量版 A（採用） | `src/` に集約し、`src/stacks/<stack>/` にスタック定義と組み立てを置く。constructs・config・shared は共有のまま | 組み立ての場所が 1 か所になり、移動量は中程度 | 2 段階の移行が必要（§5） | 採用 |

## 4. 目標の構造

```text
app/
  app.ts                 入口（据え置き。cdktf.json の app コマンドと jest 設定の確認が必要）
  src/
    stacks/
      base/              BaseStack.ts ＋ 公開ゾーン作成（今の base/）
      backend/           MultiCloudBackendStack.ts ＋ clouds/<cloud>/, vpn/,
                         privatezone/, vpnResources.ts, privateZoneResources.ts（今の backend/）
      frontend/          FrontendStack.ts ＋ <cloud>/, publicName.ts, monitoring.ts（今の frontend/）
    shared/              今の shared/
    constructs/          今の constructs/
    config/              値・型・定数・byEnv のみ
    loaders/             state ファイルの読み込み・検証（関数呼び出し時に読む）
    providers/           今の providers/
    utils/               今の utils/ ＋ env.ts
  __tests__/<area>/
  scripts/ docs/ assets/ sslcerts/ .clinerules/ pubkey/ authfiles/ state/
                         非コード。据え置き（pubkey/ authfiles/ state/ は §1.1 の注意）
```

### 4.1 依存の規則

- `stacks/*` は、`shared/`・`constructs/`・`config/`・`loaders/`・`providers/`・`utils/` を import してよい。
- `stacks/frontend` と `stacks/base` は、`stacks/backend` を import しない。
- `config/` は、`config/` と型だけを import する。
- `loaders/` は、`config/` を import してよい。
- `constructs/` の規則は今のまま（AGENTS.md §6.3）。

### 4.2 移動の対応表

#### コードのフォルダ

| 今の場所 | 新しい場所 | 備考 |
|---|---|---|
| `stacks/BaseStack.ts` | `src/stacks/base/BaseStack.ts` | |
| `stacks/MultiCloudBackendStack.ts` | `src/stacks/backend/MultiCloudBackendStack.ts` | |
| `stacks/FrontendStack.ts` | `src/stacks/frontend/FrontendStack.ts` | |
| `base/publicZoneResources.ts` | `src/stacks/base/publicZoneResources.ts` | |
| `base/publicZones/*.ts` | `src/stacks/base/publicZones/*.ts` | |
| `backend/clouds/**` | `src/stacks/backend/clouds/**` | |
| `backend/vpn/**`, `backend/vpnResources.ts` | `src/stacks/backend/vpn/**`, `src/stacks/backend/vpnResources.ts` | |
| `backend/privatezone/**`, `backend/privateZoneResources.ts` | `src/stacks/backend/privatezone/**`, `src/stacks/backend/privateZoneResources.ts` | |
| `frontend/{aws,azure,google}/staticsites.ts` | `src/stacks/frontend/<cloud>/staticsites.ts` | |
| `frontend/publicName.ts`, `frontend/monitoring.ts` | `src/stacks/frontend/publicName.ts`, `src/stacks/frontend/monitoring.ts` | |
| `shared/` | `src/shared/` | |
| `constructs/` | `src/constructs/` | |
| `providers/` | `src/providers/` | |
| `utils/` | `src/utils/` | `env.ts` を追加 |
| `__tests__/*.test.ts` | `__tests__/<area>/*.test.ts` | 区分（area）の割り当ては PR-b で決める |
| `app.ts` | `app.ts`（据え置き） | |

#### config のロジック

| 今の場所 | 新しい場所 | 備考 |
|---|---|---|
| `config/base/parentdns.ts` の読み込み・検証 | `src/loaders/parentdns.ts` | ファイル名の定数（`parent-dns.json`）は `src/config/` に残す（PR-a） |
| `config/buildstage.ts` の `buildStage()` と state の読み込み | `src/loaders/buildstage.ts` | 状態ファイル名の定数は `src/config/` に残す（PR-a） |
| `config/shared/apicontainer.ts:16` の読み込み時の `buildStage()` 呼び出し | 呼び出しを、使う側（`stacks/backend` など）へ移す | PR-a |
| `config/backend/replicationmonitoring.ts:44` の `buildStage()` 呼び出し | 同上 | 一覧にない追加の検出（PR-a） |
| `config/shared/notifications.ts`、`config/frontend/notifications.ts`、`config/backend/azure/secrets.ts` のカンマ区切り分割 | `src/utils/env.ts`（1 関数） | PR-a |
| `config/backend/cicd.ts`、`config/backend/aws/cicd/cicdsettings.ts`、`config/backend/google/cicdsettings.ts`、`config/shared/azure/cicd.ts` | `config/backend/` の入口と `config/backend/<cloud>/` に集約 | 具体的なファイル名は PR-a で提案 |
| `config/backend/<cloud>/<cloud>settings.ts`（barrel） | 廃止。参照元は定義元を直接 import | PR-b |
| `config/` の残り（値のみ） | `src/config/` | 中身は PR-b で移動 |

## 5. 進め方

### PR-a: 動きの整理（構造は変えない）

- `loaders/` への切り出し（parentdns・buildstage）。読み込み時の `buildStage()` 呼び出しをなくす。
- `utils/env.ts` の追加（3 か所の分割を置き換える）。
- frontend フラグの追加と、無効なクラウドに `build: true` があるときの synth 警告。
- バックエンドのクラウド横断設定の入口（`config/backend/`）と CI/CD 設定の集約。
- **frontend フラグの既定値（決定 2026-12-06）**: `true`（3 クラウドとも）。利用者がフロントエンドを構築できる状態にしておくため。今は全サイトが `build: false` なので synth は変わらない。
- 既定値では synth が変わらない見込み（全サイトが `build: false`）。差が出た場合は理由を記録する。

### PR-b: 構造の整理

- `src/` への移動、`stacks/<stack>/` への統合、barrel の廃止、`__tests__/` のサブフォルダ化。
- AGENTS.md・README・docs の更新（§6・§7 を含む）。

### 各 PR の確認

- `tsc` が通る。
- jest を全件通す（テストを無効化・変更して通すことはしない）。
- `base` `backend` `frontend` の 3 スタックの synth が、main と byte 一致する。PR-a でフラグを足した場合は一致するはず。差があれば理由を記録する。
- DB パラメータファイルの読み込みテストが残っていること（§6）。
- `scripts/dev/synth-matrix.ts` は、既定が backend のみのため、stack を指定して比較する。
- `cdktn synth`・`deploy`・`destroy` は利用者が実行する（AGENTS.md §14）。

## 6. 影響

- import の書き換え: PR-b で約 400〜500 か所と見積もる（§1.1 の 775 行が全体の上限の目安）。PR-b の中で実測して記載する。
- 設定ファイル:
  - `cdktf.json`: `app` は `app.ts` のまま。PR-b で確認する。
  - `jest.config.js`: `setupFiles` は `setup.js` のまま。`__tests__/` のサブフォルダ化で対象が変わらないことを確認する。
  - `tsconfig.json`: `include` と `paths` を PR-b で確認する（今は未確認）。
- docs と AGENTS.md の該当節: AGENTS.md §6・§7、`docs/configuration/`、`docs/operations.md`（スタック id の参照）、README（ディレクトリ説明）。
- 利用者のローカル設定ファイル: パスが変わる。利用者が自分で書き換える（了承済み）。
- 文字列パスで読む DB パラメータファイル 3 件の更新:
  - `config/backend/aws/aurorards/aurorards.ts:44`: `"config/backend/aws/aurorards/aurora-postgres-cluster-parameters.ts"` のような文字列。
  - `config/backend/azure/azuredatabase/databases.ts`
  - `config/backend/google/cloudsql/cloudsql.ts`
  - いずれも移動先のパスに直す。読み込みテスト（`__tests__/parameter-files.test.ts`）で確認する。

## 7. 保留・次の段階

- ファイル名の統一（今回は対象外）:
  - `addressPlan.ts`、`devops_acr_config.ts`、`vpnResources.ts`、`privateZoneResources.ts`。
  - `scripts/dev/synth-matrix.ts` と `scripts/dev/synthMatrix.ts` の重複。
- constructs の並び（種類 → クラウド）は据え置く。
- その他（PR-b の後に、必要なら別の設計書で扱う）。

## 8. 未確認

- Google TypeScript style guide のファイル名規約（未確認）。今のファイル名の多数派の根拠として使う前に、確認が必要。
- `tsconfig.json` の `include`・`paths`（PR-b で確認）。
- `pubkey/` `authfiles/` `state/` の実際の場所（§1.1）。
- cdktn 0.25.1 で複数スタックを deploy・destroy する順番（feat05 §15.1 で未確認のまま）。

## 9. PR-a 実装メモ（2026-12-06）

- ブランチ `feature/feat07-pr-a-config-cleanup`。コミット 1〜4 を実装した。コミット 5（dev の例のサイトを構築する）は保留（9.3）。
- コミット:
  - `8a12d25` refactor: move state-file loading out of config into loaders/
  - `70fb8d2` refactor: add utils/env.ts for comma-separated env lists
  - `5fb1d95` refactor: add backend cross-cloud settings entry and gather CI/CD settings
  - `066ea29` feat(frontend): global frontend switch in commonsettings

### 9.1 設計上の判断

- **読み込み時の `buildStage()` の削除（コミット 1）**: 段階で決まる設定（`apiContainerConfig.azureSecretReady`・`readinessProbe`・`journalPrune.enabled`、`replicationMonitoringConfig.job.enabled`）は、段階を受け取る関数にした（例: `readinessProbe(stage)`）。呼び出し側は `buildStage()` を渡す。名前は変えていない。名前を変えると設定の構造の変更（AGENTS.md §4）になり、docs の表も直す必要があるため。ALB のヘルスチェックのパスは `config/shared/aws/alb.ts` では決めず、`backend/clouds/aws/container.ts` で段階 3 から `/readyz` にする。
- **`azurePrivateIp`**: 設定には環境変数の値だけを置き、記録された IP は使う側で読む（`backend/clouds/apicontainer.ts` の `azureDbPrivateIp()`）。値の優先順位（環境変数、次に記録された IP）は変えていない。
- **`loaders/`**: `buildStage()`・`recordedAzureDbPrivateIp()`・`parentDnsSettings()`・`parentDnsFile()` を移動。ファイル名の定数（`BUILD_STAGE_FILE_NAME`・`PARENT_DNS_FILE_NAME`）と型は `config/` に残した。
- **バックエンドの入口（コミット 3）**: `config/backend/crosscloud.ts` は、CI/CD（リポジトリ、トリガー、各クラウドの設定）、レプリケーション監視、API コンテナ、VPN のアドレス計画を名前付きで再エクスポートする。定義は移動していない。移動すると docs（EN/JA）のファイルパスが変わるため。Azure の CI/CD（`azureDevOpsConfig`）は providers が読むので `config/shared/azure/cicd.ts` に残した。バックエンドのモジュールは、これらの設定を入口から import する。
- **`utils/env.ts`（コミット 2）**: `config/` から `utils/` を import する最初の例。`utils/env.ts` は他に import しない葉のモジュールだが、§4.1 の「config は config と型だけを import」との関係は、利用者の確認が必要。
- **フロントエンドの有効・無効（コミット 4）**: `frontend/enabledSites.ts` の `enabledBuiltSites()` が、`isFeatureEnabled(cloud, "frontend") && build` を判定し、無効なら合成時に警告してスキップする。LB とゲートウェイは、このリストが空なら作られない（既存の早期 return）。公開名は、無効なクラウドの部分を警告してスキップし、どのクラウドも残らないときだけエラーにする。

### 9.2 検証

- `tsc --noEmit`: 各コミットで成功。
- `jest`: 開始時 22 スイート・387 テスト。最終 24 スイート・395 テスト（`env.test.ts` と `frontend-switch.test.ts` を追加）。DB パラメータファイルのテストは通過。
- 合成（base・backend・frontend、各 32 ケース）: 各コミットで、ベースラインと byte 一致（パスは正規化）。段階 2・段階 3 でも一致。`ALERT_EMAILS` などのリスト系の環境変数を設定した場合も一致。
- 既存のテストで変更したもの: `jest.mock` のパス、`buildstage.test.ts`（関数の呼び出しに変更）、`apicontainer.test.ts`（フラグをテスト内で関数に変換するヘルパー）、`frontend-publicname.test.ts`（直接呼ぶ 2 件で AWS を有効にする）。テストの期待値は変えていない。

### 9.3 コミット 5（保留）

- 状態: 未実施。`feweb` の公開名は AWS のみを参照している（`config/frontend/sites.ts`）。AWS は `clouds.aws.enabled: false`。
- 問題: `build: true` にすると、公開名を配信するクラウドがない。合成時に `no enabled cloud serves publicName` で止まり、`app.ts` は 3 つのスタックをまとめて合成するため、dev の `cdktn` の全コマンド（`deploy base` を含む）が止まる。
- 試算（メモリ上のみ。リポジトリは変更していない）: AWS を `enabled` にし `features.dns: true` にして `feweb` を `build: true` にすると、フロントエンドのスタックに 18 リソース（14 種類）が追加される。内訳: `aws_acm_certificate` 1、`aws_acm_certificate_validation` 1、`aws_cloudfront_distribution` 1、`aws_cloudfront_origin_access_control` 1、`aws_cloudwatch_metric_alarm` 1、`aws_route53_health_check` 1、`aws_route53_record` 5、`aws_route53_zone` 1、`aws_s3_bucket` 1、`aws_s3_bucket_ownership_controls` 1、`aws_s3_bucket_policy` 1、`aws_s3_bucket_public_access_block` 1、`aws_s3_bucket_server_side_encryption_configuration` 1、`aws_sns_topic` 1。
- 選択肢:
  - A: dev だけ AWS を有効にする（`clouds.aws.enabled` と `features.dns` を `byEnv`）。AWS のクラウドを作るため、費用とバックエンドへの影響が大きい。承認が必要。
  - B: `feweb` を Azure（有効）から配信する。Azure の静的サイトの定義と、Application Gateway の費用が要る。設定の変更なので承認が必要。
  - C: 例は `build: false` のまま保留する。
- 前提（AWS の例を選ぶ場合）: `features.dns`（AWS の公開ゾーンを base が作る）、`publiczones.ts` の AWS の公開ゾーン（`build: true`）、`feweb.tohonokai.com` の親ゾーンへの NS 委任（`state/dev/parent-dns.json`、またはゾーンの NS を手で登録。なければ警告）、AWS の認証情報（`accounts.dev`）。

### 9.4 未解決

- `AGENTS.md` §6.1 と §7 の config の一覧（`loaders/`、`config/backend/crosscloud.ts`）は、PR-b で docs と一緒に直す。
- `crosscloud.ts` は名前付きの再エクスポートで、barrel に近い。PR-b で残すか決める。
