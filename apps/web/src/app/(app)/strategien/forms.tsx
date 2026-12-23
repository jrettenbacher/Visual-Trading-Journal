"use client";

import { useActionState, useRef, useState } from "react";
import { STRATEGY_LIMITS } from "@/lib/strategy-input";
import { deleteStrategy, type StrategyFormState, saveGrid, saveStrategy } from "./actions";

const inputClass =
  "w-full rounded border border-border-strong bg-bg px-3 py-2 text-sm outline-none focus:border-gold";

function Message({ state }: { state: StrategyFormState }) {
  if (state.error) {
    return (
      <p role="alert" data-testid="form-error" className="text-sm text-loss">
        {state.error}
      </p>
    );
  }
  return state.ok ? (
    <p role="status" className="text-sm text-gain">
      {state.ok}
    </p>
  ) : null;
}

export interface EditableStrategy {
  id: string;
  name: string;
  summary: string | null;
  documentation: string | null;
  docUrl: string | null;
}

/** Strategie anlegen oder bearbeiten; Felder behalten ihre Eingabe auch nach einem Fehler. */
export function StrategyForm({ strategy }: { strategy?: EditableStrategy }) {
  const [state, action, pending] = useActionState(saveStrategy, {});
  const [values, setValues] = useState({
    name: strategy?.name ?? "",
    summary: strategy?.summary ?? "",
    docUrl: strategy?.docUrl ?? "",
    documentation: strategy?.documentation ?? "",
  });
  const [fileError, setFileError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const fe = state.fieldErrors ?? {};
  const bind = (name: keyof typeof values) => ({
    name,
    value: values[name],
    "aria-invalid": fe[name] ? true : undefined,
    className: inputClass,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setValues((v) => ({ ...v, [name]: e.target.value })),
  });
  const error = (name: string) =>
    fe[name] ? <span className="mt-1 block text-xs text-loss">{fe[name]}</span> : null;

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    // UTF-8 braucht höchstens 4 Byte je Zeichen
    if (f.size > STRATEGY_LIMITS.documentation * 4) {
      setFileError("Die Datei ist zu groß.");
      return;
    }
    try {
      const text = await f.text();
      setValues((v) => ({ ...v, documentation: text }));
      setFileError(null);
    } catch {
      setFileError("Die Datei konnte nicht gelesen werden.");
    }
  };

  return (
    <form action={action} className="grid gap-4 md:grid-cols-2" autoComplete="off">
      {strategy ? <input type="hidden" name="id" value={strategy.id} /> : null}
      <label className="block text-sm">
        <span className="mb-1 block text-muted">Name</span>
        <input {...bind("name")} required maxLength={STRATEGY_LIMITS.name} />
        {error("name")}
      </label>
      <label className="block text-sm">
        <span className="mb-1 block text-muted">Link zum Dokument (optional)</span>
        <input {...bind("docUrl")} type="url" placeholder="https://…" />
        {error("docUrl")}
      </label>
      <label className="block text-sm md:col-span-2">
        <span className="mb-1 block text-muted">Kurzbeschreibung (optional)</span>
        <input {...bind("summary")} maxLength={STRATEGY_LIMITS.summary} />
        {error("summary")}
      </label>
      <div className="text-sm md:col-span-2">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="strategy-documentation" className="text-muted">
            Dokumentation (Markdown)
          </label>
          <button
            type="button"
            onClick={() => file.current?.click()}
            className="rounded border border-border-strong px-2 py-1 text-xs hover:border-gold"
          >
            aus .md-Datei laden
          </button>
          <input
            ref={file}
            type="file"
            accept=".md,.markdown,.txt,text/markdown,text/plain"
            aria-label="Markdown-Datei"
            className="hidden"
            onChange={(e) => {
              void readFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        <textarea
          id="strategy-documentation"
          {...bind("documentation")}
          rows={16}
          className={`${inputClass} font-mono text-xs`}
          placeholder={"## Ziel\n\n## Regeln\n\n1. Einstieg\n2. Absicherung\n3. Ausstieg"}
        />
        {error("documentation")}
        {fileError ? <span className="mt-1 block text-xs text-loss">{fileError}</span> : null}
      </div>
      <div className="flex items-center gap-4 md:col-span-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded bg-gold px-4 py-2 font-display text-sm font-semibold text-on-gold hover:bg-gold-hover disabled:opacity-50"
        >
          {strategy ? "Änderungen speichern" : "Strategie anlegen"}
        </button>
        <Message state={state} />
      </div>
    </form>
  );
}

export function DeleteStrategyForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState(deleteStrategy, {});
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted hover:text-loss">Strategie löschen</summary>
      <form action={action} className="mt-2 space-y-2">
        <input type="hidden" name="id" value={id} />
        <p className="text-xs text-muted">
          Löscht Dokumentation und Zuordnungen. Trades, Depots und Journal bleiben erhalten.
        </p>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="confirm" required />
          <span>Ja, diese Strategie löschen</span>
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

export interface GridTarget {
  strategyId: string;
  ibkrAccountId: string;
  underlyingKey: string;
  symbol: string;
}

/** Eingaben als Text, damit Client und Server dieselbe Schreibweise zeigen. */
export interface GridFormValues {
  startedOn: string;
  initial: string;
  step: string;
  levels: string;
  contracts: string;
  note: string;
}

function TargetFields({ target }: { target: GridTarget }) {
  return (
    <>
      <input type="hidden" name="strategyId" value={target.strategyId} />
      <input type="hidden" name="ibkrAccountId" value={target.ibkrAccountId} />
      <input type="hidden" name="underlyingKey" value={target.underlyingKey} />
    </>
  );
}

/** Grid-Plan anlegen oder ändern; ein neuer Beginn legt einen weiteren Plan an. */
export function GridForm({ target, initial }: { target: GridTarget; initial: GridFormValues }) {
  const [state, action, pending] = useActionState(saveGrid, {});
  const [values, setValues] = useState(initial);
  const field = (
    name: keyof GridFormValues,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <label className="block text-xs">
      <span className="mb-1 block text-muted">{label}</span>
      <input
        name={name}
        value={values[name]}
        onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
        className={inputClass}
        required
        {...props}
      />
    </label>
  );
  return (
    <form
      action={action}
      className="grid gap-3 sm:grid-cols-2 md:grid-cols-5"
      autoComplete="off"
      aria-label={`Grid-Plan ${target.symbol}`}
    >
      <TargetFields target={target} />
      {field("startedOn", "Gilt ab", { type: "date" })}
      {field("initial", "Startpreis (Level 0)", { inputMode: "decimal" })}
      {field("step", "Abstand in %", { inputMode: "decimal" })}
      {field("levels", "Level unter dem Start", { type: "number", min: 1, max: 50 })}
      {field("contracts", "Kontrakte je Level", { type: "number", min: 1, max: 100 })}
      <div className="sm:col-span-2 md:col-span-5">
        {field("note", "Notiz, z. B. Grund für den Neustart (optional)", {
          required: false,
          maxLength: 500,
        })}
      </div>
      <div className="flex items-center gap-4 sm:col-span-2 md:col-span-5">
        <button
          type="submit"
          disabled={pending}
          className="rounded bg-gold px-4 py-2 font-display text-sm font-semibold text-on-gold hover:bg-gold-hover disabled:opacity-50"
        >
          Plan speichern
        </button>
        <Message state={state} />
      </div>
    </form>
  );
}

export function RemoveGridButton({ target, startedOn }: { target: GridTarget; startedOn: string }) {
  const [state, action, pending] = useActionState(saveGrid, {});
  return (
    <form action={action} className="inline-flex items-center gap-2">
      <TargetFields target={target} />
      <input type="hidden" name="intent" value="remove" />
      <input type="hidden" name="startedOn" value={startedOn} />
      <button
        type="submit"
        disabled={pending}
        className="text-xs text-muted hover:text-loss disabled:opacity-50"
      >
        entfernen
      </button>
      <Message state={state} />
    </form>
  );
}
