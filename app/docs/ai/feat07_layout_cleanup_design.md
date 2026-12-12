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
| バックエンドのクラウド横断設定 | `config/backend/` に入口を作り、CI/CD 設定をそこと `backend/<cloud>/` 側にまとめる（入口 `crosscloud.ts` は 2026-12-12 に取り消し。§11.7 PR-c2 の 9） | フロントエンドの `sites.ts` と同じ形にする。具体的なファイル名は PR-a で提案する |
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

- ブランチ `feature/feat07-pr-a-config-cleanup`。コミット 1〜5 を実装した。
- コミット:
  - `8a12d25` refactor: move state-file loading out of config into loaders/
  - `70fb8d2` refactor: add utils/env.ts for comma-separated env lists
  - `5fb1d95` refactor: add backend cross-cloud settings entry and gather CI/CD settings
  - `066ea29` feat(frontend): global frontend switch in commonsettings
  - コミット 5: `83f08e3` feat(frontend): declare example sites as built; control via commonsettings（9.3）
  - コミット 6: feat(frontend): warn and skip unused shared entry points（9.3。共有の例を `build: true` にした）

### 9.1 設計上の判断

- **読み込み時の `buildStage()` の削除（コミット 1）**: 段階で決まる設定（`apiContainerConfig.azureSecretReady`・`readinessProbe`・`journalPrune.enabled`、`replicationMonitoringConfig.job.enabled`）は、段階を受け取る関数にした（例: `readinessProbe(stage)`）。呼び出し側は `buildStage()` を渡す。名前は変えていない。名前を変えると設定の構造の変更（AGENTS.md §4）になり、docs の表も直す必要があるため。ALB のヘルスチェックのパスは `config/shared/aws/alb.ts` では決めず、`backend/clouds/aws/container.ts` で段階 3 から `/readyz` にする。
- **`azurePrivateIp`**: 設定には環境変数の値だけを置き、記録された IP は使う側で読む（`backend/clouds/apicontainer.ts` の `azureDbPrivateIp()`）。値の優先順位（環境変数、次に記録された IP）は変えていない。
- **`loaders/`**: `buildStage()`・`recordedAzureDbPrivateIp()`・`parentDnsSettings()`・`parentDnsFile()` を移動。ファイル名の定数（`BUILD_STAGE_FILE_NAME`・`PARENT_DNS_FILE_NAME`）と型は `config/` に残した。
- **バックエンドの入口（コミット 3）**: `config/backend/crosscloud.ts` は、CI/CD（リポジトリ、トリガー、各クラウドの設定）、レプリケーション監視、API コンテナ、VPN のアドレス計画を名前付きで再エクスポートする。定義は移動していない。移動すると docs（EN/JA）のファイルパスが変わるため。Azure の CI/CD（`azureDevOpsConfig`）は providers が読むので `config/shared/azure/cicd.ts` に残した。
- **`utils/env.ts`（コミット 2）**: `config/` から `utils/` を import する最初の例。`utils/env.ts` は他に import しない葉のモジュールだが、§4.1 の「config は config と型だけを import」との関係は、利用者の確認が必要。
- **フロントエンドの有効・無効（コミット 4・5）**: 例の定義はすべて `build: true`（証明書も有効）。on/off は `config/commonsettings.ts` だけで決まる（クラウドの `enabled`、`features.frontend`、証明書は `features.dns`）。環境による分岐は入れていない。`frontend/enabledSites.ts` の `enabledBuiltSites()` が `isFeatureEnabled(cloud, "frontend") && build` を判定し、無効なら合成時に警告してスキップする。公開名は、どのクラウドも配信しないときは警告してスキップする（ゾーン、レコード、ヘルスチェックを作らない）。どのサイトも使わない共有の入口（LB、Gateway）は、警告してスキップする（何も作らない）。
- **公開名の値（`publicName`）**: `config/frontend/sites.ts` の `byEnv` に残した（既存の値）。環境ごとに変わるのはこの値だけで、ほかの on/off は commonsettings の設定。

### 9.2 検証

