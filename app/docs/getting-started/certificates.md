# Certificates and keys

[日本語](certificates.ja.md) · [Getting started](../getting-started.md)

**When**: Before you deploy a feature that imports a Google Cloud certificate (`IMPORT`), uses an Azure Application Gateway certificate, or uses the Azure VMs.

| File | Used by |
|---|---|
| `app/sslcerts/openssl/server.crt`, `app/sslcerts/openssl/server.key` | Google Cloud Load Balancing (imported certificate) |
| `app/sslcerts/pfx/azureappgw_certificate.pfx` | Azure Application Gateway (HTTPS listener) |
| `app/pubkey/azurevmauthkey.pub` | SSH public key for Azure VMs |

### Basic commands

1. Place the files in the table above for each environment. If you use your own certificate or key, place that file.
2. For a test, create a self-signed certificate with the bundled `openssl.cnf` (host).
   ```bash
   cd app/sslcerts/openssl
   openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
     -config openssl.cnf -keyout server.key -out server.crt
   openssl pkcs12 -export -inkey server.key -in server.crt \
     -out ../pfx/azureappgw_certificate.pfx   # use AZURE_APPGW_SSL_CERT_PASSWORD
   ```
   Success: `server.key`, `server.crt` and `../pfx/azureappgw_certificate.pfx` are created.
3. For Azure, you can use your own certificate (your own host name and key). Create it in the PFX format that the Application Gateway has accepted so far (host, inside `app/sslcerts/openssl`). The password is not shown on screen; it is read into an environment variable.
   ```bash
   openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
     -subj "/CN=azuretest.example.com" \
     -addext "subjectAltName=DNS:azuretest.example.com" \
     -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
     -addext "extendedKeyUsage=serverAuth,clientAuth" \
     -keyout azure.key -out azure.crt
   read -rs AZPW; export AZPW   # enter AZURE_APPGW_SSL_CERT_PASSWORD of .env.<env>
   openssl pkcs12 -export -inkey azure.key -in azure.crt \
     -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 \
     -passout env:AZPW -out ../pfx/azureappgw_certificate.pfx
   unset AZPW
   rm azure.key azure.crt
   ```
   Success: `../pfx/azureappgw_certificate.pfx` is created, and `azure.key` and `azure.crt` are removed.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `No such file or directory` (when writing `../pfx/...`) | The `app/sslcerts/pfx` directory does not exist | Create the directory, then run the command again |

### Notes

- This repository is public. Never commit keys or PFX files (`.gitignore` excludes them).
- A key that was pushed once stays in the history even after you delete it. Replace that key.
- Use the same value as `AZURE_APPGW_SSL_CERT_PASSWORD` in `.env.<env>` ([Create the environment file and start the container](../getting-started.md#create-the-environment-file-and-start-the-container)).
