import { SignOutButton } from "./sign-out-button";

interface Account {
  id: string;
  name: string;
  displayCurrency: "EUR" | "USD";
}

const KPIS = ["Depotwert (NLV)", "KW", "Monat", "Jahr"] as const;

/**
 * Kopfzeile wie in der UI-Referenz: Depot-Umschalter, Anzeigewährung,
 * Aktualisieren, letztes Update und KPI-Leiste. Die Werte kommen ab M1/M3;
 * bis dahin zeigt die Leiste Platzhalter.
 */
export function TopBar({ userName, accounts }: { userName: string; accounts: Account[] }) {
  const current = accounts[0];
  return (
    <header className="flex items-center gap-6 border-b border-border bg-nav px-4 py-2 text-xs">
      <div className="flex items-center gap-3">
        <select
          aria-label="Depot"
          disabled={accounts.length === 0}
          className="rounded bg-transparent font-semibold text-white disabled:text-muted"
          defaultValue={current?.id}
        >
          {accounts.length === 0 ? (
            <option>Kein Depot verbunden</option>
          ) : (
            accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))
          )}
        </select>
        <select
          aria-label="Anzeigewährung"
          disabled={!current}
          defaultValue={current?.displayCurrency ?? "EUR"}
          className="rounded bg-transparent font-semibold text-white disabled:text-muted"
        >
          <option value="EUR">EUR</option>
          <option value="USD">USD</option>
        </select>
        <button
          type="button"
          disabled
          title="Aktualisieren (ab M1)"
          className="text-muted disabled:opacity-50"
        >
          ↻
        </button>
      </div>
      <dl className="flex gap-6">
        <div>
          <dt className="text-muted">letztes Update</dt>
          <dd>–</dd>
        </div>
        {KPIS.map((k) => (
          <div key={k}>
            <dt className="text-muted">{k}</dt>
            <dd>–</dd>
          </div>
        ))}
      </dl>
      <div className="ml-auto flex items-center gap-3">
        <span>
          Hi, <span data-testid="user-name">{userName}</span>
        </span>
        <SignOutButton />
      </div>
    </header>
  );
}