- `tsc --noEmit`: 成功。
- `jest`: 25 スイート・397 テスト、すべて成功（コミット 4 の時点は 24 スイート・395 テスト）。`frontend-examples.test.ts`（コミット 5 で追加）を含む。
- 合成（base・backend・frontend、各 32 ケース）:
  - base: ベースラインと byte 一致。
  - backend: ベースラインと byte 一致。ただし両方とも 32 ケース中 8 ケースで同じ合成エラーが出る（ベースラインでも出るため、この変更とは無関係。原因は未調査）。
  - frontend: 32 ケースすべてでベースラインと異なる。原因は例の `build: true`（Azure の `feweb` の専用サイト）と公開名のゾーンの追加。コミットされた設定の差分は次の 9.3 のとおり。
- 既存のテストで変更したもの（期待値は変えていない）:
  - `construct-ids.test.ts`、`frontend-aws.test.ts`、`frontend-azure.test.ts`、`frontend-google.test.ts`、`frontend-publicname.test.ts`: 各テストの前に、宣言済みのサイトの配列を空にし、後で戻す（テストの入力を明示するため）。テスト名の「default config (build: false)」は、「no AWS sites declared」などに変えた（内容に合わせた）。
  - `frontend-publicname.test.ts`: 「クラウドが残らないと合成が止まる」は、「警告してスキップする」に変えた（例外を投げていたテストを、警告と空の結果を確認するテストにした）。
  - `frontend-switch.test.ts`: 公開名の「クラウドがない」テストを、警告を出して飛ばすことを確認するテストに変えた。ゾーンとレコードがないことを確認している。
  - `frontend-examples.test.ts`（新規）: コミットされた設定の結果を確認する。

### 9.3 コミット 5

- 変更: 例の `feweb`（`sites.ts`、`aws/staticsites.ts`、`google/staticsites.ts`、`azure/staticsites.ts`）を `build: true` にし、証明書を有効にした。共有の例（`google/loadbalancers.ts` の `frontend-shared`、`azure/appgateways.ts` の `frontend-appgw`）は、コミット 5 では `build: false` のまま（コミット 6 で `build: true`）。
- 共有の例（Google `frontend-shared`、Azure `frontend-appgw`）は `build: true` にした（コミット 6）。使う構築済みのサイトがないため、合成時に警告を出し、何も作らない（エラーにはしない。コミット 5 では、この検査がエラーで止めていた）。
  - 警告の文: `⚠️  Warning: Google frontend load balancer "frontend-shared" ... is built but no built static site uses it ... It is not created.`（Azure も同じ形）
  - 使うには、`entry: { type: "shared", lbName }` を持つ構築済みのサイトを追加する。その時点で、その LB か Gateway が作られる。
  - 決定: 承認（選択肢 C: 警告してスキップ）。
- コミットされた設定（AWS と Google は無効、Azure は有効で `features.dns: true`、`features.frontend` は有効）での frontend の差分（ベースラインは 0 リソース）: 24 リソース、20 種類。
  - Azure（`azurerm_*`・`null_resource`）: `azurerm_application_gateway` 1、`azurerm_container_app_environment` 1、`azurerm_container_app_job` 1、`azurerm_dns_a_record` 1、`azurerm_key_vault` 1、`azurerm_log_analytics_workspace` 1、`azurerm_monitor_action_group` 1、`azurerm_monitor_scheduled_query_rules_alert_v2` 2、`azurerm_public_ip` 1、`azurerm_role_assignment` 4、`azurerm_storage_account` 1、`azurerm_storage_account_static_website` 1、`azurerm_subnet` 1、`azurerm_user_assigned_identity` 1、`azurerm_virtual_network` 1、`null_resource` 1。
  - 公開名（Route 53）: `aws_route53_zone` 1、`aws_route53_record` 2、`aws_route53_health_check` 1。
- クラウドごとのメモリ上の合成（`features.dns: true`、`DEPLOY_ENV=dev`）:
  - AWS だけ: 14 種類・18 リソース（CloudFront、S3、ACM、Route 53 のゾーンとレコード、ヘルスチェック、アラーム、SNS）。
  - Google だけ: 18 種類・24 リソース（証明書マネージャー、グローバル LB、バックエンドバケット、Route 53 の公開名、アップタイムチェック）。
  - Azure だけ: 19 種類・24 リソース（9.3 の Azure の一覧と同じ）。
  - 3 つすべて: 45 種類・64 リソース。
