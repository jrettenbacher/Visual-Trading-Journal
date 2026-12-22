import {
  type AccountInput,
  type CashTransactionInput,
  type CashTransferInput,
  type CoreInput,
  Decimal,
  type Execution,
  type FxRateInput,
  type InstrumentRef,
  type NavInput,
  type OpenPositionInput,
  type PositionTransfer,
  type SplitInput,
} from "@vtj/core";
import type { FlexReport, FlexStatement, Instrument, Trade } from "./parser.ts";

/**
 * Adapter vom Flex-Parser zum Eingabemodell des Rechenkerns. Mehrere
 * Berichte (z. B. Jahresblöcke des Backfills) werden zusammengeführt;
 * Zeilen mit gleichem (Konto, ibkr_key) zählen einmal.
 */

/** Corporate-Action-Typen, die als Split verrechnet werden (Forward/Reverse Split). */
const SPLIT_TYPES = new Set(["FS", "RS"]);

const dec = (v: string | null | undefined, fallback = "0"): Decimal =>
  new Decimal(v == null || v === "" ? fallback : v);
const decOrNull = (v: string | null | undefined): Decimal | null =>
  v == null || v === "" ? null : new Decimal(v);

function putCallOf(v: string | null): "P" | "C" | null {
  if (!v) return null;
  const c = v.trim().toUpperCase();
  if (c === "P" || c === "PUT") return "P";
  if (c === "C" || c === "CALL") return "C";
  return null;
}

function instrumentRef(
  r: Partial<Instrument> & { conid: string },
  known: Map<string, Instrument>,
  fallbackCurrency: string,
): InstrumentRef {
  const k = known.get(r.conid);
  const pick = <K extends keyof Instrument>(key: K): Instrument[K] | null =>
    (r[key] ?? k?.[key] ?? null) as Instrument[K] | null;
  return {
    conid: r.conid,
    assetCategory: pick("assetCategory") ?? "STK",
    symbol: pick("symbol") ?? r.conid,
    currency: pick("currency") ?? fallbackCurrency,
    multiplier: dec(pick("multiplier"), "1"),
    strike: decOrNull(pick("strike")),
    expiry: pick("expiry"),
    putCall: putCallOf(pick("putCall")),
    underlyingConid: pick("underlyingConid"),
    underlyingSymbol: pick("underlyingSymbol"),
  };
}

function baseCurrencyOf(s: FlexStatement): string | null {
  return s.accountInfo?.currency ?? s.navs[0]?.currency ?? s.changeInNav?.currency ?? null;
}

