import type { ReactNode } from "react";
import { IxLogo } from "./logo";

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded border border-border bg-panel p-6">
        <div className="mb-6 border-b border-border pb-5">
          <IxLogo />
        </div>
        <h1 className="mb-6 font-display text-xl font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

export function Field({
  label,
  ...props
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="mb-4 block text-sm">
      <span className="mb-1 block text-muted">{label}</span>
      <input
        className="w-full rounded border border-border-strong bg-bg px-3 py-2 outline-none focus:border-gold"
        {...props}
      />
    </label>
  );
}

export function SubmitButton({ children, pending }: { children: ReactNode; pending?: boolean }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="w-full rounded bg-gold px-3 py-2 font-display font-semibold text-on-gold hover:bg-gold-hover disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      data-testid="form-error"
      className="mb-4 rounded border border-loss/40 bg-loss/10 px-3 py-2 text-sm"
    >
      {message}
    </p>
  );
}
