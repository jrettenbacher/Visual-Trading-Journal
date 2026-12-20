"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, ErrorText, Field, SubmitButton } from "@/components/auth-card";
import { authClient } from "@/lib/auth-client";

export default function SignupPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    const { error } = await authClient.signUp.email({
      name: String(form.get("name")),
      email: String(form.get("email")),
      password: String(form.get("password")),
    });
    setPending(false);
    if (error) {
      setError(
        error.status === 403
          ? "Für diese E-Mail-Adresse ist keine Registrierung freigegeben."
          : (error.message ?? "Registrierung fehlgeschlagen."),
      );
      return;
    }
    router.push("/setup-2fa");
  }

  return (
    <AuthCard title="Konto anlegen">
      <form method="post" onSubmit={onSubmit}>
        <ErrorText message={error} />
        <Field label="Name" name="name" autoComplete="name" required />
        <Field label="E-Mail" name="email" type="email" autoComplete="username" required />
        <Field
          label="Passwort (mind. 12 Zeichen)"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          required
        />
        <SubmitButton pending={pending}>Registrieren</SubmitButton>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        Schon registriert?{" "}
        <Link className="text-gold-text hover:text-gold" href="/login">
          Anmelden
        </Link>
      </p>
    </AuthCard>
  );
}