- 前提（クラウドごと、`config/commonsettings.ts`）:
  - 共通: `clouds.<cloud>.enabled: true`、`features.frontend: true`、証明書のため `features.dns: true`。
  - AWS: 公開名のゾーンは AWS の子アカウントに作るため、AWS の認証情報が要る。`publiczones.ts` の AWS の公開ゾーン（`build: true`）。
  - Google: プロジェクト `PROJECT_NAME`（`config/shared/google/common.ts`）、ホスト名の Google の公開ゾーン（`publiczones.ts`）。
  - Azure: Application Gateway の Basic SKU、Let's Encrypt の証明書、ホスト名の Azure の公開ゾーン（`publiczones.ts`）。
  - 公開名 `feweb.tohonokai.com`: 親ゾーンへの NS 委任（`state/<env>/parent-dns.json`、なければ警告）。
- 注意（環境）: `clouds` は環境ごとに分かれていないため、stg と prod でも `feweb` は `build: true` になる。クラウドが有効な環境では、公開名がなくても専用サイトが作られる。stg と prod の `publicName` は未設定（`byEnv` の値がない）なので、公開名のゾーンは作られない。stg と prod で有効にする前に確認が要る。

### 9.4 未解決

- `AGENTS.md` §6.1 と §7 の config の一覧（`loaders/`、`config/backend/crosscloud.ts`）は、PR-b で docs と一緒に直す。
- `crosscloud.ts` は名前付きの再エクスポートで、barrel に近い。PR-b で残すか決める。

## 10. PR-b 実装メモ（2026-12-06）

- ブランチ `refactor/feat07-pr-b-src-layout`（`origin/main` の `c82af44` から）。
- §1〜§9 の配置（`stacks/`、`base/` などが app 直下）は PR-b の前の状態。PR-b の後のパスは `src/` 配下（§4 の「新しい場所」）。
- コミット:
  - `fea0e56` refactor: move code under src/ and merge stack definitions with assembly（`git mv` で移動し、import を書き換えた。ファイル名は変えていない）
  - `2025dd8` refactor: remove config barrels; import definitions directly（`config/backend/<cloud>/<cloud>settings.ts` を削除。利用側 36 ファイル・89 の名前を定義元へ直接 import）
  - `5071e2f` test: group __tests__ by area（25 ファイルを `__tests__/{base,backend,frontend,config,shared,regression}/` へ）
  - 次のコミット: docs と、コメント・エラーメッセージの path の書き換え
  - 最後のコミット: `scripts/azure/cert-renew.sh` のコメント（合成結果に入るため別コミット）
- 判断:
  - `src/config/backend/crosscloud.ts`: 名前付きの再エクスポートのまま残した（PR-a で承認した入口）。定義は移していない。利用者が承認: 当面は残す。保留: ファイル名の統一の段階（次の段階）で見直す。
  - `src/config/` から `src/constructs/` の型を import している 8 ファイルがある（type-only）。利用者が承認: config は `src/constructs/` の型だけを `import type` で import してよい。AGENTS.md §6.1 に明記した。
  - 「`src/config/` は `src/utils/env.ts` だけを import する」は、`src/config/shared/notifications.ts` などで実行時に使っている。§6.1 に入れた。
- 検証（各コミット）:
  - `tsc --noEmit`: 成功。
  - jest: 25 スイート・397 テスト（PR-b の前と同じ）。
  - 合成（base・backend・frontend、各 32 ケース）: base と frontend はベースラインと一致。backend は 32 ケース中 8 ケースのエラー文の `config/` が `src/config/` に変わっただけ（コミット 4）。
- 途中の注意: `scripts/build-stage.sh` の `commonsettings.ts` の参照は、コミット 1 で見落とし、コミット 4 で直した（コミット 1〜3 の間は、hostZones の注記が出ない状態だった）。

## 11. ファイル名の統一（方針案、2026-12-06）

状態: 方針決定（2026-12-06）。PR-c1 は実装済み（2026-12-12、§12）。PR-c2 の「要決定」は PR-c2 の着手時に確認する。調査は main e677bd7 時点（対象 245 ファイル）。

### 11.1 現状（調査結果の要約）