export function toCoreInput(reports: FlexReport | readonly FlexReport[]): CoreInput {
  const list: readonly FlexReport[] = Array.isArray(reports)
    ? (reports as readonly FlexReport[])
    : [reports as FlexReport];
  const accounts = new Map<string, AccountInput>();
  const executions = new Map<string, Execution>();
  const positionTransfers = new Map<string, PositionTransfer>();
  const splits = new Map<string, SplitInput>();
  const splitSeen = new Set<string>();
  const cashTransfers = new Map<string, CashTransferInput>();
  const cashTransactions = new Map<string, CashTransactionInput>();
  const navs = new Map<string, NavInput>();
  const fxRates = new Map<string, FxRateInput>();
  const openPositions = new Map<string, OpenPositionInput>();
  const warnings: string[] = [];
  const derivedRates = new Map<string, FxRateInput>();
  const derive = (
    date: string | null | undefined,
    from: string | null | undefined,
    to: string,
    rate: Decimal | null,
  ) => {
    if (!date || !from || from === to || !rate || rate.lte(0)) return;
    const k = `${date}|${from}|${to}`;
    if (!derivedRates.has(k)) derivedRates.set(k, { date, from, to, rate });
  };

  for (const report of list) {
    for (const s of report.statements) {
      const accountId = s.accountId;
      const base = baseCurrencyOf(s);
      if (!accounts.has(accountId) || base) {
        if (!base) warnings.push(`${accountId}: Basiswährung unbekannt, USD angenommen`);
        accounts.set(accountId, { accountId, baseCurrency: base ?? "USD" });
      }
      const baseCcy = accounts.get(accountId)?.baseCurrency ?? "USD";
      const known = new Map(s.instruments.map((i) => [i.conid, i]));

      const tradeRows: [Trade, boolean][] = [
        ...s.trades.map((t): [Trade, boolean] => [t, false]),
        ...(s.provisionalTrades ?? []).map((t): [Trade, boolean] => [t, true]),
      ];
      for (const [t, provisional] of tradeRows) {
        if (t.levelOfDetail && t.levelOfDetail !== "EXECUTION") continue;
        if (t.quantity == null) continue;
        // Vorläufige Ausführung (Handelsbestätigung) nur, solange die
        // Tagesabrechnung sie nicht schon enthält.
        if (provisional && executions.has(`${accountId}|${t.key}`)) continue;
        const instrument = instrumentRef(t, known, baseCcy);
        const proceeds = dec(t.proceeds);
        const commission = dec(t.ibCommission);
        const taxes = dec(t.taxes);
        const tradeDate = t.tradeDate ?? t.dateTime?.slice(0, 10) ?? t.reportDate;
        if (!tradeDate) {
          warnings.push(`${accountId}: Trade ${t.key} ohne Datum übersprungen`);
          continue;
        }
        if (
          t.ibCommissionCurrency &&
          t.ibCommissionCurrency !== instrument.currency &&
          !commission.isZero() &&
          t.netCash == null
        ) {
          warnings.push(
            `${accountId}: Trade ${t.key} mit Gebühr in ${t.ibCommissionCurrency}, netCash fehlt`,
          );
        }
        derive(tradeDate, instrument.currency, baseCcy, decOrNull(t.fxRateToBase));
        executions.set(`${accountId}|${t.key}`, {
          key: t.key,
          accountId,
          orderId: t.ibOrderID && t.ibOrderID !== "0" ? t.ibOrderID : null,
          instrument,
          dateTime: t.dateTime ?? `${tradeDate}T00:00:00`,
          tradeDate,
          quantity: dec(t.quantity),
          price: dec(t.tradePrice),
          proceeds,
          commission,
          taxes,
          netCash: t.netCash != null ? dec(t.netCash) : proceeds.plus(commission).plus(taxes),
          fxRateToBase: dec(t.fxRateToBase, "1"),
          openClose: t.openCloseIndicator,
          notes: (t.notes ?? "")
            .split(";")
            .map((n) => n.trim())
            .filter(Boolean),
          transactionType: t.transactionType,
          ibkrRealized: decOrNull(t.fifoPnlRealized),
          ...(provisional ? { provisional: true } : {}),
        });
      }

      for (const t of s.transfers) {
        const date = t.date ?? t.dateTime?.slice(0, 10);
        if (!date) continue;
        const out = (t.direction ?? "").toUpperCase() === "OUT";
        const internal = (t.type ?? "").toUpperCase() === "INTERNAL";
        const counterparty = internal ? (t.account ?? null) : null;
        const qty = dec(t.quantity);
        if (t.conid && !qty.isZero() && t.assetCategory !== "CASH") {
          const instrument = instrumentRef({ ...t, conid: t.conid }, known, baseCcy);
          const value =
            decOrNull(t.positionAmount)?.abs() ??
            qty.abs().times(dec(t.transferPrice)).times(instrument.multiplier);
          positionTransfers.set(`${accountId}|${t.key}`, {
            key: t.key,
            accountId,
            instrument,
            dateTime: t.dateTime ?? `${date}T00:00:00`,
            date,
            quantity: out ? qty.abs().neg() : qty.abs(),
            cost: value,
            fxRateToBase: dec(t.fxRateToBase, "1"),
            direction: out ? "OUT" : "IN",
            counterpartyAccountId: counterparty,
          });
        }
        const cash = dec(t.cashTransfer);
        if (!cash.isZero()) {
          cashTransfers.set(`${accountId}|${t.key}`, {
            key: t.key,
            accountId,
            date,
            currency: t.currency ?? baseCcy,
            amount: out ? cash.abs().neg() : cash.abs(),
            fxRateToBase: decOrNull(t.fxRateToBase),
            counterpartyAccountId: counterparty,
            internal,
          });
        }
      }

      for (const c of s.cashTransactions) {
        const date = c.dateTime?.slice(0, 10) ?? c.settleDate ?? c.reportDate;
        if (!date) continue;
        derive(date, c.currency, baseCcy, decOrNull(c.fxRateToBase));
        cashTransactions.set(`${accountId}|${c.key}`, {
          key: c.key,
          accountId,
          type: c.type ?? "",
          description: c.description,
          date,
          dateTime: c.dateTime ?? `${date}T00:00:00`,
          currency: c.currency,
          amount: dec(c.amount),
          fxRateToBase: decOrNull(c.fxRateToBase),
          conid: c.conid,
          symbol: c.symbol,
        });
      }

      for (const n of s.navs) {
        navs.set(`${accountId}|${n.reportDate}`, {
          accountId,
          date: n.reportDate,
          total: dec(n.total),
          cash: decOrNull(n.cash),
        });
      }

      for (const r of s.conversionRates) {
        fxRates.set(`${r.reportDate}|${r.fromCurrency}|${r.toCurrency}`, {
          date: r.reportDate,
          from: r.fromCurrency,
          to: r.toCurrency,
          rate: dec(r.rate),
        });
      }

      for (const p of s.openPositions) {
        if (p.levelOfDetail === "LOT") continue;
        const pos = instrumentRef(p, known, baseCcy);
        derive(p.reportDate, pos.currency, baseCcy, decOrNull(p.fxRateToBase));
        openPositions.set(`${accountId}|${p.key}`, {
          accountId,
          reportDate: p.reportDate,
          instrument: pos,
          quantity: dec(p.position),
          markPrice: decOrNull(p.markPrice),
          positionValue: decOrNull(p.positionValue),
          costBasisMoney: decOrNull(p.costBasisMoney),
          fxRateToBase: decOrNull(p.fxRateToBase),
        });
      }

      for (const ca of s.corporateActions) {
        const type = (ca.type ?? "").toUpperCase();
        const caDate = ca.dateTime?.slice(0, 10) ?? ca.reportDate;
        if (
          SPLIT_TYPES.has(type) &&
          ca.conid &&
          caDate &&
          ca.quantity != null &&
          !dec(ca.quantity).isZero()
        ) {
          // Nur Einzelzeilen; IBKR kann dieselbe Maßnahme mehrfach liefern
          // (Zusammenfassung, mehrere Berichte mit eigener transactionID).
          // Eine Maßnahme zählt je conid und Menge einmal.
          const detail = (ca.levelOfDetail ?? "DETAIL").toUpperCase();
          if (detail !== "DETAIL") continue;
          const dedupe = `${accountId}|${ca.conid}|${ca.actionID ?? caDate}|${dec(ca.quantity).toString()}`;
          if (splitSeen.has(dedupe)) continue;
          splitSeen.add(dedupe);
          splits.set(`${accountId}|${ca.key}`, {
            key: ca.key,
            accountId,
            instrument: instrumentRef({ ...ca, conid: ca.conid }, known, baseCcy),
            dateTime: ca.dateTime ?? `${caDate}T00:00:00`,
            date: caDate,
            quantity: dec(ca.quantity),
            actionId: ca.actionID ?? null,
            description: ca.actionDescription ?? null,
          });
          continue;
        }
        warnings.push(
          `${accountId}: Corporate Action ${ca.type ?? "?"} ${ca.symbol ?? ""} am ${
            ca.reportDate ?? "?"
          } wird noch nicht verrechnet, bitte prüfen`,
        );
      }
    }
  }

  // Ohne Abschnitt "Conversion Rates" fehlen Tageskurse; dann aus dem
  // fxRateToBase der Positionen, Trades und Buchungen ableiten (Kurs
  // Handelswährung → Basiswährung am jeweiligen Tag).
  for (const r of derivedRates.values()) {
    const k = `${r.date}|${r.from}|${r.to}`;
    if (!fxRates.has(k)) fxRates.set(k, r);
  }

  return {
    accounts: [...accounts.values()],
    executions: [...executions.values()],
    positionTransfers: [...positionTransfers.values()],
    splits: [...splits.values()],
    cashTransactions: [...cashTransactions.values()],
    cashTransfers: [...cashTransfers.values()],
    navs: [...navs.values()],
    fxRates: [...fxRates.values()],
    openPositions: [...openPositions.values()],
    warnings,
  };
}
