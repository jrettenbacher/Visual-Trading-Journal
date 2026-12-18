# Azure einrichten und ausrollen

Die gesamte Infrastruktur steht in `infra/main.bicep`. Ein Merge auf `main` löst nach grünem
CI den Workflow **Deploy Azure** aus. GitHub meldet sich per OIDC bei Azure an, es gibt kein
gespeichertes Azure-Passwort.

## Was angelegt wird

<<<<<<< HEAD
| Ressource                             | Zweck                                                         | Größe                    |
| ------------------------------------- | ------------------------------------------------------------- | ------------------------ |
| Container Apps Umgebung (im VNet)     | Laufzeit für Web-App und Jobs                                 | Consumption              |
| Container App `vtj-prod-web`          | Web-App mit HTTPS-Zertifikat von Azure                        | 0,5 vCPU, 1 GB, 1 Replik |
| Container Apps Job `vtj-prod-worker`  | alle 10 Minuten; täglicher Import ab 07:30 Uhr deutscher Zeit | 0,5 vCPU, 1 GB           |
| Container Apps Job `vtj-prod-migrate` | Datenbankmigrationen bei jedem Deployment                     | 0,25 vCPU                |
| PostgreSQL Flexible Server 17         | Datenbank, nur im privaten Subnetz, Backups 14 Tage           | B1ms, 32 GB              |
| Key Vault                             | Datenbank-URL, Auth-Geheimnis, Token-Schlüssel                | Standard                 |
| NAT Gateway mit statischer IP         | eine feste ausgehende Adresse für die Flex-Tokens             | Standard                 |
| Container Registry                    | Images                                                        | Basic                    |
| Log Analytics                         | Logs                                                          | 30 Tage                  |
| Budget                                | Warnung bei 80 % und bei erwarteten 100 % von 150 im Monat    |                          |
=======
| Ressource                             | Zweck                                                      | Größe                    |
| ------------------------------------- | ---------------------------------------------------------- | ------------------------ |
| Container Apps Umgebung (im VNet)     | Laufzeit für Web-App und Jobs                              | Consumption              |
| Container App `vtj-prod-web`          | Web-App mit HTTPS-Zertifikat von Azure                     | 0,5 vCPU, 1 GB, 1 Replik |
| Container Apps Job `vtj-prod-worker`  | täglicher Lauf 06:30 UTC (07:30 MEZ)                       | 0,5 vCPU, 1 GB           |
| Container Apps Job `vtj-prod-migrate` | Datenbankmigrationen bei jedem Deployment                  | 0,25 vCPU                |
| PostgreSQL Flexible Server 17         | Datenbank, nur im privaten Subnetz, Backups 14 Tage        | B1ms, 32 GB              |
| Key Vault                             | Datenbank-URL, Auth-Geheimnis, Token-Schlüssel             | Standard                 |
| NAT Gateway mit statischer IP         | eine feste ausgehende Adresse für die Flex-Tokens          | Standard                 |
| Container Registry                    | Images                                                     | Basic                    |
| Log Analytics                         | Logs                                                       | 30 Tage                  |
| Budget                                | Warnung bei 80 % und bei erwarteten 100 % von 150 im Monat |                          |
>>>>>>> origin/main

Alle Container nutzen eine Managed Identity; sie liest die Geheimnisse aus dem Key Vault
und die Images aus der Registry.

## Einmalige Einrichtung

Voraussetzungen: Azure CLI (`az login` mit einem Konto, das im Abonnement mit der
Partner-Gutschrift Owner ist), GitHub CLI (`gh auth login`), openssl.

```bash
./infra/bootstrap.sh <subscription-id> <deine-email>
```

Das Skript

1. registriert die nötigen Ressourcen-Provider,
2. legt die Ressourcengruppe `vtj-prod` in Germany West Central an,
3. legt die App-Registrierung `vtj-github-deploy` mit OIDC-Vertrauen für das GitHub
   Environment `production` an und gibt ihr auf der Ressourcengruppe die Rollen
   _Contributor_ und _Role Based Access Control Administrator_,
4. erzeugt zufällige Geheimnisse (`POSTGRES_ADMIN_PASSWORD`, `BETTER_AUTH_SECRET`,
   `TOKEN_ENCRYPTION_KEY`) als GitHub Secrets und setzt die GitHub Variablen
   (`AZURE_*`, `ALLOWED_SIGNUP_EMAILS`, `BUDGET_CONTACT_EMAIL`).

Danach das erste Deployment starten:

```bash
gh workflow run "Deploy Azure" -R jrettenbacher/Visual-Trading-Journal
```

Das erste Ausrollen dauert wegen der Datenbank rund 15 bis 20 Minuten. Die Zusammenfassung
des Workflow-Laufs zeigt die URL der Web-App und die feste ausgehende IP.

## Nach dem ersten Deployment

1. Die URL öffnen, unter `/signup` mit der freigegebenen E-Mail das Konto anlegen und die
   Zwei-Faktor-Anmeldung einrichten. Die Wiederherstellungscodes sicher ablegen.
2. Die feste IP aus der Zusammenfassung notieren: Jeder Flex-Token wird ab M1 im IBKR Client
   Portal auf diese IP beschränkt.
3. Im Azure-Portal unter _Kostenverwaltung_ eine Erinnerung für Oktober 2027 setzen
   (Partner-Gutschrift läuft am 30. November 2027 aus).

## Ablauf eines Deployments

1. Grundlage ausrollen (Netz, Datenbank, Registry, Key Vault), idempotent.
2. Images `vtj-web` und `vtj-worker` mit dem Commit als Tag bauen und pushen.
3. Web-App und Jobs mit dem neuen Tag ausrollen.
4. Migrations-Job starten und auf Erfolg warten.
5. `/api/health` prüfen.

## Eigene Domain (optional, später)

Container Apps unterstützt eigene Domains mit kostenlosem verwaltetem Zertifikat. Dafür
einen CNAME auf die App-URL und einen TXT-Eintrag zur Bestätigung setzen; die Einbindung
in Bicep folgt, sobald die Domain feststeht. `BETTER_AUTH_URL` muss dann auf die Domain zeigen.

## Kosten

Geschätzt 80 bis 100 € im Monat, davon rund 30 € für das NAT Gateway. Ohne Gutschrift
lässt sich ohne Codeänderung auf eine einzelne VM mit Docker Compose wechseln (ca. 45 bis
55 €), siehe Projektplan.