| 書き方 | 件数 | 主な例 |
|---|---|---|
| 小文字の続け書き | 203 | `staticsites.ts`, `awsalb.ts`, `commonsettings.ts` |
| kebab-case | 19 | `postgres-parameters.ts`（3）, `frontend-aws.test.ts` などのテスト 10, `scripts/*.sh` 4, `scripts/dev/synth-matrix.ts` |
| camelCase | 17 | `addressPlan.ts`, `nsgRules.ts`, `firewallRules.ts`, `vpnResources.ts`, `privateZoneResources.ts`, `publicZoneResources.ts`, `publicDnsDelegation.ts`, `publicZoneNames.ts`, `awsAzureVpn.ts` など 3, `enabledSites.ts`, `publicName.ts`, `branchPattern.ts`, `terraformDependency.ts`, `scripts/dev/synthMatrix.ts`, `addressPlan.test.ts` |
| PascalCase | 3 | `BaseStack.ts`, `FrontendStack.ts`, `MultiCloudBackendStack.ts` |
| snake_case | 2 | `devops_acr_config.ts`, `scripts/vm_init.sh` |

- フォルダ名は `__tests__` と `src/stacks/base/publicZones/`（camelCase）以外、すべて小文字。
- 書き方以外のばらつき: 同じ概念がクラウドごとに別の名前（LB: `alb.ts` / `applicationgateway.ts` / `cloudloadbalancing.ts`、frontend の `appgateways.ts` / `loadbalancers.ts`、監視: `monitoring.ts` / `azuremonitor.ts`、ネットワークのフォルダ: `vpc/` / `vnet/`）、CI/CD 設定の置き場所と名前が 5 通り、`*Resources.ts` の置き方、単数と複数の混在、`scripts/azure/cert-renew.sh` と `scripts/azure-cert-job-wait.sh` の置き方。
- `scripts/dev/synth-matrix.ts`（CLI）と `scripts/dev/synthMatrix.ts`（テストと CLI が使う関数群）は別物で、名前だけが紛らわしい。
- どこからも参照されないファイル: `src/constructs/iam/googleiam.ts`, `src/config/backend/aws/aurorards/postgres-parameters.ts`。

### 11.2 決まり（案）

利用者の決定（2026-12-06）: 今の多数派（小文字の続け書き）に揃える。

| 対象 | 決まり | 例 |
|---|---|---|
| TypeScript のファイル（src/, __tests__/, scripts/dev/, app.ts） | 小文字の続け書き。区切り記号なし | `addressplan.ts`, `publicdnsdelegation.ts`, `postgresparameters.ts` |
| テスト | `<対象>.test.ts`。対象のモジュール名か、確かめる場面の名前を小文字の続け書きで | `addressplan.test.ts`, `frontendaws.test.ts` |
| フォルダ | 小文字の続け書き | `publiczones/` |
| シェルスクリプト | kebab-case（決定 2026-12-06。シェルの慣例と読みやすさ） | `build-stage.sh`, `vm-init.sh` |
| スタックのファイル | `<stack>stack.ts`。クラス名 `MultiCloudBackendStack` は `BackendStack` にそろえる（決定 2026-12-06。construct ID は `app.ts` の `"backend"` で決まるため合成は変わらない見込み。合成の一致で確かめる） | `basestack.ts`, `backendstack.ts`, `frontendstack.ts` |
| 中身の名前（関数・変数・型・定数） | 変えない。関数・変数は lowerCamelCase、型・クラスは UpperCamelCase、定数は UPPER_SNAKE_CASE（今の書き方のまま） | — |
| construct ID・Terraform のリソース名 | 変えない | — |
| リポジトリ外のファイル（`state/<env>/*.json`） | 変えない（既存の state と互換性がなくなるため） | — |

補足:
- `addressPlan.ts` → `addressplan.ts` のように大文字と小文字だけが変わる名前は、大文字と小文字を区別しないファイルシステム（macOS、Windows）でも壊れないように、`git mv` を 2 段階（一時的な名前を経由）で行う。
- 外部の規約: Angular のスタイルガイドは kebab-case を推奨している。Google の TypeScript スタイルガイドのファイル名の節は未確認（§8）。今回は利用者の決定どおり、このリポジトリの多数派に合わせる。

### 11.3 進め方

量が多いので、機械的な変更と、名前の意味を変える変更を分ける。

