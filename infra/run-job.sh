#!/usr/bin/env bash
# Startet einen Container Apps Job und wartet auf das Ergebnis.
#   ./infra/run-job.sh <job-name> <ressourcengruppe> [max-minuten]
# Exit 0 bei Erfolg, 1 bei Fehler oder Zeitüberschreitung. Einzelne Fehler der
# Azure-Schnittstelle bei der Statusabfrage brechen nicht ab, der Job läuft ja
# weiter; erst fünf in Folge gelten als Fehler.
set -euo pipefail

JOB="${1:?Job-Name fehlt}"
RG="${2:?Ressourcengruppe fehlt}"
MAX_MINUTES="${3:-10}"

exec_name=$(az containerapp job start -n "$JOB" -g "$RG" --query name -o tsv)
echo "$JOB: Ausführung $exec_name gestartet"
errors=0
for _ in $(seq 1 $((MAX_MINUTES * 6))); do
  if status=$(az containerapp job execution show -n "$JOB" -g "$RG" \
    --job-execution-name "$exec_name" --query properties.status -o tsv); then
    errors=0
  else
    errors=$((errors + 1))
    echo "$JOB: Statusabfrage fehlgeschlagen ($errors von 5)"
    [ "$errors" -lt 5 ] || exit 1
    sleep 10
    continue
  fi
  echo "$JOB: $status"
  case "$status" in
    Succeeded) exit 0 ;;
    Failed | Stopped | Degraded) exit 1 ;;
  esac
  sleep 10
done
echo "$JOB: Zeitüberschreitung nach $MAX_MINUTES Minuten"
exit 1
