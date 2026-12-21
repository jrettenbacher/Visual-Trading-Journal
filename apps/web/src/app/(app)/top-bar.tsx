import { KpiStrip } from "@/components/kpi-strip";
import { ViewMenu } from "@/components/view-menu";
import type { Portfolio, Selection } from "@/lib/portfolio";
import type { ViewPrefs } from "@/lib/theme";
import { SignOutButton } from "./sign-out-button";
import { ViewSwitcher } from "./view-switcher";

const dateTime = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});

/**
 * Kopfzeile wie in der UI-Referenz: Depot-Umschalter, Anzeigewährung,
 * Aktualisieren, letztes Update und KPI-Leiste.
 */
export function TopBar({
  userName,
  selection,
  portfolio,
  prefs,
}: {
  userName: string;
  prefs: ViewPrefs;
  selection: Selection;
  portfolio: Portfolio | null;
}) {
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-border bg-nav px-4 py-2 text-xs">
      <ViewSwitcher
        options={selection.options}
        current={selection.key}
        currency={selection.currency}
      />
      <div className="hidden text-[11px] sm:block">
        <div className="text-muted">letztes Update</div>
        <div>{portfolio?.lastUpdate ? dateTime.format(portfolio.lastUpdate) : "–"}</div>
      </div>
      {portfolio ? (
        <div className="order-last w-full md:order-none md:w-auto">
          <KpiStrip portfolio={portfolio} />
        </div>
      ) : null}
      {portfolio?.currencyFallback ? (
        <span className="text-[11px] text-warning">
          Keine Kurse nach {selection.currency}, Anzeige in {portfolio.currency}
        </span>
      ) : null}
      <div className="ml-auto flex items-center gap-3 print:hidden">
        <span className="hidden lg:inline">
          Hi, <span data-testid="user-name">{userName}</span>
        </span>
        <ViewMenu theme={prefs.theme} hideAmounts={prefs.hideAmounts} />
        <SignOutButton />
      </div>
    </header>
  );
}
