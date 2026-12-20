"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { savePositionNote, saveTradeNote } from "@/app/(app)/journal-actions";
import { MOODS, moodOf, NO_MOOD_LABEL, type NoteKind } from "@/lib/journal";

/**
 * Bedienelemente des Journals direkt in den Tabellen. Sie speichern sofort
 * (Server Action) und zeigen den neuen Wert, ohne auf die Antwort zu warten.
 */

function useSaveError() {
  const [error, setError] = useState<string | null>(null);
  return {
    error,
    report: (r: { ok: boolean; error?: string }) =>
      setError(r.ok ? null : (r.error ?? "Speichern fehlgeschlagen.")),
    fail: () => setError("Speichern fehlgeschlagen."),
  };
}

function ErrorMark({ error }: { error: string | null }) {
  return error ? (
    <span role="alert" className="ml-1 text-loss" title={error}>
      ⚠
    </span>
  ) : null;
}

/** Schließt ein Aufklappmenü bei Klick außerhalb, Escape und Scrollen. */
function useDismiss(open: boolean, close: () => void, refs: React.RefObject<HTMLElement | null>[]) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (refs.some((r) => r.current?.contains(e.target as Node))) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onScroll = (e: Event) => {
      if (refs.some((r) => r.current?.contains(e.target as Node))) return;
      close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open, close, refs]);
}

export function MoodLabel({ mood }: { mood: number | null }) {
  const m = moodOf(mood);
  if (!m) return <span className="font-semibold">{NO_MOOD_LABEL}</span>;
  return (
    <span className="inline-flex items-center gap-1.5" title={`Stimmung ${m.value}: ${m.label}`}>
      <span className="text-base leading-none" aria-hidden>
        {m.emoji}
      </span>
      <span className="font-semibold">{m.value}</span>
    </span>
  );
}

