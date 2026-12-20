"use client";

import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { AuthCard, ErrorText, Field, SubmitButton } from "@/components/auth-card";
import { authClient } from "@/lib/auth-client";

type Step =
  | { kind: "password" }
  | { kind: "scan"; totpURI: string; backupCodes: string[] }
  | { kind: "backup"; backupCodes: string[] };

function secretFromUri(uri: string): string {
  return new URL(uri).searchParams.get("secret") ?? "";
}

export function SetupTwoFactor() {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const { data, error } = await authClient.twoFactor.enable({
      password: String(new FormData(e.currentTarget).get("password")),
    });
    setPending(false);
    if (error || !data || data.method !== "totp") {
      setError("Passwort falsch oder 2FA konnte nicht vorbereitet werden.");
      return;
    }
    setStep({ kind: "scan", totpURI: data.totpURI, backupCodes: data.backupCodes });
  }

  async function onVerify(e: React.FormEvent<HTMLFormElement>, backupCodes: string[]) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const { error } = await authClient.twoFactor.verifyTotp({
      code: String(new FormData(e.currentTarget).get("code")).trim(),
    });
    setPending(false);
    if (error) {
      setError("Code ungültig. Uhrzeit des Telefons prüfen und erneut versuchen.");
      return;
    }
    setStep({ kind: "backup", backupCodes });
  }

  if (step.kind === "password") {
    return (
      <AuthCard title="Zwei-Faktor-Anmeldung einrichten">
        <p className="mb-4 text-sm text-muted">
          Die App verlangt einen zweiten Faktor (TOTP), z. B. Microsoft Authenticator. Bitte zuerst
          das Passwort bestätigen.
        </p>
        <form method="post" onSubmit={onPassword}>
          <ErrorText message={error} />
          <Field
            label="Passwort"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
          <SubmitButton pending={pending}>Weiter</SubmitButton>
        </form>
      </AuthCard>
    );
  }

  if (step.kind === "scan") {
    return (
      <AuthCard title="QR-Code scannen">
        <div className="mb-4 flex justify-center rounded bg-white p-3">
          <QRCodeSVG value={step.totpURI} size={180} />
        </div>
        <p className="mb-4 break-all text-xs text-muted">
          Schlüssel zur manuellen Eingabe:{" "}
          <code data-testid="totp-secret" className="text-ink">
            {secretFromUri(step.totpURI)}
          </code>
        </p>
        <form method="post" onSubmit={(e) => onVerify(e, step.backupCodes)}>
          <ErrorText message={error} />
          <Field
            label="6-stelliger Code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
          />
          <SubmitButton pending={pending}>Aktivieren</SubmitButton>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Wiederherstellungscodes">
      <p className="mb-4 text-sm text-muted">
        2FA ist aktiv. Diese Codes jetzt sicher ablegen (z. B. im Passwort-Manager). Jeder Code
        funktioniert genau einmal, falls das Telefon verloren geht.
      </p>
      <ul className="mb-6 grid grid-cols-2 gap-2 font-mono text-sm">
        {step.backupCodes.map((c) => (
          <li key={c} className="rounded bg-bg px-2 py-1">
            {c}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => router.push("/")}
        className="w-full rounded bg-gold px-3 py-2 font-display font-semibold text-on-gold hover:bg-gold-hover"
      >
        Codes gesichert, weiter
      </button>
    </AuthCard>
  );
}
