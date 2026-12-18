import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { SetupTwoFactor } from "./setup-two-factor";

export const dynamic = "force-dynamic";

export default async function SetupTwoFactorPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  if (session.user.twoFactorEnabled) redirect("/");
  return <SetupTwoFactor />;
}
