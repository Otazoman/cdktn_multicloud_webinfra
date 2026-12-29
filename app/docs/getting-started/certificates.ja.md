# 証明書と鍵を用意する

[English](certificates.md) · [はじめに](../getting-started.ja.md)

**使うとき**: Google Cloud の証明書を取り込むとき（`IMPORT`）、Azure Application Gateway の証明書を用意するとき、Azure の VM を使うとき。該当する機能を deploy する前に行います。

| ファイル | 使われる場所 |
|---|---|
| `app/sslcerts/openssl/server.crt`、`app/sslcerts/openssl/server.key` | Google Cloud Load Balancing（証明書の取り込み） |
| `app/sslcerts/pfx/azureappgw_certificate.pfx` | Azure Application Gateway（HTTPS リスナー） |
| `app/pubkey/azurevmauthkey.pub` | Azure の VM の SSH 公開鍵 |

### 基本のコマンド

1. 上の表のファイルを、環境ごとに置きます。自分の証明書や鍵を使う場合は、そのファイルを置きます。
2. テスト用の自己署名証明書を作る場合は、同梱の `openssl.cnf` を使います（ホスト）。
   ```bash
   cd app/sslcerts/openssl
   openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
     -config openssl.cnf -keyout server.key -out server.crt
   openssl pkcs12 -export -inkey server.key -in server.crt \
     -out ../pfx/azureappgw_certificate.pfx   # AZURE_APPGW_SSL_CERT_PASSWORD を使う
   ```
   成功: `server.key`、`server.crt`、`../pfx/azureappgw_certificate.pfx` ができる。
3. Azure で独自の証明書（独自のホスト名と鍵）を使う場合は、Application Gateway が受け付けてきた PFX の形式で作ります（ホスト、`app/sslcerts/openssl` の中）。パスワードは画面に表示されず、環境変数にだけ入ります。
   ```bash
   openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
     -subj "/CN=azuretest.example.com" \
     -addext "subjectAltName=DNS:azuretest.example.com" \
     -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
     -addext "extendedKeyUsage=serverAuth,clientAuth" \
     -keyout azure.key -out azure.crt
   read -rs AZPW; export AZPW   # .env.<環境名> の AZURE_APPGW_SSL_CERT_PASSWORD を入力する
   openssl pkcs12 -export -inkey azure.key -in azure.crt \
     -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 \
     -passout env:AZPW -out ../pfx/azureappgw_certificate.pfx
   unset AZPW
   rm azure.key azure.crt
   ```
   成功: `../pfx/azureappgw_certificate.pfx` ができ、`azure.key` と `azure.crt` は残っていない。

### エラーが出た場合

| 表示 | 原因 | 対処 |
|---|---|---|
| `No such file or directory`（`../pfx/...` への出力） | `app/sslcerts/pfx` ディレクトリがない | ディレクトリを作ってから、もう一度実行する |

### 補足

- このリポジトリは公開されています。鍵や PFX は絶対にコミットしないでください（`.gitignore` で除外しています）。
- 一度 push した鍵は、後から削除しても履歴に残ります。その鍵は作り直してください。
- PFX のパスワードは、`.env.<環境名>` の `AZURE_APPGW_SSL_CERT_PASSWORD` と同じ値にします（[環境ファイルを作りコンテナを起動する](../getting-started.ja.md#環境ファイルを作りコンテナを起動する)）。
