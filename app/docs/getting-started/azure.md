# Azure

[日本語](azure.ja.md) · [Getting started](../getting-started.md)

## Prepare the subscription

**When**: Before you deploy an environment that uses Azure. Once per subscription.

### Basic commands

1. Sign in to the Azure CLI (host, or Cloud Shell).
   ```bash
   az login
   ```
2. Create the resource group `rg_multicloud` (`RESOURCE_GROUP`, used by the backend and the frontend). cdktn does not create it, so create it before the first deploy.
   ```bash
   az group create --name rg_multicloud --location "Japan East"
   ```
3. Register the resource provider `Microsoft.App` (Container Apps).
   ```bash
   az provider register --namespace Microsoft.App
   az provider show --namespace Microsoft.App --query registrationState
   ```
   Success: it shows `Registered`.
4. Only if a frontend uses the Basic SKU Application Gateway, register the preview feature. Once per subscription. Wait until it shows `Registered`, then register the provider.
   ```bash
   az feature register --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku
   az feature show --namespace Microsoft.Network --name AllowApplicationGatewayBasicSku --query properties.state
   az provider register --namespace Microsoft.Network
   ```
   Success: `az feature show` returns `"Registered"`.
5. Grant the identity that runs cdktn (`ARM_CLIENT_ID` in `.env.<env>`) permission to assign roles on the subscription: **Owner** or **User Access Administrator**. cdktn creates role assignments.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `ForbiddenByRbac` (`az keyvault secret set`) | The user cannot put secrets into the Key Vault | Write that user's object ID in `AZURE_KEYVAULT_SECRETS_OFFICER_IDS` ([Create the environment file and start the container](../getting-started.md#create-the-environment-file-and-start-the-container)) |
| A permission error when assigning roles | The cdktn identity cannot assign roles | Grant the permission of step 5 |

### Notes