**PR-c1: 書き方の統一（機械的、動きは変えない）**
- 対象: §11.7 の表（TypeScript 33 ファイル、シェルスクリプト 1、フォルダ 1）。参照の書き換えは約 300 か所の見込み（import、jest.mock、文字列のパス、資料、コメント、メッセージ。実装時に実測）。
- `synthMatrix.ts` と `synth-matrix.ts` の衝突: 関数群を `scripts/dev/synthmatrix.ts`、CLI を `scripts/dev/synthmatrixcli.ts` にする（決定 2026-12-06）。
- 文字列のパスで読むファイル（DB のパラメータ 3 件、`scripts/vm_init.sh`、`scripts/azure/cert-renew.sh`、`azure-cert-job-wait.sh`）は、パスの文字列も直す。DB のパラメータは実行時の `require` なので、`__tests__/config/parameterfiles.test.ts` で読めることを確かめる。
- コミット: (1) src のファイル名とスタックのクラス名、(2) テストと scripts/dev、(3) `vm_init.sh`、(4) 資料と AGENTS.md。

**PR-c2: 名前の意味の統一（要決定の項目ごとに確認しながら）**
- 同じ概念はクラウドが違っても同じファイル名にする（案）。
  - LB の設定: `config/shared/<cloud>/loadbalancer.ts`（今の `alb.ts`, `applicationgateway.ts`, `cloudloadbalancing.ts`）。
  - フロントエンドの共有の入口: `config/frontend/<cloud>/loadbalancers.ts`（今の `azure/appgateways.ts`）。
  - 監視: `config/backend/<cloud>/monitoring.ts`（今の `azure/azuremonitor.ts`）。ログも同様に `logging.ts`（今の `aws/cloudwatchlogs.ts`, `google/cloudlogging.ts`）。
  - ネットワークのフォルダ（要決定）: `network/` に統一するか、クラウドの呼び名（`vpc/`, `vnet/`）を残すか。
- 単数と複数: 一覧を持つ設定ファイルは複数形（`staticsites.ts`, `subnets.ts`）、1 種類のリソースを作る部品（constructs）は単数形。この決まりに外れるものだけ直す。
- CI/CD の設定をクラウドごとに `config/backend/<cloud>/cicd.ts` にそろえる（`aws/cicd/cicdsettings.ts`, `google/cicdsettings.ts`, `azure/devops_acr_config.ts`）。Azure の `config/shared/azure/cicd.ts` は providers が読むため shared に残す。
- `config/backend/crosscloud.ts` の扱い（§10 の保留）: ここで決める。
- `*Resources.ts`（`vpnresources.ts` など）は、対応するフォルダの入口として置き場所と名前をそろえる（要決定: フォルダの中に入れるか、今の位置で名前だけ直すか）。
- `scripts/azure-cert-job-wait.sh` を `scripts/azure/` に入れる。
- 使われていないファイル（`googleiam.ts`, aurorards の `postgres-parameters.ts`）は削除するか確認する（削除は承認が要る）。

### 11.4 検証

- 各コミットで `tsc --noEmit`、jest 全件（件数が減らないこと）。
- base・backend・frontend の合成が main と byte 一致。変わってよいのは、エラーや警告のメッセージ、コメントの中のパスだけ（変わった場合は理由を記録）。埋め込まれるスクリプトは中身で決まるので、ファイル名を変えても合成は変わらない見込み。
- スタックのクラス名を変える場合は、合成が一致することで確かめる。
- 資料に古い名前が残っていないことを grep で確かめる（設計メモの経緯の記述は残す）。

### 11.5 利用者への影響

- 手で編集する設定ファイルのうち、`addressPlan.ts`, `nsgRules.ts`, `firewallRules.ts`, `postgres-parameters.ts`（PR-c1）と、LB・監視・CI/CD の設定（PR-c2）の名前が変わる。`git pull` の前に手元の変更を退避して破棄し、最新のファイルを使う（利用者の方針）。
- 資料の参照（約 750 か所）は PR の中で直す。

### 11.6 要決定の一覧（2026-12-12 にすべて決定。§11.7 の PR-c2 の表）

1. ネットワークのフォルダ名（`network/` に統一するか、`vpc/` と `vnet/` を残すか）。
2. `*Resources.ts` の置き方（フォルダの中に入れるか、今の位置で名前だけ直すか）。
3. `config/backend/crosscloud.ts` の扱い。
4. 使われていないファイル（`googleiam.ts`、aurorards の `postgres-parameters.ts`）を削除するか。