/** Stimmung 1–10 mit Smiley, Standard k.A. */
export function MoodPicker({
  kind,
  refKey,
  initial,
}: {
  kind: NoteKind;
  refKey: string;
  initial: number | null;
}) {
  const [mood, setMood] = useState(initial);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [, startTransition] = useTransition();
  const { error, report, fail } = useSaveError();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const listId = useId();
  const refs = useRef([button, menu]).current;
  const close = useRef(() => setOpen(false)).current;
  useDismiss(open, close, refs);

  useEffect(() => setMood(initial), [initial]);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
  }, [open]);

  const toggle = () => {
    const r = button.current?.getBoundingClientRect();
    if (r) {
      const height = 11 * 32 + 8;
      const below = window.innerHeight - r.bottom;
      const top = below >= height || r.top < height ? r.bottom + 2 : r.top - height - 2;
      setPos({ top: Math.max(4, top), left: r.left + r.width / 2 - 56 });
    }
    setOpen((o) => !o);
  };

  const choose = (value: number | null) => {
    setOpen(false);
    button.current?.focus();
    if (value === mood) return;
    const previous = mood;
    setMood(value);
    startTransition(async () => {
      try {
        const r = await saveTradeNote({ kind, refKey, mood: value });
        if (!r.ok) setMood(previous);
        report(r);
      } catch {
        setMood(previous);
        fail();
      }
    });
  };

  const options = [...MOODS.map((m) => m.value as number | null), null];
  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
    items[next]?.focus();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`Stimmung: ${moodOf(mood)?.value ?? NO_MOOD_LABEL}`}
        onClick={toggle}
        className="rounded px-2 py-0.5 hover:bg-white/10"
        data-testid="mood-button"
      >
        <MoodLabel mood={mood} />
      </button>
      <ErrorMark error={error} />
      {open && pos ? (
        <div
          ref={menu}
          id={listId}
          role="listbox"
          aria-label="Stimmung wählen"
          tabIndex={-1}
          onKeyDown={onMenuKey}
          style={{ top: pos.top, left: pos.left }}
          className="fixed z-50 w-28 rounded border border-border bg-nav py-1 shadow-xl"
        >
          {options.map((v) => {
            const m = moodOf(v);
            return (
              <button
                key={v ?? "ka"}
                type="button"
                role="option"
                aria-selected={v === mood}
                onClick={() => choose(v)}
                className={`flex h-8 w-full items-center gap-3 px-4 text-left text-sm hover:bg-white/10 focus:bg-white/10 focus:outline-none ${
                  v === mood ? "bg-white/5" : ""
                } ${m ? "" : "justify-center font-semibold"}`}
              >
                {m ? (
                  <>
                    <span className="text-lg leading-none" aria-hidden>
                      {m.emoji}
                    </span>
                    <span>{m.value}</span>
                  </>
                ) : (
                  NO_MOOD_LABEL
                )}
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

/** Kommentar zum Trade: Klick öffnet das Eingabefeld, Speichern beim Verlassen. */
export function CommentField({
  kind,
  refKey,
  initial,
}: {
  kind: NoteKind;
  refKey: string;
  initial: string | null;
}) {
  const [value, setValue] = useState(initial ?? "");
  const [editing, setEditing] = useState(false);
  const [, startTransition] = useTransition();
  const { error, report, fail } = useSaveError();
  const saved = useRef(initial ?? "");
  const done = useRef(false);

  useEffect(() => {
    setValue(initial ?? "");
    saved.current = initial ?? "";
  }, [initial]);

  const commit = (text: string) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    if (text.trim() === saved.current.trim()) {
      setValue(saved.current);
      return;
    }
    const previous = saved.current;
    saved.current = text.trim();
    setValue(text.trim());
    startTransition(async () => {
      try {
        const r = await saveTradeNote({ kind, refKey, comment: text });
        if (!r.ok) {
          saved.current = previous;
          setValue(previous);
        }
        report(r);
      } catch {
        saved.current = previous;
        setValue(previous);
        fail();
      }
    });
  };

  if (editing) {
    return (
      <textarea
        // biome-ignore lint/a11y/noAutofocus: öffnet sich nur auf Klick des Nutzers
        autoFocus
        aria-label="Kommentar"
        defaultValue={value}
        maxLength={2000}
        rows={Math.min(6, Math.max(2, value.split("\n").length))}
        onBlur={(e) => commit(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            done.current = true;
            setEditing(false);
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
            e.preventDefault();
            commit(e.currentTarget.value);
          }
        }}
        className="w-64 min-w-full rounded border border-accent bg-nav px-2 py-1 text-xs"
        placeholder="Kommentar (Umschalt+Enter für neue Zeile)"
      />
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => {
          done.current = false;
          setEditing(true);
        }}
        aria-label={value ? `Kommentar bearbeiten: ${value}` : "Kommentar hinzufügen"}
        title={value || "Kommentar hinzufügen"}
        className={`group block max-w-72 min-w-16 truncate rounded px-1 py-0.5 text-left hover:bg-white/10 ${
          value ? "" : "text-muted"
        }`}
        data-testid="comment-button"
      >
        {value || (
          <span className="opacity-0 group-hover:opacity-100 group-focus:opacity-100">✎</span>
        )}
      </button>
      <ErrorMark error={error} />
    </>
  );
}

/** Risikoklasse bzw. Branche je Basiswert: Freitext mit Vorschlägen. */
export function ChoiceField({
  field,
  underlyingKey,
  symbol,
  initial,
  options,
  label,
  maxLength,
}: {
  field: "riskClass" | "sector";
  underlyingKey: string;
  symbol: string;
  initial: string | null;
  options: string[];
  label: string;
  maxLength: number;
}) {
  const [value, setValue] = useState(initial ?? "");
  const [editing, setEditing] = useState(false);
  const [, startTransition] = useTransition();
  const { error, report, fail } = useSaveError();
  const listId = useId();
  const saved = useRef(initial ?? "");
  const done = useRef(false);

  useEffect(() => {
    setValue(initial ?? "");
    saved.current = initial ?? "";
  }, [initial]);

  const commit = (raw: string) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const text = raw.replace(/\s+/g, " ").trim();
    // Groß-/Kleinschreibung eines Vorschlags übernehmen, damit Filter und Verteilung zusammenpassen.
    const canonical = options.find((o) => o.toLowerCase() === text.toLowerCase()) ?? text;
    if (canonical === saved.current) return;
    const previous = saved.current;
    saved.current = canonical;
    setValue(canonical);
    startTransition(async () => {
      try {
        const r = await savePositionNote({ underlyingKey, symbol, [field]: canonical });
        if (!r.ok) {
          saved.current = previous;
          setValue(previous);
        }
        report(r);
      } catch {
        saved.current = previous;
        setValue(previous);
        fail();
      }
    });
  };

  if (editing) {
    return (
      <>
        <input
          // biome-ignore lint/a11y/noAutofocus: öffnet sich nur auf Klick des Nutzers
          autoFocus
          aria-label={`${label} für ${symbol}`}
          list={listId}
          defaultValue={value}
          maxLength={maxLength}
          onBlur={(e) => commit(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              done.current = true;
              setEditing(false);
            } else if (e.key === "Enter") {
              e.preventDefault();
              commit(e.currentTarget.value);
            }
          }}
          className="w-40 rounded border border-accent bg-nav px-2 py-0.5 text-xs"
        />
        <datalist id={listId}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      </>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => {
          done.current = false;
          setEditing(true);
        }}
        aria-label={`${label} für ${symbol}: ${value || "k.A."}`}
        className={`rounded px-2 py-0.5 hover:bg-white/10 ${value ? "font-semibold" : "text-muted"}`}
        data-testid={`${field}-button`}
      >
        {value || "k.A."}
      </button>
      <ErrorMark error={error} />
    </>
  );
}
