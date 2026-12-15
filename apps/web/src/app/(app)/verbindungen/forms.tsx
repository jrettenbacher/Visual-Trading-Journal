"use client";

import { useActionState, useState } from "react";
import { type ActionState, createConnection, replaceToken, requestSync } from "./actions";

const inputClass =
  "w-full rounded border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-accent";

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
          className="rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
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
  showBackfill,
}: {
  connectionId: string;
  showBackfill: boolean;
}) {
  const [state, action, pending] = useActionState(requestSync, {});
  const button =
    "rounded border border-border px-3 py-1.5 text-xs hover:border-accent disabled:opacity-50";
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="connectionId" value={connectionId} />
      <button type="submit" name="mode" value="daily" disabled={pending} className={button}>
        Aktualisieren
      </button>
      {showBackfill ? (
        <button type="submit" name="mode" value="backfill" disabled={pending} className={button}>
          Historie laden
        </button>
      ) : null}
      <Message state={state} />
    </form>
  );
}

export function ReplaceTokenForm({ connectionId }: { connectionId: string }) {
  const [state, action, pending] = useActionState(replaceToken, {});
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted hover:text-white">Token ersetzen</summary>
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
          className="rounded bg-accent px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
        >
          Speichern
        </button>
        <Message state={state} />
      </form>
    </details>
  );
}
