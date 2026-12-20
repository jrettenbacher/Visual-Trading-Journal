#!/usr/bin/env bash
# Einmalige Einrichtung von Azure und GitHub für das Deployment.
# Voraussetzungen: Azure CLI (az login), GitHub CLI (gh auth login), openssl.
#
#   ./infra/bootstrap.sh <subscription-id> <deine-email>
#
# Legt an: Ressourcengruppe, App-Registrierung mit OIDC-Vertrauen für GitHub
# Actions (ohne Passwort), Rollen auf der Ressourcengruppe, zufällige Geheimnisse
# als GitHub Secrets und die nötigen GitHub Variablen. Mehrfaches Ausführen ist
# unkritisch; vorhandene Geheimnisse werden nicht überschrieben.
set -euo pipefail

SUBSCRIPTION_ID="${1:?Subscription-ID fehlt}"
EMAIL="${2:?E-Mail-Adresse fehlt}"
REPO="${REPO:-jrettenbacher/Visual-Trading-Journal}"
RG="${RG:-vtj-prod}"
LOCATION="${LOCATION:-germanywestcentral}"
APP_NAME="${APP_NAME:-vtj-github-deploy}"

az account set --subscription "$SUBSCRIPTION_ID"
TENANT_ID=$(az account show --query tenantId -o tsv)

echo "Ressourcen-Provider registrieren ..."
for ns in Microsoft.App Microsoft.ContainerRegistry Microsoft.DBforPostgreSQL Microsoft.KeyVault \
  Microsoft.Network Microsoft.OperationalInsights Microsoft.ManagedIdentity Microsoft.Consumption \
  Microsoft.Storage Microsoft.Insights Microsoft.AlertsManagement; do
  az provider register --namespace "$ns" >/dev/null
done

echo "Ressourcengruppe $RG in $LOCATION ..."
az group create -n "$RG" -l "$LOCATION" >/dev/null
RG_ID=$(az group show -n "$RG" --query id -o tsv)

echo "App-Registrierung $APP_NAME ..."
CLIENT_ID=$(az ad app list --display-name "$APP_NAME" --query "[0].appId" -o tsv)
if [ -z "$CLIENT_ID" ]; then
  CLIENT_ID=$(az ad app create --display-name "$APP_NAME" --query appId -o tsv)
fi
az ad sp show --id "$CLIENT_ID" >/dev/null 2>&1 || az ad sp create --id "$CLIENT_ID" >/dev/null
SP_ID=$(az ad sp show --id "$CLIENT_ID" --query id -o tsv)

# GitHub stellt OIDC-Tokens je nach Repo mit klassischem Subject (repo:owner/name:...)
# oder mit unveränderlichen IDs (repo:owner@ownerId/name@repoId:...) aus. Beide anlegen.
REPO_IDS=$(gh api "repos/$REPO" --jq '"\(.owner.login)@\(.owner.id)/\(.name)@\(.id)"')
add_federated_credential() {
  local name="$1" subject="$2"
  if ! az ad app federated-credential list --id "$CLIENT_ID" --query "[?name=='$name']" -o tsv | grep -q .; then
    az ad app federated-credential create --id "$CLIENT_ID" --parameters "{
      \"name\": \"$name\",
      \"issuer\": \"https://token.actions.githubusercontent.com\",
      \"subject\": \"$subject\",
      \"audiences\": [\"api://AzureADTokenExchange\"]
    }" >/dev/null
  fi
}
add_federated_credential github-production "repo:${REPO}:environment:production"
add_federated_credential github-production-ids "repo:${REPO_IDS}:environment:production"

echo "Rollen auf $RG ..."
# Contributor für die Ressourcen, RBAC-Administrator, damit Bicep der
# Managed Identity Zugriff auf Registry und Key Vault geben kann.
for role in "Contributor" "Role Based Access Control Administrator"; do
  az role assignment create --assignee-object-id "$SP_ID" --assignee-principal-type ServicePrincipal \
    --role "$role" --scope "$RG_ID" >/dev/null
done

echo "GitHub Environment, Variablen und Secrets ..."
gh api -X PUT "repos/$REPO/environments/production" >/dev/null
gh variable set AZURE_CLIENT_ID -R "$REPO" -b "$CLIENT_ID"
gh variable set AZURE_TENANT_ID -R "$REPO" -b "$TENANT_ID"
gh variable set AZURE_SUBSCRIPTION_ID -R "$REPO" -b "$SUBSCRIPTION_ID"
gh variable set AZURE_RESOURCE_GROUP -R "$REPO" -b "$RG"
gh variable set ALLOWED_SIGNUP_EMAILS -R "$REPO" -b "$EMAIL"
gh variable set BUDGET_CONTACT_EMAIL -R "$REPO" -b "$EMAIL"
gh variable set ALERT_EMAIL -R "$REPO" -b "$EMAIL"

existing=$(gh secret list -R "$REPO" --json name -q '.[].name')
for name in POSTGRES_ADMIN_PASSWORD BETTER_AUTH_SECRET TOKEN_ENCRYPTION_KEY; do
  if ! grep -qx "$name" <<<"$existing"; then
    gh secret set "$name" -R "$REPO" -b "$(openssl rand -hex 32)"
  fi
done

echo
echo "Fertig. Deployment starten mit:  gh workflow run 'Deploy Azure' -R $REPO"
