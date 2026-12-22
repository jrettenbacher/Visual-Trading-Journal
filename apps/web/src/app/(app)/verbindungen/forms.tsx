"use client";

import { useActionState, useState, useTransition } from "react";
import {
  type ActionState,
  createConnection,
  deleteConnection,
  replaceToken,
  requestSync,
  setLotMethod,
  updateConnection,
} from "./actions";

const inputClass =
  "w-full rounded border border-border-strong bg-bg px-3 py-2 text-sm outline-none focus:border-gold";

function Message({ state }: { state: ActionState }) {
  if (state.error) {
    return (
      <p role="alert" data-testid="form-error" className="text-sm text-loss">
        {state.error}
      </p>
    );
  }
  if (state.ok) return <p className="text-sm text-gain">{state.ok}</p>;
  return null;
}

function Input({
  label,
  name,
  error,
  hint,
  ...props
}: {
  label: string;
  name: string;
  error?: string;
  hint?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-muted">{label}</span>
      <input
        name={name}
        className={inputClass}
        aria-invalid={error ? true : undefined}
        {...props}
      />
      {error ? <span className="mt-1 block text-xs text-loss">{error}</span> : null}
      {hint && !error ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

export function NewConnectionForm() {
  const [state, action, pending] = useActionState(createConnection, {});
  const [kind, setKind] = useState("single");
  const fe = state.fieldErrors ?? {};
  const v = state.values ?? {};
  return (
    <form action={action} className="grid gap-4 md:grid-cols-2" autoComplete="off">
      <Input
        label="Name"
        name="label"
        placeholder="z. B. Privatdepot"
        defaultValue={v.label}
        error={fe.label}
        required
      />
      <label className="block text-sm">
        <span className="mb-1 block text-muted">Kontoart</span>
        <select
          name="kind"
          className={inputClass}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="single">Einzelkonto</option>
          <option value="master">Master-Konto mit Unterkonten</option>
        </select>
      </label>
      <Input
        label="Flex-Token"
        name="token"
        type="password"
        error={fe.token}
        hint="Client Portal → Einstellungen → Flex Web Service. Wird verschlüsselt gespeichert."
        required
      />
      <Input
        label="Query-ID der Activity Flex Query"
        name="queryId"
        inputMode="numeric"
        defaultValue={v.queryId}
        error={fe.queryId}
        required
      />
      <Input
        label="Query-ID der Handelsbestätigungen (optional)"
        name="confirmQueryId"
        inputMode="numeric"
        defaultValue={v.confirmQueryId}
        error={fe.confirmQueryId}
        hint={CONFIRM_HINT}
      />
      {kind === "master" ? (
        <Input
          label="Konto-ID des Masters"
          name="masterAccountId"
          placeholder="F1234567"
          defaultValue={v.masterAccountId}
          error={fe.masterAccountId}
          hint="Unterkonten werden beim ersten Import automatisch angelegt."
        />
      ) : null}
      <Input
        label="Token gültig bis (optional)"
        name="tokenExpiresAt"
        type="date"
        defaultValue={v.tokenExpiresAt}
        error={fe.tokenExpiresAt}
        hint="Die App warnt 14 Tage vorher."
      />
      <Input
        label="Historie ab (optional)"
        name="historyStart"
        type="date"
        defaultValue={v.historyStart}
        error={fe.historyStart}
        hint="Leer lassen: ab Kontoeröffnung laut IBKR."
      />
      <div className="flex items-center gap-4 md:col-span-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded bg-gold px-4 py-2 text-sm font-display font-semibold text-on-gold hover:bg-gold-hover disabled:opacity-50"
        >
          Verbindung speichern
        </button>
        <Message state={state} />
      </div>
    </form>
  );
}

export function SyncButtons({
  connectionId,
  historyComplete,
}: {
  connectionId: string;
  historyComplete: boolean;
}) {
  const [state, action, pending] = useActionState(requestSync, {});
  const button =
    "rounded border border-border-strong px-3 py-1.5 text-xs hover:border-gold disabled:opacity-50";
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="connectionId" value={connectionId} />
      <button type="submit" name="mode" value="daily" disabled={pending} className={button}>
        Aktualisieren
      </button>
      <button
        type="submit"
        name="mode"
        value="backfill"
        disabled={pending}
        className={button}
        title={
          historyComplete
            ? "Holt Zeiträume der Historie nach, die noch nicht importiert sind (z. B. nach Fehler 1003)"
            : undefined
        }
      >
        {historyComplete ? "Lücken nachladen" : "Historie laden"}
      </button>
      <Message state={state} />
    </form>
  );
}

export function ReplaceTokenForm({ connectionId }: { connectionId: string }) {
  const [state, action, pending] = useActionState(replaceToken, {});
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted hover:text-ink">Token ersetzen</summary>
      <form action={action} className="mt-2 flex flex-wrap items-end gap-2" autoComplete="off">
        <input type="hidden" name="connectionId" value={connectionId} />
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Neuer Token</span>
          <input name="token" type="password" className={inputClass} required />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Gültig bis</span>
          <input name="tokenExpiresAt" type="date" className={inputClass} />
        </label>
        <button
          type="submit"
          disabled={pending}
          className="rounded bg-gold px-3 py-2 text-xs font-display font-semibold text-on-gold hover:bg-gold-hover disabled:opacity-50"
        >
          Speichern
        </button>
        <Message state={state} />
      </form>
    </details>
  );
}

const CONFIRM_HINT =
  "Handelsbestätigungs-Flex-Query mit Zeitraum „Heute“: Trades des laufenden Tages erscheinen werktags ab 15:30 Uhr alle 30 Minuten vorläufig.";

export interface EditableConnection {
  id: string;
  label: string;
  queryId: string;
  confirmQueryId: string;
  historyStart: string | null;
  tokenExpiresAt: string | null;
}

export function EditConnectionForm({
  connection,
  open,
}: {
  connection: EditableConnection;
  open: boolean;
}) {
  const [state, action, pending] = useActionState(updateConnection, {});
  const fe = state.fieldErrors ?? {};
  return (
    <details className="text-sm" open={open}>
      <summary className="cursor-pointer text-muted hover:text-ink">Verbindung bearbeiten</summary>
      <form action={action} className="mt-2 grid gap-3 md:grid-cols-2" autoComplete="off">
        <input type="hidden" name="connectionId" value={connection.id} />
        <Input
          label="Name"
          name="label"
          defaultValue={connection.label}
          error={fe.label}
          required
        />
        <Input
          label="Query-ID der Activity Flex Query"
          name="queryId"
          inputMode="numeric"
          defaultValue={connection.queryId}
          error={fe.queryId}
          required
        />
        <Input
          label="Query-ID der Handelsbestätigungen (optional)"
          name="confirmQueryId"
          inputMode="numeric"
          defaultValue={connection.confirmQueryId}
          error={fe.confirmQueryId}
          hint={CONFIRM_HINT}
        />
        <Input
          label="Historie ab"
          name="historyStart"
          type="date"
          defaultValue={connection.historyStart ?? ""}
          error={fe.historyStart}
          hint="Leer: ab Kontoeröffnung laut IBKR. Zu früh ist unschädlich, Zeiträume ohne Bericht werden übersprungen."
        />
        <Input
          label="Token gültig bis"
          name="tokenExpiresAt"
          type="date"
          defaultValue={connection.tokenExpiresAt ?? ""}
          error={fe.tokenExpiresAt}
        />
        <div className="flex items-center gap-4 md:col-span-2">
          <button
            type="submit"
            disabled={pending}
            className="rounded bg-gold px-3 py-2 text-xs font-display font-semibold text-on-gold hover:bg-gold-hover disabled:opacity-50"
          >
            Änderungen speichern
          </button>
          <Message state={state} />
        </div>
      </form>
    </details>
  );
}

export function DeleteConnectionForm({ connectionId }: { connectionId: string }) {
  const [state, action, pending] = useActionState(deleteConnection, {});
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted hover:text-loss">Verbindung löschen</summary>
      <form action={action} className="mt-2 space-y-2">
        <input type="hidden" name="connectionId" value={connectionId} />
        <label className="flex items-center gap-2">
          <input type="checkbox" name="withData" />
          <span>Depots und alle importierten Daten ebenfalls löschen</span>
        </label>
        <p className="text-xs text-muted">
          Ohne Häkchen bleiben Depots und Daten erhalten und werden von einer neuen Verbindung mit
          denselben Konten übernommen.
        </p>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="confirm" required />
          <span>Ja, diese Verbindung löschen</span>
        </label>
        <div className="flex items-center gap-4">
          <button
            type="submit"
            disabled={pending}
            className="rounded border border-loss px-3 py-1.5 text-xs text-loss hover:bg-loss/10 disabled:opacity-50"
          >
            Löschen
          </button>
          <Message state={state} />
        </div>
      </form>
    </details>
  );
}

/** Auswahl der Lot-Methode je Depot in der Depot-Tabelle. */
export function LotMethodSelect({
  accountId,
  accountName,
  value,
}: {
  accountId: string;
  accountName: string;
  value: "fifo" | "lofo";
}) {
  const [pending, start] = useTransition();
  const [current, setCurrent] = useState(value);
  return (
    <select
      aria-label={`Lot-Methode für ${accountName}`}
      value={current}
      disabled={pending}
      onChange={(e) => {
        const next = e.target.value as "fifo" | "lofo";
        setCurrent(next);
        start(() => setLotMethod(accountId, next));
      }}
      className="rounded border border-border-strong bg-bg px-2 py-1 text-xs"
    >
      <option value="fifo">FIFO (steuerlich)</option>
      <option value="lofo">LOFO (Trading)</option>
    </select>
  );
}