決定済み（2026-12-06）: シェルスクリプトは kebab-case、スタックは `<stack>stack.ts` とクラス名 `BackendStack`、`synthmatrix.ts` と `synthmatrixcli.ts`。

### 11.7 作業一覧

#### PR-c1: 書き方の統一

| # | 種類 | 今の名前 | 新しい名前 | 備考 |
|---|---|---|---|---|
| 1 | スタック | `src/stacks/base/BaseStack.ts` | `src/stacks/base/basestack.ts` | |
| 2 | スタック | `src/stacks/backend/MultiCloudBackendStack.ts` | `src/stacks/backend/backendstack.ts` | クラス名も `BackendStack` に |
| 3 | スタック | `src/stacks/frontend/FrontendStack.ts` | `src/stacks/frontend/frontendstack.ts` | |
| 4 | フォルダ | `src/stacks/base/publicZones/` | `src/stacks/base/publiczones/` | 大文字と小文字だけの変更（2 段階の `git mv`） |
| 5 | 組み立て | `src/stacks/base/publicZoneResources.ts` | `src/stacks/base/publiczoneresources.ts` | PR-c2 で置き方を再検討 |
| 6 | 組み立て | `src/stacks/backend/vpnResources.ts` | `src/stacks/backend/vpnresources.ts` | 同上 |
| 7 | 組み立て | `src/stacks/backend/privateZoneResources.ts` | `src/stacks/backend/privatezoneresources.ts` | 同上 |
| 8〜10 | 組み立て | `src/stacks/backend/vpn/{awsAzureVpn,awsGoogleVpn,googleAzureVpn}.ts` | `awsazurevpn.ts`, `awsgooglevpn.ts`, `googleazurevpn.ts` | |
| 11 | 組み立て | `src/stacks/frontend/enabledSites.ts` | `src/stacks/frontend/enabledsites.ts` | |
| 12 | 組み立て | `src/stacks/frontend/publicName.ts` | `src/stacks/frontend/publicname.ts` | |
| 13 | 共有 | `src/shared/publicDnsDelegation.ts` | `src/shared/publicdnsdelegation.ts` | |
| 14 | 共有 | `src/shared/publicZoneNames.ts` | `src/shared/publiczonenames.ts` | |
| 15 | 補助 | `src/utils/branchPattern.ts` | `src/utils/branchpattern.ts` | |
| 16 | 補助 | `src/utils/terraformDependency.ts` | `src/utils/terraformdependency.ts` | |
| 17 | 設定（利用者が編集） | `src/config/backend/vpn/addressPlan.ts` | `src/config/backend/vpn/addressplan.ts` | |
| 18 | 設定（利用者が編集） | `src/config/backend/azure/vnet/nsgRules.ts` | `src/config/backend/azure/vnet/nsgrules.ts` | |
| 19 | 設定（利用者が編集） | `src/config/backend/google/vpc/firewallRules.ts` | `src/config/backend/google/vpc/firewallrules.ts` | |
| 20〜22 | DB のパラメータ（利用者が編集） | `src/config/backend/{aws/aurorards,azure/azuredatabase,google/cloudsql}/postgres-parameters.ts` | `postgresparameters.ts` | 文字列のパスも直す。aurorards の分は使われていない（PR-c2 で削除を確認） |
| 23 | DB のパラメータ | `src/config/backend/aws/aurorards/aurora-postgres-cluster-parameters.ts` | `aurorapostgresclusterparameters.ts` | 文字列のパスも直す |
| 24 | 開発用 | `scripts/dev/synthMatrix.ts` | `scripts/dev/synthmatrix.ts` | 関数群 |
| 25 | 開発用 | `scripts/dev/synth-matrix.ts` | `scripts/dev/synthmatrixcli.ts` | CLI。README の実行手順も直す |
| 26 | テスト | `__tests__/backend/addressPlan.test.ts` | `addressplan.test.ts` | |
| 27 | テスト | `__tests__/backend/backend-access.test.ts` | `backendaccess.test.ts` | |
| 28 | テスト | `__tests__/config/parameter-files.test.ts` | `parameterfiles.test.ts` | |
| 29〜34 | テスト | `__tests__/frontend/frontend-{aws,azure,examples,google,publicname,switch}.test.ts` | `frontend{aws,azure,examples,google,publicname,switch}.test.ts` | |
| 35 | テスト | `__tests__/regression/synth-matrix.test.ts` | `synthmatrix.test.ts` | |
| 36 | テスト | `__tests__/shared/construct-ids.test.ts` | `constructids.test.ts` | |
| 37 | シェル | `scripts/vm_init.sh` | `scripts/vm-init.sh` | 3 クラウドの VM の設定の文字列のパスも直す |
| 38 | 資料 | AGENTS.md、README、docs/**（日本語版も） | — | 古い名前が残っていないことを grep で確認 |

変えないもの: 小文字の続け書きのファイル（203）、kebab-case のシェルスクリプト（`build-stage.sh`, `before-destroy.sh`, `azure-cert-job-wait.sh`, `azure/cert-renew.sh`）、`app.ts`, `setup.js`, `jest.config.js`、`state/` の JSON。

#### PR-c2: 名前の意味の統一

決定（2026-12-12、利用者）。下の表の「決定」が最終。

| # | 項目 | 今 | 決定 |
|---|---|---|---|
| 1 | LB の設定 | `config/shared/aws/alb.ts`, `azure/applicationgateway.ts`, `google/cloudloadbalancing.ts` | 役割名にはしない（製品名を残す。5 と同じ考え方）。数だけ 7 で直す |
| 2 | フロントエンドの共有の入口 | `config/frontend/azure/appgateways.ts`, `google/loadbalancers.ts` | 変えない（製品名） |
| 3 | 監視 | `config/backend/azure/azuremonitor.ts`（他は `monitoring.ts`） | `azure/monitoring.ts` |
| 4 | ログ | `config/backend/aws/cloudwatchlogs.ts`, `google/cloudlogging.ts` | 変えない（製品名） |
| 5 | ネットワークのフォルダ | `vpc/`（AWS, Google）, `vnet/`（Azure） | 変えない（各クラウドの呼び名で探しやすい） |
| 6 | CI/CD の設定 | `aws/cicd/cicdsettings.ts`, `google/cicdsettings.ts`, `azure/devops_acr_config.ts` | `config/backend/<cloud>/cicd.ts`（`config/shared/azure/cicd.ts` は providers が読むので残す） |
| 7 | 単数と複数 | 混在 | 一覧を持つ設定は複数形、1 つのオブジェクトの設定と部品は単数形。調査（199 ファイル）の候補をすべて直す: `backend/azure/vm.ts`→`vms.ts`、`shared/azure/applicationgateway.ts`→`applicationgateways.ts`、`shared/aws/alb.ts`→`albs.ts`、`frontend/notifications.ts`→`notification.ts`、`backend/azure/azuredatabase/databases.ts`→`database.ts`、`backend/{aws,google,azure}/secrets.ts`→`secret.ts`、`constructs/secrets/{awssecrets,googlesecrets}.ts`→`awssecret.ts`・`googlesecret.ts`、`stacks/backend/clouds/{aws,google,azure}/secrets.ts`→`secret.ts`（`devops_acr_config.ts` は 6 で解消） |
| 8 | `*resources.ts` | `stacks/base/publiczoneresources.ts`, `stacks/backend/vpnresources.ts`, `stacks/backend/privatezoneresources.ts` | 対応するフォルダの中の `orchestrator.ts`（`publiczones/`・`vpn/`・`privatezone/`）。「resources」は役割を表さないため。関数名は変えない |
| 9 | `crosscloud.ts` | 再エクスポートと索引だけ | なくす。定義元を直接 import する。索引は `docs/configuration/README` に移す。PR-a の「backend のクラウド横断設定の入口」の決定（§3）を取り消す。理由: 値を持たない barrel で、PR-b の barrel の廃止と食い違う |
| 10 | スクリプトの置き場所 | `scripts/azure-cert-job-wait.sh` | `scripts/azure/cert-job-wait.sh` |
| 11 | 使われていないファイル | `constructs/iam/googleiam.ts`, aurorards の `postgresparameters.ts` | 削除。先に資料に書く: カスタムロールの部品の使い方と Git から戻す方法、Aurora のインスタンスのパラメータファイル（`instanceParameterGroupParametersFile`）のつなぎ方。経緯: aurorards の分は RDS（Aurora でない）の例の残り（`dea77d6` で例を削除）。`googleiam.ts` は少なくとも `7568c9a`（2026-10-04）から未使用 |

## 12. PR-c1 実装メモ（2026-12-12）

- ブランチ `refactor/feat07-pr-c1-file-names`（`main` の `50816e5` から）。§11.7 の PR-c1 の表のとおり。
- コミット:
  - `54f37e3` refactor: src のファイル名（§11.7 の 1〜23）とクラス名 `BackendStack`
  - `cade9d6` test: テストと `scripts/dev` のファイル名（24〜36）
  - `4b8b1ba` refactor: `scripts/vm_init.sh` → `scripts/vm-init.sh`（37）
  - 次のコミット: 資料（AGENTS.md、README、docs の英語版と日本語版。38）と本メモ
- 判断:
  - 変えなかったもの: テストのケース名（`synthCase({ name: "frontend-aws" })` など）、construct ID・リソース ID（`frontend-azure-logs` など）、`vm-init.sh` の中のログの接頭辞 `[vm_init]`（VM のユーザーデータとして合成結果に入るため）、識別子（`publicName`・`publicZones`・`addressPlan`・`branchPattern()` など）、設計書（feat05・feat06・本書）の経緯の記述。
  - 大文字と小文字だけの改名は、Linux 上で `git mv` を 1 回で行った（コミットの中身は 2 段階の場合と同じ）。
  - 資料の参照の書き換えは 23 ファイル・132 行だった（§11.5 の見込みの約 750 か所より少ない。見込みは識別子も数えていたため）。
- 検証（各コミット）:
  - `tsc --noEmit`: 成功。
  - jest: 25 スイート・397 テスト（前と同じ）。worktree では Git 管理外の `sslcerts/openssl/server.*` が要る（`__tests__/backend/googlecert.test.ts` の IMPORT）。
  - 合成: base・backend・frontend、各 32 ケース、構築の段階 1 と 3。ベースライン（`e677bd7`）と一致（worktree の絶対パスが入る state のパスだけをそろえて比較）。backend の 8 ケースの合成エラーは前と同じ（FEATURE-PLAN の INFRA）。

## 13. PR-c2 実装メモ（2026-12-12）

- ブランチ `refactor/feat07-pr-c2-names`（`docs/three-stack-docs` の上。PR #11 のマージの後に `main` 向けの PR にする）。決定は §11.7 の PR-c2 の表。
- コミット:
  - `2a6ba4c` docs(ai): PR-c2 の決定の記録
  - `c7ad3ba` refactor: 入口を各フォルダの `orchestrator.ts` に（行 8）、`crosscloud.ts` の削除（行 9。11 ファイルを定義元からの直接の import に）
  - `800c575` refactor: 監視・CI/CD・単数と複数・スクリプトの置き場所（行 3・6・7・10）
  - `d440ef1` docs: 資料のパス、backend の設定の索引（`docs/configuration/README`）、削除した部品の使い方と戻し方
  - `4562bcd` refactor: 未使用の 2 ファイルの削除（行 11）
- 判断:
  - `scripts/azure/cert-job-wait.sh` への移動で、合成結果の null_resource のプロビジョナーのコマンド（絶対パス）が変わる。`triggers` は `jobId` だけなので、Terraform の計画には差分が出ない。テストの期待値は、このパスと、エラーメッセージの中の設定ファイル名（`applicationgateways.ts`・`albs.ts`）だけを直した。
  - `src/config/backend/aws/cicd/` は中身が 1 ファイルだったので、`aws/cicd.ts` にしてフォルダはなくなった。
  - `src/config/backend/azure/cicd.ts`（ACR）と `src/config/shared/azure/cicd.ts`（Azure DevOps）は同じ名前になる。後者は providers が読むため shared に残す（決定どおり）。資料では節の見出しで区別している。
  - 書き方の例外として残したもの: 識別子（`albConfigs`・`awsSecretsConfig` など）、construct の `src/constructs/observability/azuremonitor.ts`（PR-c2 の対象外）。
- 検証（各コミット）: `tsc --noEmit` 成功。jest 25 スイート・397 テスト。合成（3 スタック × 32 ケース × 段階 1・3）は、スクリプトのパスを除いてベースラインと一致。

