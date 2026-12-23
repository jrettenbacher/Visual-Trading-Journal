# Betrieb: Sicherungen, Alarme, Logs und Kosten

Alles hier steht in Bicep (`infra/`) und wird mit **Deploy Azure** ausgerollt. Von Hand zu
tun ist nur, was unter [Einmalig von Hand](#einmalig-von-hand) steht.

## Überblick

| Was                       | Wie                                                                  | Wann                             |
| ------------------------- | -------------------------------------------------------------------- | -------------------------------- |
| Backups von Azure         | PostgreSQL Flexible Server, Wiederherstellung auf die Minute         | laufend, 14 Tage                 |
| Eigene Sicherung          | Job `vtj-prod-backup`: `pg_dump` in den Storage Account              | täglich 02:30 UTC, 35 Tage       |
| Sicherung vor Migrationen | Deploy startet `vtj-prod-backup` vor dem Migrations-Job              | bei jedem Deployment             |
| Wiederherstellungstest    | Job `vtj-prod-restore-test`: neueste Sicherung einspielen und prüfen | am 1. des Monats, 04:00 UTC      |
| Alarme                    | Azure Monitor, E-Mail an `ALERT_EMAIL`                               | laufend                          |
| Logs                      | Log Analytics `vtj-prod-logs`, höchstens 0,5 GB am Tag               | 30 Tage                          |
| Kosten                    | Monatsbudget 150 und Budget über die ganze Gutschrift (2.400)        | E-Mail an `BUDGET_CONTACT_EMAIL` |

## Alarme

Der Worker schreibt Betriebsereignisse als JSON-Zeilen mit `"vtj":"ops"` in sein Log
(`apps/worker/src/ops/events.ts`). Azure Monitor fragt sie in Log Analytics ab und schickt
eine E-Mail an die Aktionsgruppe `vtj-prod-alarme`. Jeder Alarm meldet sich einmal beim
Auslösen und einmal, wenn er behoben ist, nicht bei jeder Prüfung.

| Alarm                         | Löst aus, wenn                                                                           | Was tun                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| VTJ: Fehler im Betrieb        | ein Flex-Abruf endgültig scheitert (Token, Query, Datei) oder ein Worker-Befehl abbricht | Meldung in der E-Mail lesen; Flex-Fehler stehen auch in der App unter Verbindungen |
| VTJ: Flex-Token läuft ab      | ein Token in höchstens 14 Tagen abläuft                                                  | im IBKR Client Portal neuen Token (IP 20.218.67.37) erzeugen, in der App ersetzen  |
| VTJ: Import überfällig        | eine Verbindung seit 36 Stunden keinen erfolgreichen Import hatte                        | Verbindungen öffnen, letzten Fehler ansehen, „Aktualisieren“                       |
| VTJ: Worker läuft nicht       | zwei Stunden lang kein vollständiger Lauf des Workers (geplant alle 10 Minuten)          | Portal: Container Apps Job `vtj-prod-worker` → Ausführungsverlauf                  |
| VTJ: Keine Datenbanksicherung | zwei Tage lang keine erfolgreiche Sicherung                                              | Portal: Job `vtj-prod-backup` → Ausführungsverlauf, Logs                           |
| Web-App startet neu           | mehr als 2 Neustarts in 15 Minuten (Health-Probe `/api/health` oder Absturz)             | Portal: Container App `vtj-prod-web` → Log stream                                  |
| Web-App ohne Replik           | 15 Minuten keine laufende Replik                                                         | wie oben; ggf. letztes Deployment prüfen                                           |

**Deployments** meldet GitHub: Schlägt **Deploy Azure** fehl, schickt GitHub eine E-Mail
an die Person, die den Lauf ausgelöst hat (bei Merges die Person, die gemergt hat). Dafür
muss unter GitHub → Settings → Notifications → Actions „Only notify for failed workflows“
mit E-Mail aktiv sein.

## Sicherungen und Wiederherstellung

Es gibt zwei unabhängige Wege zurück:

1. **Wiederherstellung auf einen Zeitpunkt** (Azure, 14 Tage): auf die Minute genau, aber
   immer als _neuer_ Server.
2. **Eigene Sicherungen** (`pg_dump`, 35 Tage, georedundant in Germany West Central und
   Germany North): überstehen auch das Löschen des Servers. Neben jeder Sicherung liegt ein
   Manifest mit Zeilenzahlen je Tabelle und Prüfsumme. Die Flex-Tokens sind darin nur
   verschlüsselt enthalten; der Schlüssel liegt im Key Vault.

Der monatliche **Wiederherstellungstest** spielt die neueste Sicherung in die
Wegwerf-Datenbank `vtj_restore_test` auf demselben Server ein, vergleicht Tabellen,
Zeilenzahlen und den Migrationsstand mit dem Manifest und löscht die Datenbank wieder.
Schlägt er fehl, kommt der Alarm „Fehler im Betrieb“. Von Hand starten:

```bash
az containerapp job start -n vtj-prod-restore-test -g vtj-prod
```

### Fall A: Daten in der App sind kaputt (Server läuft)

Der Notfall-Job setzt die Produktionsdatenbank auf die **neueste** Sicherung zurück:

```bash
az containerapp job start -n vtj-prod-notfall-restore -g vtj-prod
```

Ablauf: Sicherung laden und Prüfsumme prüfen → zuerst in der Wegwerf-Datenbank testen →
den aktuellen (kaputten) Stand zusätzlich sichern → in einer einzigen Transaktion alle
App-Tabellen löschen und die Sicherung einspielen → Zeilenzahlen prüfen. Scheitert ein
Schritt, bleibt die Datenbank unverändert. Danach einmal `vtj-prod-migrate` starten
(oder **Deploy Azure** erneut ausführen), falls die Sicherung älter als die letzte
Migration ist. Nutzereingaben (Stimmung, Kommentare) seit der Sicherung gehen verloren;
Flex-Daten holt der nächste Import wieder.

Für eine **ältere** Sicherung den Namen nachschlagen (Portal → Storage Account
`vtjprodbak…` → Container `db-backups` → `vtj/<Jahr>/<Monat>/`) und den Job einmalig
umstellen; das nächste Deployment setzt ihn zurück:

```bash
az containerapp job update -n vtj-prod-notfall-restore -g vtj-prod \
  --args restore vtj/2027/01/vtj-2027-01-14T02-30-00Z.dump --yes
az containerapp job start -n vtj-prod-notfall-restore -g vtj-prod
```

### Fall B: genauer Zeitpunkt nötig oder Server verloren

Im Portal unter dem PostgreSQL-Server **Wiederherstellen** wählen, Zeitpunkt angeben und
einen neuen Server im selben VNet anlegen lassen. Der neue Server hat einen anderen Namen
als in Bicep; die App zeigt weiter auf den alten. Für den Rückweg in die Produktion dann
Claude Code beauftragen („Daten vom wiederhergestellten Server übernehmen“): Sicherung vom
neuen Server ziehen, wie in Fall A einspielen, neuen Server löschen.

### Eine Sicherung herunterladen

Der Storage Account lässt nur das Subnetz der Container Apps zu und keine Kontoschlüssel.
Zum Herunterladen einmalig die eigene IP freigeben und sich die Leserolle geben:

```bash
az storage account network-rule add -g vtj-prod --account-name <vtjprodbak…> --ip-address <deine-ip>
az role assignment create --assignee <deine-email> --role "Storage Blob Data Reader" \
  --scope $(az storage account show -g vtj-prod -n <vtjprodbak…> --query id -o tsv)
```

Danach im Portal unter Container `db-backups` herunterladen. Wiederherstellen lokal mit
`pg_restore --no-owner --no-privileges -d <datenbank> <datei.dump>`. Die Freigabe der IP
nimmt das nächste Deployment wieder zurück.

## Logs

Portal → Log Analytics `vtj-prod-logs` → Logs. Nützliche Abfragen:

```kusto
// Alle Betriebsereignisse der letzten 7 Tage
ContainerAppConsoleLogs_CL
| where TimeGenerated > ago(7d) and Log_s has '"vtj":"ops"'
| extend e = parse_json(Log_s)
| project TimeGenerated, level = tostring(e.level), event = tostring(e.event), e
| order by TimeGenerated desc

// Ausgabe eines Jobs (z. B. Backup) im Klartext
ContainerAppConsoleLogs_CL
| where TimeGenerated > ago(1d) and ContainerJobName_s == "vtj-prod-backup"
| project TimeGenerated, Log_s

// Neustarts und Probe-Fehler der Web-App
ContainerAppSystemLogs_CL
| where TimeGenerated > ago(1d) and ContainerAppName_s == "vtj-prod-web"
| project TimeGenerated, Log_s
```

Der Workspace nimmt höchstens 0,5 GB am Tag an (`logDailyCapGb` in `infra/main.bicep`);
ist das erreicht, fehlen bis Mitternacht UTC Logs und damit auch Alarme. Bei normalem
Betrieb fallen wenige MB am Tag an.

## Kosten

- **Monatsbudget** `vtj-prod-budget` (150 in der Abrechnungswährung): E-Mail bei 50 %,
  80 % und 100 % des tatsächlichen Verbrauchs und wenn die Prognose 100 % erreicht.
- **Gutschrift-Budget** `vtj-prod-gutschrift` (2.400 für Dezember 2026 bis November 2027):
  E-Mail bei 50 %, 75 % und 90 % und wenn die Prognose die Gutschrift übersteigt. Die
  Warnung bei 90 % oder spätestens im Oktober 2027 ist der Anlass, über den Betrieb nach
  der Gutschrift zu entscheiden (Variante A mit VM, siehe Projektplan).
- Budgets zählen in der Abrechnungswährung des Abonnements. Ist das Abo in Euro, stehen
  die Beträge entsprechend in Euro; dann `creditAmount` in `infra/main.bicep` anpassen.
- Die Registry behält je Image die neuesten 5 Stände; ältere löscht das Deployment.
- Zusätzliche Kosten für den Betrieb: Storage Account und Jobs für Sicherung und Test
  wenige Cent, Alarmregeln rund 3 € im Monat.

## Indexstände (RUT, SPX)

IBKR liefert im Flex-Bericht keinen Indexstand. Der Worker holt deshalb werktags in der
US-Handelszeit alle 30 Minuten die Kurse der Fonds IWM und SPY von
[Twelve Data](https://twelvedata.com) (`apps/worker/src/quotes`), die Oberfläche rechnet sie
mit einem festen Faktor um und zeigt sie mit „≈“. Übertragen werden nur die beiden Kürzel.

- **Einschalten:** Schlüssel als GitHub Secret `TWELVE_DATA_API_KEY` hinterlegen und
  „Deploy Azure“ starten. Ohne Schlüssel gibt es keinen Abruf, das Feld bleibt leer.
- **Nutzungsrecht:** Der Gratis-Tarif gilt laut Hilfeseite auch für Firmen intern, die
  Preisseite nennt ihn „non-display“. Vor dem Einschalten beim Anbieter bestätigen lassen.
- **Einmal im Jahr** die Faktoren in `packages/core/src/index-proxy.ts` gegen die echten
  Indexstände prüfen.
- Schlägt ein Abruf fehl, steht „Fondskurse nicht aktualisiert“ im Log, der letzte Kurs bleibt
  mit seinem Zeitpunkt sichtbar. Es gibt dafür keinen Alarm.

## Einmalig von Hand

Vor dem ersten Deployment mit diesem Stand (Azure CLI als Owner des Abonnements):

1. **Ressourcen-Provider registrieren.** Die Deploy-Identität darf das nicht selbst:

   ```bash
   for ns in Microsoft.Storage Microsoft.Insights Microsoft.AlertsManagement; do
     az provider register --namespace "$ns"
   done
   ```

   Alternativ im Portal: Abonnement → Ressourcenanbieter → jeweils **Registrieren**.

2. **Optional** eine eigene Alarmadresse als GitHub Variable setzen; ohne sie gehen
   Alarme an `BUDGET_CONTACT_EMAIL`:

   ```bash
   gh variable set ALERT_EMAIL -R jrettenbacher/Visual-Trading-Journal -b <adresse>
   ```

Nach dem Deployment:

3. Azure schickt eine E-Mail „Sie wurden der Aktionsgruppe vtj-prod-alarme hinzugefügt“.
   Im Portal unter Monitor → Warnungen → Aktionsgruppen → `vtj-prod-alarme` →
   **Aktionsgruppe testen** prüfen, dass die Test-Mail ankommt (nicht im Spam).
4. In der Zusammenfassung des Deploy-Laufs prüfen, dass „Sicherung vor den Migrationen:
   success“ steht. Steht dort `failure`, ist das beim ersten Mal meist die Rechtevergabe
   auf dem Storage Account, die einige Minuten braucht: dann
   `az containerapp job start -n vtj-prod-backup -g vtj-prod` nach 10 Minuten wiederholen.
5. Einmal den Wiederherstellungstest von Hand starten (Befehl oben) und im Portal unter
   dem Job → Ausführungsverlauf prüfen, dass er erfolgreich ist.
6. GitHub-Benachrichtigungen für fehlgeschlagene Workflows prüfen (siehe Alarme).

## Go-live-Checkliste

- [ ] Konto unter `/signup` angelegt, 2FA eingerichtet, Wiederherstellungscodes abgelegt
- [ ] Alle Flex-Verbindungen eingetragen, Token auf die NAT-IP beschränkt, Ablaufdatum
      der Tokens in der App hinterlegt (sonst keine Ablaufwarnung)
- [ ] Historie je Verbindung vollständig („vollständig seit …“ unter Verbindungen)
- [ ] Abgleich mit IBKR am Depot ohne Warnung
- [ ] Test-Mail der Aktionsgruppe angekommen
- [ ] Erste Sicherung und ein Wiederherstellungstest erfolgreich
- [ ] Budget-E-Mails kommen an (erste kommt bei 50 % des Monatsbudgets)
