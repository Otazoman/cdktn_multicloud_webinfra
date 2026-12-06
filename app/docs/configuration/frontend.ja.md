# フロントエンドの設定

[English](frontend.md)

ディレクトリ：`config/frontend/`。フロントエンドのサイトは `frontend` スタック（`stacks/FrontendStack.ts`）が作ります。このスタックは `base` だけに依存します。共通の決まり（`build`、`key`、`names`、名前による参照）は [README.ja.md](README.ja.md) にあります。今は AWS の静的サイトだけを実装しています。Google と Azure の項目は後で追加します。

## サイト（`sites.ts`）

`frontendSiteConfigs`：公開サイトごとに 1 エントリー。各クラウドの部分は、そのクラウドの静的サイトを名前で参照します。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | サイトを作り、検証する | `boolean` | **必須** | `false`：検証も作成もしない |
| `name` | サイトの論理名 | 文字列 | **必須** | |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | 名前を変えるときも保つ |
| `clouds.aws.staticSite` | サイトを配信する AWS の静的サイト（`config/frontend/aws/staticsites.ts`） | 作成対象の AWS 静的サイトの名前 | — | `aws/staticsites.ts` で `build: true` でなければ、synth がエラーで止まる |
| `clouds.aws.weight` | 公開の名前での AWS の重み | 数値 | `1`（`FRONTEND_DEFAULT_WEIGHT`） | まだ使わない（公開の名前：PR5） |
| `healthCheck.path` | ヘルスチェックのパス | 文字列 | `/`（`FRONTEND_DEFAULT_HEALTH_PATH`） | まだ使わない（PR5） |
| `healthCheck.requestInterval` | ヘルスチェックの間隔（秒） | 数値 | `30`（`FRONTEND_DEFAULT_REQUEST_INTERVAL`） | まだ使わない（PR5） |
| `healthCheck.failureThreshold` | 外すまでの失敗回数 | 数値 | `3`（`FRONTEND_DEFAULT_FAILURE_THRESHOLD`） | まだ使わない（PR5） |

公開の名前（`publicName`）とそのゾーンは、このファイルにはまだありません。公開の名前を追加するとき（FEAT-05 PR5）に追加します。

## AWS の静的サイト（`aws/staticsites.ts`）

`awsStaticSiteConfigs`：サイトごとに 1 エントリー。1 エントリーは、非公開の S3 バケット 1 つと、それを配信する CloudFront ディストリビューション 1 つ（オリジンアクセスコントロール）を作ります。サイトのホスト名は、それを含む AWS の公開ゾーンに A・AAAA のエイリアスレコードを持ちます。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | サイトを作り、検証する | `boolean` | **必須** | |
| `name` | 論理名。`sites.ts` から参照する | 文字列 | **必須** | 作成対象の AWS 静的サイトの中で一意 |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | |
| `names.bucket` | S3 バケット名 | 文字列 | 自動：`<PROJECT_NAME>-aws-frontend-bucket-<key>` の接頭辞（37 文字以内、末尾は `-`）。AWS が一意な接尾辞を付ける | S3 のバケット名は全世界で一意。正確な名前を使うなら指定する |
| `names.distribution` | ディストリビューションの Name タグ | 文字列 | `<PROJECT_NAME>-aws-frontend-distribution-<key>` | CloudFront には名前がないため、`Name` タグに使う |
| `names.originAccessControl` | オリジンアクセスコントロールの名前 | 文字列 | `<PROJECT_NAME>-aws-frontend-oac-<key>` | |
| `hostName` | サイトを公開する名前 | ドメイン名 | `<name>.<PUBLIC_DOMAIN>`（`config/aws/common.ts`） | 作成対象の AWS 公開ゾーン（`config/publiczones.ts`）に含まれること。なければ synth がエラーで止まる。作成対象のサイトの中で一意 |
| `certificateConfig.enabled` | `hostName` の証明書を作る | `boolean` | **必須** | `true` には `clouds.aws.features.dns` が必要（AWS の公開ゾーンは、その場合だけ base スタックが作る）。なければ synth がエラーで止まる。`false`：CloudFront の既定ドメイン（`xxxx.cloudfront.net`）で、CloudFront の既定の証明書を使って配信する。エイリアスも DNS レコードも作らない |
| `certificateConfig.mode` | 証明書の取得方法 | `"AWS_MANAGED"` \| `"IMPORT"` | **必須** | `AWS_MANAGED`：ACM が `hostName` のゾーンで DNS 検証して発行する。`IMPORT`：下のファイルを ACM に取り込む |
| `certificateConfig.certificatePath` | `IMPORT`：証明書ファイル | パス | — | synth のときに読む |
| `certificateConfig.privateKeyPath` | `IMPORT`：秘密鍵ファイル | パス | — | synth のときに読む。コミットしない |
| `certificateConfig.certificateChainPath` | `IMPORT`：チェーンファイル | パス | — | 省略可 |
| `cloudfront.priceClass` | 使うエッジロケーションの範囲 | `"PriceClass_All"` \| `"PriceClass_200"` \| `"PriceClass_100"` | `PriceClass_200` | |
| `cloudfront.defaultRootObject` | `/` で配信するオブジェクト | 文字列 | `index.html` | |
| `cloudfront.spaFallback` | 403 と 404 の応答を `/index.html`（ステータス 200）で返す | `boolean` | `false` | シングルページアプリケーション向け |
| `forceDestroy` | destroy のとき、バケットの中身ごと削除する | `boolean` | **必須** | `byEnv` を使える。`false` の場合は中身が残り、空にするまで destroy は失敗する |
| `tags` | バケットとディストリビューションに付ける追加のタグ | マップ | — | `Name` と `ManagedBy: "CDKTN"` は常に付く |

証明書は、どちらのモードでも `us-east-1` に作ります（CloudFront がそのリージョンの証明書を要求するため）。作成対象のサイトごとに、次のリソースを作ります：パブリックアクセスをすべてブロックしたバケット、所有権の設定（バケット所有者を強制）、AES256 の暗号化、オリジンアクセスコントロール、ディストリビューション、バケットポリシー（このディストリビューションだけが読める）。証明書があるときは A・AAAA のエイリアスレコードも作ります。

出力：バケット名、ディストリビューション ID、ディストリビューションのドメイン名（`aws-static-<key>-bucket-name`、`aws-static-<key>-distribution-id`、`aws-static-<key>-distribution-domain`）。

## 例

`sites.ts` と `aws/staticsites.ts` には、`build: false` の例 `feweb` があります。作るには両方を `build: true` にします。ホスト名 `feweb.<PUBLIC_DOMAIN>` には AWS の公開ゾーンが必要です。ゾーンは base スタックが作り、`clouds.aws.features.dns` が有効なときだけ作られます（`config/commonsettings.ts`）。有効でなければ、frontend スタックは deploy のときにゾーンを見つけられません。
