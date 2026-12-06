# フロントエンドの設定

[English](frontend.md)

ディレクトリ：`config/frontend/`。フロントエンドのサイトは `frontend` スタック（`stacks/FrontendStack.ts`）が作ります。このスタックは `base` だけに依存します。共通の決まり（`build`、`key`、`names`、名前による参照）は [README.ja.md](README.ja.md) にあります。AWS と Google の静的サイトを実装しています。Azure の項目は後で追加します。

## サイト（`sites.ts`）

`frontendSiteConfigs`：公開サイトごとに 1 エントリー。各クラウドの部分は、そのクラウドの静的サイトを名前で参照します。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | サイトを作り、検証する | `boolean` | **必須** | `false`：検証も作成もしない |
| `name` | サイトの論理名 | 文字列 | **必須** | |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | 名前を変えるときも保つ |
| `clouds.aws.staticSite` | サイトを配信する AWS の静的サイト（`config/frontend/aws/staticsites.ts`） | 作成対象の AWS 静的サイトの名前 | — | `aws/staticsites.ts` で `build: true` でなければ、synth がエラーで止まる |
| `clouds.google.staticSite` | サイトを配信する Google の静的サイト（`config/frontend/google/staticsites.ts`） | 作成対象の Google 静的サイトの名前 | — | AWS の `clouds.aws.staticSite` と同じ決まり |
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

## Google の静的サイト（`google/staticsites.ts`、`google/loadbalancers.ts`）

`googleStaticSiteConfigs`：サイトごとに 1 エントリー。1 エントリーは、非公開の Cloud Storage バケット 1 つを作り、それを**グローバル外部 Application Load Balancer** のバックエンドバケットで配信します。サイトは `dedicated`（専用の LB を持つ）か `shared`（`googleFrontendLbConfigs` の LB を、複数のサイトで共有する）のどちらかです。サイトのホスト名は、それを含む Google の公開ゾーンに、LB の固定 IP を指す A レコードを持ちます。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | サイトを作り、検証する | `boolean` | **必須** | |
| `name` | 論理名。`sites.ts` から参照する | 文字列 | **必須** | 作成対象の Google 静的サイトの中で一意 |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | |
| `names.bucket` | バケット名 | 文字列 | `<PROJECT_NAME>-frontend-<key>`（`config/google/common.ts` の `PROJECT_NAME`。Google のプロジェクト ID） | Cloud Storage のバケット名は全世界で一意。最大 63 文字で、`google` を含めない。違えば synth がエラーで止まる。既定の名前が使われていれば指定する |
| `names.backendBucket` | バックエンドバケットの名前 | 文字列 | `<PROJECT_NAME>-google-frontend-backend-bucket-<key>`（`config/naming.ts` の `PROJECT_NAME`） | |
| `hostName` | サイトを公開する名前 | ドメイン名 | `<name>.<PUBLIC_DOMAIN>`（`config/google/common.ts`） | 作成対象の Google 公開ゾーン（`config/publiczones.ts`）に含まれること。作成対象のサイトの中で一意 |
| `location` | バケットのロケーション | 文字列（例：`ASIA-NORTHEAST1`） | **必須** | |
| `entry` | サイトの LB | `{ type: "dedicated", certificateConfig }` \| `{ type: "shared", lbName }` | **必須** | `dedicated`：サイト専用の LB を作り、`hostName` の証明書を持つ。`shared`：`lbName` は `loadbalancers.ts` の作成対象のエントリーでなければ synth がエラーで止まる |
| `website.mainPageSuffix` | バケットのメインページ | 文字列 | `index.html` | |
| `website.notFoundPage` | バケットの見つからないときのページ | 文字列 | — | |
| `spaFallback` | シングルページアプリケーション：見つからないページを `index.html` にする | `boolean` | `false` | 下の注記を参照 |
| `enableCdn` | バックエンドバケットで Cloud CDN を使う | `boolean` | `false` | |
| `forceDestroy` | destroy のとき、バケットの中身ごと削除する | `boolean` | **必須** | `byEnv` を使える。`false` の場合は中身が残り、空にするまで destroy は失敗する |
| `labels` | バケットのラベル | マップ | — | `managed_by = "cdktn"` は常に付く |

共有の LB（`loadbalancers.ts`）は `googleFrontendLbConfigs` に並びます。

