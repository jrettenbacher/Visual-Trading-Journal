"use client";

import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

export function SignOutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="rounded border border-border px-3 py-1 hover:text-white"
      onClick={async () => {
        await authClient.signOut();
        router.push("/login");
      }}
    >
      Abmelden
    </button>
  );
}
