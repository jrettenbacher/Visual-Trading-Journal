using 'main.bicep'

// Werte für Produktion. Geheimnisse kommen aus GitHub Secrets (siehe docs/azure-setup.md),
// nie aus dieser Datei.
param location = readEnvironmentVariable('AZURE_LOCATION', 'germanywestcentral')
param environmentName = 'prod'
param allowedSignupEmails = readEnvironmentVariable('ALLOWED_SIGNUP_EMAILS', '')
param budgetContactEmail = readEnvironmentVariable('BUDGET_CONTACT_EMAIL', '')
param monthlyBudget = 150
param alertEmail = readEnvironmentVariable('ALERT_EMAIL', '')
param deployApps = bool(readEnvironmentVariable('DEPLOY_APPS', 'false'))
param imageTag = readEnvironmentVariable('IMAGE_TAG', 'latest')
param postgresAdminPassword = readEnvironmentVariable('POSTGRES_ADMIN_PASSWORD', '')
param betterAuthSecret = readEnvironmentVariable('BETTER_AUTH_SECRET', '')
param tokenEncryptionKey = readEnvironmentVariable('TOKEN_ENCRYPTION_KEY', '')
param twelveDataApiKey = readEnvironmentVariable('TWELVE_DATA_API_KEY', '')
