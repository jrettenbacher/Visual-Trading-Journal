import { schema } from "@vtj/db";
import { asc, eq } from "drizzle-orm";
import type { ReactNode } from "react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { Nav } from "./nav";
import { TopBar } from "./top-bar";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireUser();
  const accounts = await db
    .select({
      id: schema.brokerAccount.id,
      name: schema.brokerAccount.name,
      displayCurrency: schema.brokerAccount.displayCurrency,
    })
    .from(schema.brokerAccount)
    .where(eq(schema.brokerAccount.userId, session.user.id))
    .orderBy(asc(schema.brokerAccount.name));

  return (
    <div className="flex min-h-screen">
      <aside className="w-44 shrink-0 bg-nav">
        <div className="px-5 py-4 text-xs font-semibold uppercase leading-tight tracking-widest">
          Visual
          <br />
          Trading
          <br />
          Journal
        </div>
        <Nav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar userName={session.user.name} accounts={accounts} />
        <main className="p-4" data-testid="user-email" data-email={session.user.email}>
          {children}
        </main>
      </div>
    </div>
  );
}
