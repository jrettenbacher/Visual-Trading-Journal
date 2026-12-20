// Alarme per E-Mail: Betriebsereignisse des Workers (Log Analytics) und
// Neustarts der Web-App (Metriken). Die Ereignisse schreibt der Worker als
// JSON-Zeilen mit "vtj":"ops" (apps/worker/src/ops/events.ts).
param location string
param prefix string
param workspaceId string
@description('Empfänger der Alarme.')
param alertEmail string
@description('Container App der Web-App; leer = Metrik-Alarme noch nicht anlegen.')
param webAppId string = ''

resource actionGroup 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: '${prefix}-alarme'
  location: 'global'
  properties: {
    groupShortName: 'vtj-alarm'
    enabled: true
    emailReceivers: [
      { name: 'eigentuemer', emailAddress: alertEmail, useCommonAlertSchema: true }
    ]
  }
}

// Gemeinsamer Anfang aller Abfragen: nur die Betriebsereignisse des Workers.
var ops = '''
ContainerAppConsoleLogs_CL
| where Log_s has '"vtj":"ops"'
| extend e = parse_json(Log_s)
| extend level = tostring(e.level), event = tostring(e.event)
'''

var logAlerts = [
  {
    name: 'fehler'
    displayName: 'VTJ: Fehler im Betrieb'
    description: 'Flex-Abruf endgültig fehlgeschlagen (Token, Query, Datei) oder ein Worker-Befehl (run-once, backup, restore-test, migrate) ist mit Fehler beendet worden. Details in der Spalte message.'
    severity: 1
    query: '${ops}| where level == "error"\n| summarize n = count(), message = take_any(tostring(e.message)) by event'
    dimensions: ['event']
    operator: 'GreaterThan'
    threshold: 0
    frequency: 'PT15M'
    window: 'PT15M'
  }
  {
    name: 'token-laeuft-ab'
    displayName: 'VTJ: Flex-Token läuft ab'
    description: 'Ein Flex-Token läuft in höchstens 14 Tagen ab. Im IBKR Client Portal einen neuen Token (auf die NAT-IP beschränkt) erzeugen und in der App unter Verbindungen ersetzen.'
    severity: 2
    query: '${ops}| where event == "token.expiring"\n| summarize n = count(), daysLeft = min(toint(e.daysLeft)) by label = tostring(e.label)'
    dimensions: ['label']
    operator: 'GreaterThan'
    threshold: 0
    frequency: 'PT1H'
    window: 'PT1H'
  }
  {
    name: 'import-ueberfaellig'
    displayName: 'VTJ: Import überfällig'
    description: 'Seit mehr als 36 Stunden kein erfolgreicher Flex-Import für eine Verbindung. In der App unter Verbindungen den letzten Fehler ansehen.'
    severity: 2
    query: '${ops}| where event == "flex.sync.stale"\n| summarize n = count(), hours = max(toint(e.hoursSinceSync)) by label = tostring(e.label)'
    dimensions: ['label']
    operator: 'GreaterThan'
    threshold: 0
    frequency: 'PT1H'
    window: 'PT1H'
  }
  {
    name: 'worker-still'
    displayName: 'VTJ: Worker läuft nicht'
    description: 'Seit zwei Stunden kein vollständiger Lauf des Worker-Jobs (alle 10 Minuten geplant). Im Portal unter Container Apps Job vtj-prod-worker den Ausführungsverlauf ansehen.'
    severity: 1
    query: '${ops}| where event == "worker.run.completed"\n| summarize n = count()'
    dimensions: []
    operator: 'LessThan'
    threshold: 1
    frequency: 'PT1H'
    window: 'PT2H'
  }
  {
    name: 'backup-fehlt'
    displayName: 'VTJ: Keine Datenbanksicherung'
    description: 'Seit zwei Tagen keine erfolgreiche Sicherung (täglich 02:30 UTC). Im Portal unter Container Apps Job vtj-prod-backup den Ausführungsverlauf ansehen.'
    severity: 2
    query: '${ops}| where event == "backup.succeeded"\n| summarize n = count()'
    dimensions: []
    operator: 'LessThan'
    threshold: 1
    frequency: 'PT6H'
    window: 'P2D'
  }
]

resource rules 'Microsoft.Insights/scheduledQueryRules@2023-12-01' = [
  for a in logAlerts: {
    name: '${prefix}-${a.name}'
    location: location
    properties: {
      displayName: a.displayName
      description: a.description
      severity: a.severity
      enabled: true
      scopes: [workspaceId]
      evaluationFrequency: a.frequency
      windowSize: a.window
      // Ein Alarm bleibt offen, bis die Bedingung nicht mehr zutrifft: eine
      // E-Mail beim Auslösen und eine beim Beheben, nicht alle 15 Minuten.
      autoMitigate: true
      // Die Tabelle entsteht erst mit den ersten Logs einer neuen Umgebung.
      skipQueryValidation: true
      criteria: {
        allOf: [
          {
            query: a.query
            timeAggregation: 'Total'
            metricMeasureColumn: 'n'
            operator: a.operator
            threshold: a.threshold
            dimensions: [for d in a.dimensions: { name: d, operator: 'Include', values: ['*'] }]
            failingPeriods: { numberOfEvaluationPeriods: 1, minFailingPeriodsToAlert: 1 }
          }
        ]
      }
      actions: { actionGroups: [actionGroup.id] }
    }
  }
]

resource webRestarts 'Microsoft.Insights/metricAlerts@2018-03-01' = if (!empty(webAppId)) {
  name: '${prefix}-web-neustarts'
  location: 'global'
  properties: {
    description: 'Die Web-App startet wiederholt neu (Health-Probe /api/health schlägt fehl oder der Container stürzt ab).'
    severity: 1
    enabled: true
    scopes: [webAppId]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'neustarts'
          metricNamespace: 'Microsoft.App/containerApps'
          metricName: 'RestartCount'
          timeAggregation: 'Total'
          operator: 'GreaterThan'
          threshold: 2
        }
      ]
    }
    actions: [{ actionGroupId: actionGroup.id }]
  }
}

resource webDown 'Microsoft.Insights/metricAlerts@2018-03-01' = if (!empty(webAppId)) {
  name: '${prefix}-web-ohne-replik'
  location: 'global'
  properties: {
    description: 'Die Web-App hat seit 15 Minuten keine laufende Replik.'
    severity: 1
    enabled: true
    scopes: [webAppId]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    autoMitigate: true
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'repliken'
          metricNamespace: 'Microsoft.App/containerApps'
          metricName: 'Replicas'
          timeAggregation: 'Maximum'
          operator: 'LessThan'
          threshold: 1
        }
      ]
    }
    actions: [{ actionGroupId: actionGroup.id }]
  }
}

output actionGroupId string = actionGroup.id
