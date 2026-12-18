"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthCard, ErrorText, Field, SubmitButton } from "@/components/auth-card";
import { authClient } from "@/lib/auth-client";

export default function TwoFactorPage() {
  const router = useRouter();
  const [useBackup, setUseBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code")).trim();
    setPending(true);
    setError(null);
    const { error } = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code })
      : await authClient.twoFactor.verifyTotp({ code });
    setPending(false);
    if (error) {
      setError(error.status === 429 ? "Zu viele Versuche, bitte kurz warten." : "Code ungültig.");
      return;
    }
    router.push("/");
  }

  return (
    <AuthCard title="Zwei-Faktor-Bestätigung">
      <form method="post" onSubmit={onSubmit}>
        <ErrorText message={error} />
        <Field
          label={
            useBackup ? "Wiederherstellungscode" : "6-stelliger Code aus der Authenticator-App"
          }
          name="code"
          inputMode={useBackup ? "text" : "numeric"}
          autoComplete="one-time-code"
          autoFocus
          required
        />
        <SubmitButton pending={pending}>Bestätigen</SubmitButton>
      </form>
      <button
        type="button"
        className="mt-4 w-full text-center text-sm text-muted hover:text-white"
        onClick={() => setUseBackup((v) => !v)}
      >
        {useBackup ? "Code aus der App verwenden" : "Wiederherstellungscode verwenden"}
      </button>
    </AuthCard>
  );
}