| 項目 | 内容 | 指定できる値 | 既定値 | 備考 |
|---|---|---|---|---|
| `build` | LB を作り、検証する | `boolean` | **必須** | 作成対象の LB を使う作成対象のサイトがないと、synth がエラーで止まる |
| `name` | 論理名。`entry.lbName` から参照する | 文字列 | **必須** | |
| `key` | Terraform のアドレスの鍵 | 文字列 | `name` | |
| `names.staticIp` / `urlMap` / `httpsProxy` / `httpProxy` / `forwardingRule` / `certificateMap` | リソース名 | 文字列 | `<PROJECT_NAME>-google-frontend-<種類>-<key>`（`config/naming.ts` の `PROJECT_NAME`） | 専用のサイトも、自分の鍵で同じ既定値を使う |
| `certificateConfig.enabled` | サイトのホスト名すべてに証明書を付け、443 で HTTPS にする | `boolean` | **必須** | `true` には `clouds.google.features.dns` が必要。`false`：80 の HTTP だけ。証明書はない |
| `certificateConfig.mode` | `"CERTIFICATE_MANAGER"` \| `"IMPORT"` | **必須** | `CERTIFICATE_MANAGER`：ホスト名すべてを含む Google 管理の証明書を 1 つ。`IMPORT`：ホスト名すべてを含む証明書ファイルの組を 1 つ |
| `certificateConfig.certificatePath` / `privateKeyPath` | `IMPORT`：PEM ファイル | パス | — | synth のときに読む。鍵はコミットしない |
| `labels` | 固定 IP のラベル | マップ | — | |

専用のサイトの `entry.certificateConfig` は、LB の `certificateConfig` と同じ項目です（`hostName` の証明書を 1 つ持つ）。

作成対象のサイトごとに作るもの：バケット（均一なバケットレベルのアクセス制御、公開アクセス防止 `enforced`、ウェブサイトの設定）、バックエンドバケット、そして LB のサービスエージェント `service-<プロジェクト番号>@https-lb.iam.gserviceaccount.com` に、そのバケットの読み取り専用ロール `roles/storage.objectViewer` を付ける IAM バインディング。バケットは非公開のままで、`allUsers` には付与しません。バインディングはバックエンドバケットの後に作ります。サービスエージェントは、バックエンドバケットを 1 つ作ったときに初めて存在するためです。

LB ごとに作るもの：グローバルの固定 IP、URL マップ（最初のサイトが既定。共有の LB は、ホスト規則でホスト名ごとにサイトへ振り分ける）、そして次のどちらか。

- 証明書があるとき：ホスト名ごとのエントリーを持つ証明書マップ、マップを使う HTTPS プロキシ（443）、HTTPS へリダイレクトする URL マップを持つ HTTP プロキシ（80）。
- 証明書がないとき：HTTP プロキシ（80）だけ。

証明書は、ロケーション `global` の Certificate Manager の証明書です。`CERTIFICATE_MANAGER` は、ホスト名ごとに DNS 認証（`PER_PROJECT_RECORD`）を使い、その CNAME レコードを Google の公開ゾーンに書きます。発行と更新は Google が行います。`IMPORT` は PEM ファイルを自己管理の証明書として取り込みます（Google は更新しません。期限を監視してください）。バックエンドの LB の、リージョンの証明書には影響しません。

出力：バケット名、バックエンドバケット名、LB の IP（`google-static-<key>-bucket-name`、`google-static-<key>-backend-bucket-name`、`google-static-<key>-lb-ip`）。

注記：

- `spaFallback` は、バケットの `notFoundPage` を `index.html` にします。確認できた Google のドキュメントには、バックエンドバケットの場合に LB がバケットの見つからないページを返すかどうかの記載がありません。そのため未確認です。最初の構築のあとで確かめてください。URL マップのカスタムエラー応答は使っていません。今使っているプロバイダーのバージョンにはパスの指定がなく、`/index.html` を返せないためです。
- バケットは LB からだけ読まれます。Google のドキュメントは、プライベートなバックエンドバケットを、LB のサービスエージェントの読み取り専用アクセスとして説明しています（https://docs.cloud.google.com/load-balancing/docs/https/ext-load-balancer-backend-buckets）。

## 例

`sites.ts`、`aws/staticsites.ts`、`google/staticsites.ts` には、`build: false` の例 `feweb` があります。作るにはそれぞれを `build: true` にします。ホスト名 `feweb.<PUBLIC_DOMAIN>` には AWS の公開ゾーンが必要です。ゾーンは base スタックが作り、`clouds.aws.features.dns` が有効なときだけ作られます（`config/commonsettings.ts`）。有効でなければ、frontend スタックは deploy のときにゾーンを見つけられません。
