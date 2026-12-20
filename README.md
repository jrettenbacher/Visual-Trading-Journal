# Visual Trading Journal

Trading-Journal für Interactive-Brokers-Depots: täglicher Import per Flex Web Service,
Positionen, Trades, Optionen-Cashflows und FIFO-Ergebnisse in EUR oder USD.

## Lokal starten

Voraussetzungen: Node.js 22, pnpm 10, Docker.

```bash
pnpm install
cp .env.example .env          # Werte anpassen, eigene E-Mail in ALLOWED_SIGNUP_EMAILS
pnpm db:up                    # Postgres 17 per Docker Compose
set -a; . ./.env; set +a
pnpm db:migrate
pnpm dev                      # http://localhost:3000
```

Unter `/signup` das Konto anlegen; danach verlangt die App die Einrichtung der
Zwei-Faktor-Anmeldung (TOTP, z. B. Microsoft Authenticator).

## Tests

```bash
pnpm lint && pnpm typecheck
DATABASE_URL=postgres://vtj:vtj@localhost:5432/vtj pnpm test
pnpm build && pnpm --filter @vtj/web test:e2e
```

## Azure

Hosting auf Azure Container Apps mit PostgreSQL Flexible Server, Key Vault und NAT Gateway
in Germany West Central. Einrichtung und Ablauf: [docs/azure-setup.md](docs/azure-setup.md);
Sicherungen, Alarme, Logs und Kosten: [docs/betrieb.md](docs/betrieb.md).

Hinweise für die Arbeit mit Claude Code stehen in [CLAUDE.md](CLAUDE.md).
