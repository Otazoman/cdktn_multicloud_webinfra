# クラウドの追加

[English](adding-a-cloud.md)

この手順では、仮のクラウド `oci` を例にします。既存のクラウドのモジュール、ほかのクラウドの construct は変更不要です。1〜6 は backend のスタックの手順です。base のスタック（公開ゾーン）と frontend のスタック（静的サイト）への追加は任意です。7 と 8 を参照してください。

## 1. 設定

1. `src/config/commonsettings.ts`
   - `CloudId` に `"oci"` を追加します。
   - `clouds` に `oci` の項目（`enabled`、`features`）を追加します。
   - 既存のクラウドとのペアごとに、ペアのフラグ（例: `ociToAzure`）を追加します。
2. `src/config/connections.ts`: ペアのフラグを `connectionFlags` に追加します。
3. `src/config/shared/oci/common.ts`（リージョンと名前。複数のスタックで使います）と `src/config/backend/oci/`（バックエンドのスタックのクラウドごとの設定。リソースの名前を含みます）。詳しくは（[getting-started.ja.md](getting-started.ja.md#リソースの名前) の「リソースの名前」を参照）。

## 2. Provider

`src/providers/providers.ts`: provider を宣言し、`Providers` に追加します。

## 3. Construct

`src/constructs/<カテゴリ>/oci<サービス>.ts`。`AGENTS.md` の §9.1 に従います。関数は `createOci<対象>(scope, provider, params)` の形にし、名前はパラメータから受け取り（省略時は `resourceName()`）、順序は `addTerraformDependency()` で指定します。

## 4. クラウドのモジュール

1. `src/stacks/backend/clouds/oci/types.ts`: モジュールの出力（`OciResourcesOutput`）とそのほかの型。
2. `src/stacks/backend/clouds/oci/context.ts`: 機能のモジュールの間で共有する値。
3. `src/stacks/backend/clouds/oci/index.ts`: 基盤（ネットワーク）と、機能ごとの呼び出し。`isCloudEnabled("oci")` / `isFeatureEnabled("oci", ...)` で判定します。
4. `src/stacks/backend/clouds/oci/<機能>.ts`: 機能ごとに 1 ファイル。
5. 登録します。
   - `src/stacks/backend/clouds/types.ts`: `CloudOutputs` に `oci: OciResourcesOutput` を追加します。
   - `src/stacks/backend/clouds/registry.ts`: `oci: createOciResources` を追加します。

## 5. VPN（ほかのクラウドとつなぐ場合）

1. `src/stacks/backend/vpn/orchestrator.ts`: OCI のゲートウェイを `hubGatewaySteps` に追加します（`isCloudConnected("oci")` で判定）。
2. `src/stacks/backend/vpn/<ペア>.ts`: ペアごとに 1 モジュール（例: `ociAzureVpn.ts`）。シグネチャは `(ctx, resources, isSingleTunnel)` です。`pairwiseConnectionSteps` に登録します。
3. `src/config/backend/vpn/addressplan.ts`: ペアの BGP の内側のアドレス。Azure とつなぐペアの場合は、`AZURE_APIPA_SOURCES`（`src/stacks/backend/vpn/helpers.ts`）に項目を追加します。
4. `src/stacks/backend/vpn/types.ts`: `VpnResources.gateways` にゲートウェイを追加し、必要なら `VpnConnectionResources` にリソースの種類を追加します。

[networking/vpn.ja.md](networking/vpn.ja.md) を参照してください。

## 6. プライベート DNS（必要な場合）

OCI 側の `src/stacks/backend/privatezone/oci.ts` を追加し、`src/stacks/backend/privatezone/orchestrator.ts` から呼び出します。

## 7. Base: 公開ゾーン（任意）

クラウドに公開の DNS ゾーンがある場合（`clouds.oci.features.dns`）に必要です。base のスタックが作ります。

1. `src/config/publiczones.ts`: `publicZoneConfigs` に項目（`build`、`cloud: "oci"`、`domain`）を追加します。ドメインは `src/config/shared/oci/common.ts` から取ります。
2. `src/stacks/base/publiczones/oci.ts`: ゾーンを作ります。`isFeatureEnabled("oci", "dns")` で判定します（`aws.ts` と同じ）。`src/stacks/base/publiczones/orchestrator.ts` から呼び出します。
3. `src/shared/types.ts`: `PublicZones` に `oci` を追加します。
4. `src/shared/publiczonenames.ts`: ゾーンに名前の関数が必要な場合に追加します（`googlePublicZoneName()` と同じ）。

backend のスタックは、ゾーンを名前で検索します（`src/stacks/backend/clouds/oci/dns.ts`）。ほかの変更は不要です。

## 8. Frontend: 静的サイト（任意）

クラウドでフロントエンドのサイトを配信する場合（`clouds.oci.features.frontend`）に必要です。frontend のスタックで作ります。

1. `src/config/frontend/oci/staticsites.ts`: サイトの設定（`src/config/frontend/aws/staticsites.ts` と同じ形にします）。
2. `src/stacks/frontend/oci/staticsites.ts`: サイトを作ります。`isFeatureEnabled("oci", "frontend")` で判定し、`enabledBuiltSites()`（`src/stacks/frontend/enabledsites.ts`）を通します。`src/stacks/frontend/frontendstack.ts` から呼び出します。
3. `src/stacks/frontend/publicname.ts`: `CLOUDS` に `"oci"` を、`frontendCloudEndpoints()` のエンドポイントに追加します。`frontendstack.ts` からエンドポイントを渡します。
4. `src/config/frontend/sites.ts`: 公開の名前を配信するサイトごとに、`clouds` に `oci` の項目を追加します。

## 9. テストと確認

1. `scripts/dev/synthmatrix.ts`: `FEATURE_SETS.allOn.clouds` に `oci` を、マトリクスに新しいペアのフラグを追加します。
2. `__tests__/regression/synthmatrix.test.ts`: 新しいペアの VPN の確認を追加します。
3. `npx tsc --noEmit -p .`、`npx jest __tests__/regression/synthmatrix.test.ts __tests__/backend/addressplan.test.ts` を実行し、その後 `cdktn diff base`、`cdktn diff backend`、`cdktn diff frontend` を 1 つずつ確認します（コマンド 1 つにつきスタック 1 つ）。
4. 7 と 8 を変更した場合は `npx jest __tests__/base __tests__/frontend` を実行します。frontend のテストは `__tests__/frontend/` にあります（`frontendaws`、`frontendgoogle`、`frontendazure`、`frontendpublicname`、`frontendswitch`、`frontendexamples`）。新しいクラウドのテストも、その近くに追加します。
