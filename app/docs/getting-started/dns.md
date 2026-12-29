# Delegate the public DNS subdomains

[日本語](dns.ja.md) · [Getting started](../getting-started.md)

Each cloud hosts its own subdomain (for example `awstest.example.com`). After the public zones (`features.dns`) are created, delegate them from the parent zone.

## Automatic delegation

**When**: The parent zone is in Route 53 of **another AWS account**. cdktn writes the NS records of every public zone into the parent zone during the deploy (`src/shared/publicdnsdelegation.ts`). No manual registration is needed. Set it up once.

### Basic commands

1. Check that the cdktn IAM user is the same in the container and on the host. Compare the first 8 characters of the access key ID (do not print the secret key).
   ```bash
   aws sts get-caller-identity --query Arn --output text   # host
   aws configure get aws_access_key_id | cut -c1-8          # host
   echo "${AWS_ACCESS_KEY_ID:0:8}"                           # cdktn container
   ```
   Success: the host and the container show the same 8 characters. The container has no AWS CLI, so there you print the environment variable.
2. In the **parent account**, create the role `cdktn-ns-delegation`. Use the trust policy and the permission policy in [Permissions](#permissions). List in the permission policy the subdomains of every environment that uses the parent zone. Also list the frontend public name when the frontend uses `delegateFromParent` ([configuration/frontend.md](../configuration/frontend.md#public-name-publicname)).
3. In the **cdktn account**, let the cdktn IAM user assume the role. Not needed when `AdministratorAccess` is granted directly or through a group. Run with credentials that can change IAM.
   ```bash
   USER_NAME=<cdktn IAM user>
   PARENT_ACCOUNT_ID=<parent account ID>   # 12 digits
   cat > assume-ns-role.json <<EOF
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": "sts:AssumeRole",
       "Resource": "arn:aws:iam::${PARENT_ACCOUNT_ID}:role/cdktn-ns-delegation"
     }]
   }
   EOF
   aws iam put-user-policy --user-name "$USER_NAME" \
     --policy-name assume-cdktn-ns-delegation \
     --policy-document file://assume-ns-role.json
   ```
4. Check (as the cdktn IAM user). An expiration time is printed on success.
   ```bash
   aws sts assume-role \
     --role-arn "arn:aws:iam::${PARENT_ACCOUNT_ID}:role/cdktn-ns-delegation" \
     --role-session-name check --query 'Credentials.Expiration' --output text
   ```
5. For each environment, write the role and the parent zone into `state/<env>/parent-dns.json` (not in Git). It is read at every synthesis, so the container does not need a restart.
   ```bash
   cat > state/dev/parent-dns.json <<'EOF'
   { "roleArn": "arn:aws:iam::<parent account ID>:role/cdktn-ns-delegation",
     "hostedZoneId": "<parent zone ID>" }
   EOF
   ```

### If an error occurs

| Message | Cause | Fix |
|---|---|---|
| `AccessDenied` in step 4 | The `Principal` of the trust policy, or the `Resource` of the step 3 policy, is wrong | Check the IAM user in `Principal` and the 12-digit account ID |
| A synth warning (no `parent-dns.json`) | The file is not written, or the role is not created yet | Do step 5. If you cannot, follow [Manual delegation](#manual-delegation) |

### Notes

- cdktn assumes the role of the parent account with its own AWS credentials (`AWS_ACCESS_KEY_ID` of the container).
- The NS records have a TTL of 60. They overwrite records of the same name registered by hand, and are deleted on destroy.
- `parent-dns.json` is not in Git, because the ARN contains the account ID.

## Manual delegation

**When**: The parent zone is not in Route 53 of another AWS account, or the role and the file (`state/<env>/parent-dns.json`) are not set up. When certificates wait for DNS validation (the AWS-managed certificate, the Azure Let's Encrypt job), register the NS records during the deploy.

### Basic commands

1. Get the name servers of each subdomain (host).
   ```bash
   # AWS (Route 53)
   SUB_DOMAIN="awstest.example.com"
   aws route53 list-hosted-zones-by-name --dns-name "$SUB_DOMAIN" \
     --query "HostedZones[0].Id" --output text \
     | xargs -I {} aws route53 get-hosted-zone --id {} \
         --query "DelegationSet.NameServers" --output text

   # Google Cloud (Cloud DNS) - note the trailing dot
   SUB_DOMAIN="googletest.example.com."
   gcloud dns managed-zones list --project="$PROJECT" \
     --filter="dnsName=$SUB_DOMAIN" --format="value(nameServers.list())"

   # Azure DNS
   SUB_DOMAIN="azuretest.example.com"
   az network dns zone show -g "your-resource-group" -n "$SUB_DOMAIN" \
     --query "nameServers" -o tsv
   ```
2. Register them as NS records in the parent zone (example: Route 53, host).
   ```bash
   PARENT_ZONE_ID=your-parent-zone-id
   SUB_DOMAIN="awstest.example.com"
   SUB_NS="ns-1.example.net ns-2.example.org"   # name servers from above

   aws route53 change-resource-record-sets \
     --hosted-zone-id "$PARENT_ZONE_ID" \
     --change-batch "{
       \"Comment\": \"Update NS for $SUB_DOMAIN\",
       \"Changes\": [{
         \"Action\": \"UPSERT\",
         \"ResourceRecordSet\": {
           \"Name\": \"$SUB_DOMAIN.\",
           \"Type\": \"NS\",
           \"TTL\": 60,
           \"ResourceRecords\": [
             $(for ns in $SUB_NS; do echo "{\"Value\": \"$ns\"},"; done | sed '$s/,$//')
           ]
         }
       }]
     }"
   ```

### Notes

- With manual delegation, synth prints a warning. The deploy prints the name servers as outputs `aws-ns-*`, `gcp-ns-*` and `azure-ns-*`.

## Permissions

### Trust policy (role in the parent account)

Only the cdktn IAM user can assume the role. Replace `<cdktn account ID>` and `<cdktn IAM user>`.

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "AWS": "arn:aws:iam::<cdktn account ID>:user/<cdktn IAM user>" },
    "Action": "sts:AssumeRole"
  }]
}
```

### Permission policy (role in the parent account)

Only the NS records of the subdomains can be changed (Route 53 condition keys; names in lowercase without the trailing dot). List the subdomains of every environment that uses the parent zone in `ForAllValues`.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "route53:ChangeResourceRecordSets",
      "Resource": "arn:aws:route53:::hostedzone/<parent zone ID>",
      "Condition": {
        "ForAllValues:StringEquals": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": [
            "awstest.example.com", "googletest.example.com", "azuretest.example.com"
          ],
          "route53:ChangeResourceRecordSetsRecordTypes": ["NS"],
          "route53:ChangeResourceRecordSetsActions": ["CREATE", "UPSERT", "DELETE"]
        }
      }
    },
    {
      "Effect": "Allow",
      "Action": ["route53:GetHostedZone", "route53:ListResourceRecordSets"],
      "Resource": "arn:aws:route53:::hostedzone/<parent zone ID>"
    },
    {
      "Effect": "Allow",
      "Action": "route53:GetChange",
      "Resource": "arn:aws:route53:::change/*"
    }
  ]
}
```
