"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, ErrorText, Field, SubmitButton } from "@/components/auth-card";
import { authClient } from "@/lib/auth-client";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    const { data, error } = await authClient.signIn.email({
      email: String(form.get("email")),
      password: String(form.get("password")),
    });
    setPending(false);
    if (error) {
      setError(
        error.status === 429
          ? "Zu viele Versuche, bitte kurz warten."
          : "Anmeldung fehlgeschlagen.",
      );
      return;
    }
    // Bei aktiver 2FA leitet der Client selbst auf /two-factor weiter.
    if (data && !("twoFactorRedirect" in data && data.twoFactorRedirect)) router.push("/");
  }

  return (
    <AuthCard title="Anmelden">
      <form method="post" onSubmit={onSubmit}>
        <ErrorText message={error} />
        <Field label="E-Mail" name="email" type="email" autoComplete="username" required />
        <Field
          label="Passwort"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <SubmitButton pending={pending}>Anmelden</SubmitButton>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        Noch kein Konto?{" "}
        <Link className="text-gold-text hover:text-gold" href="/signup">
          Registrieren
        </Link>
      </p>
    </AuthCard>
  );
}