- The roles that cdktn assigns are listed in [Permissions](#permissions).
- An Azure frontend with the Basic SKU Application Gateway needs the registration of step 4.

## Connect to GitHub

**When**: Before you deploy an Azure environment that uses `cicd`. Once. You prepare the Azure DevOps organization, project, GitHub connection, service principal, resource providers and object ID. All of it is done in the browser.

Azure DevOps treats the same e-mail address as **two accounts**: the personal Microsoft account and the member of your Microsoft Entra tenant ("Default Directory"). You create the organization with the personal account and then connect it to the tenant. From then on, you open it as the tenant member.

| Page | URL | What it is |
|---|---|---|
| Profile and organization list | `https://aex.dev.azure.com` | Your profile, a drop-down to switch between **Microsoft account** and the tenant, and the organizations of that account |
| Organization | `https://dev.azure.com/$ADO_ORG` | The organization's projects, and **Organization settings** (bottom left) |
| Project | `https://dev.azure.com/$ADO_ORG/$ADO_PROJECT` | The project, and **Project settings** (bottom left; a different page from **Organization settings**) |

### Basic commands

1. Set the names in your shell. Write the same values in [Write the settings](../getting-started.md#write-the-settings) later.
   ```bash
   # Application repository
   GITHUB_OWNER=Otazoman
   GITHUB_REPO=multipleclouds-api-app
   FRONTEND_REPO=multipleclouds-frontend-app   # only for frontendCicd (owner is $GITHUB_OWNER)
   # Azure DevOps
   ADO_ORG=otazoman-multicloud
   ADO_PROJECT=multicloud-api
   ```
2. In the Azure portal, check that your account is a **Member** of the tenant: **Microsoft Entra ID** → **Users** → **User type** is **Member** (a guest cannot connect the organization).
3. Create the organization. Open <https://aex.dev.azure.com> and sign in with **the same account** as the Azure portal (from the portal: **Azure DevOps organizations** → **My Azure DevOps Organizations**). Choose **Create new organization** → **Continue**. Name: `$ADO_ORG`. Choose a region (for example East Asia) → **Continue**. No Azure subscription is needed.
4. Create the project. On **Create a project to get started**, set Project name to `$ADO_PROJECT`, keep **Visibility** as **Private**, and choose **Create project**.
5. Connect the organization to the tenant. Select `$ADO_ORG` in the breadcrumb → **Organization settings** → **Microsoft Entra** → **Connect directory** → select the tenant → **Connect**. Choose **Sign out** if asked. Nothing in the organization is deleted.
6. Open the organization as the tenant member. Open `https://dev.azure.com/$ADO_ORG` **directly** and sign in with the same e-mail address (choose the work or school account if asked). The project `$ADO_PROJECT` is shown, and **Organization settings** → **Microsoft Entra** shows the tenant name. Bookmark the URL. The list on <https://aex.dev.azure.com> can stay empty; do not create the organization again.
7. Connect GitHub from the project. Open `https://dev.azure.com/$ADO_ORG/$ADO_PROJECT` → **Project settings** → **Boards** → **GitHub connections** → **New connection** → **GitHub**, sign in to GitHub as `$GITHUB_OWNER`, and authorize. Install the app with **Only select repositories** → `$GITHUB_REPO` (and `$FRONTEND_REPO` if you use `frontendCicd`), and select the same repositories in Azure DevOps. Save.
   Do not start from <https://github.com/apps/azure-pipelines> (see [If an error occurs](#if-an-error-occurs-1)).
8. Check the service connection used by the pipelines. In **Project settings** → **Pipelines** → **Service connections**, a connection named `github.com_$GITHUB_OWNER` (for example `github.com_Otazoman`) with the type **GitHub — using azure pipelines app** must be listed. Its name is the value for the cdktn config. If you use `frontendCicd`, add `$FRONTEND_REPO` to the **Repository access** of this connection's GitHub App (Azure Pipelines): GitHub **Settings** → **Applications** → **Installed GitHub Apps** → **Azure Pipelines** → **Configure**. With the CLI (signed in as the tenant member with `az login`):
   ```bash
   az devops service-endpoint list --organization "https://dev.azure.com/$ADO_ORG" \
     --project "$ADO_PROJECT" \
     --query "[].{name:name, type:type, auth:authorization.scheme}" --output table
   ```
9. Add the service principal that runs cdktn to the organization. Creating the build agent pool (Managed DevOps Pool) registers it in the organization, so the identity of cdktn (`ARM_CLIENT_ID`) must be a member with the permissions below.
   1. Print its display name on the host (run `az login` first; the value of `ARM_CLIENT_ID` is not printed).
      ```bash
      cd <repository root>
      ARM_CLIENT_ID="$(grep '^ARM_CLIENT_ID=' .env.<env> | cut -d= -f2- | tr -d "\"'")"
      az ad sp show --id "$ARM_CLIENT_ID" --query displayName --output tsv
      unset ARM_CLIENT_ID
      ```
   2. `https://dev.azure.com/$ADO_ORG` → **Organization settings** → **Users** → **Add users**. Set **Users or Service Principals** to the display name, **Access level** to **Basic**, **Add to projects** to `$ADO_PROJECT`, and **Azure DevOps Groups** to **Project Administrators**, then choose **Add**.
   3. **Organization settings** → **Pipelines** → **Agent pools** → **Security** → **Add**: the service principal, role **Administrator**.
   4. **Project settings** → **Service connections** → `github.com_$GITHUB_OWNER` → **⋮** → **Security** → **User permissions** (tab **Project**) → **Add**: the service principal, role **Administrator** (this permits the pipeline to use the connection). Leave **Pipeline permissions** as it is.
10. Register the resource providers of the build agents. Once per subscription, before the first deploy of the Azure CI/CD. Use the Azure CLI signed in with your account (Cloud Shell also works).
    ```bash
    az provider register --namespace Microsoft.DevOpsInfrastructure
    az provider register --namespace Microsoft.DevCenter
    for ns in Microsoft.DevOpsInfrastructure Microsoft.DevCenter; do
      until [ "$(az provider show --namespace "$ns" --query registrationState -o tsv 2>/dev/null)" = "Registered" ]; do
        echo "$ns: waiting..."; sleep 30
      done
      echo "$ns: Registered"
    done
    ```
    Success: both show `Registered`. Registration usually takes a few minutes (up to about 15).
11. Write the object ID of the **DevOpsInfrastructure** service principal to `.env.<env>`. Once per Microsoft Entra tenant (environments in the same tenant use the same value). Print it on the host after step 10. If nothing is printed, wait a few minutes and run it again.
    ```bash
    az ad sp list --display-name DevOpsInfrastructure --query "[0].id" -o tsv
    ```
    Add `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID=<object ID>` to `.env.<env>`. If the container is already running, pass the value as described in [Create the environment file and start the container](../getting-started.md#create-the-environment-file-and-start-the-container), step 9.
12. Add `azure-pipelines.yml` to the application repository (build, push to the ACR, `az containerapp update`). cdktn creates the pipeline, its variables and its permissions. The pipeline starts on pushes to `cicdTrigger.branches`.

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| The page "Setup your Azure Pipelines project" opens | The GitHub App was started from `azure-pipelines`. That page creates a new organization | Close it without choosing **Continue**, and connect from step 7 |
| `github.com_$GITHUB_OWNER` is not in the list in step 8 | The service connection does not exist | **Pipelines** → **Create Pipeline** → **GitHub**, select `$GITHUB_REPO`, and approve the app. Close **Configure your pipeline** without saving (cdktn creates the pipeline) |
| The first deploy reports missing Azure CI/CD permissions | The service principal lacks a permission | Check steps 9.3 and 9.4, add the missing permission, and deploy again |
| Creating the Managed DevOps Pool fails | `AZURE_DEVOPS_INFRASTRUCTURE_PRINCIPAL_ID` is missing or the permission is missing | Do step 11 and write the value in `.env.<env>` |

### Notes

- Steps 9.3 and 9.4 are the expected minimum permissions.
- The service principal lets the Managed DevOps Pool join its agents to the VNet. cdktn assigns Reader and Network Contributor on the VNet itself before it creates the pool.
- The frontend's Azure connection (the Azure DevOps service connection `frontend-deploy`, workload identity federation) is created by cdktn. No manual step is needed.
- Write the organization, project and service connection name (`organization`, `project`, `githubServiceConnectionName`) in [Write the settings](../getting-started.md#write-the-settings).

## Permissions

The roles that the cdktn identity (`ARM_CLIENT_ID`) assigns, and where they are used. Assigning roles requires **Owner** or **User Access Administrator**.

| Target | Role | Used for |
|---|---|---|
| Key Vault (created with Azure Database) | `Key Vault Secrets Officer` on the vault, for the cdktn identity | Secrets (for example the database passwords) |
| Frontend Key Vault (`LETS_ENCRYPT` only, `src/config/frontend/azure/keyvault.ts`) | `Key Vault Secrets Officer` for the cdktn identity (added by the construct); `Key Vault Secrets User` for the gateway's identity | Certificates |
| Certificate renewal job (`src/constructs/container/azurecertjob.ts`) | `DNS Zone Contributor` on the public zone; `Key Vault Certificates Officer` on the vault | Let's Encrypt renewal (`src/stacks/frontend/azure/staticsites.ts`) |
| CI/CD build agents | `AcrPush` on the ACR; Contributor on the target Container App | Pushing and updating the image |
| CI/CD Container App | `AcrPull` on the ACR | Pulling the image |
| CI/CD DevOpsInfrastructure | Reader and Network Contributor on the VNet (assigned automatically by cdktn after step 9) | Connecting the agents to the VNet |
