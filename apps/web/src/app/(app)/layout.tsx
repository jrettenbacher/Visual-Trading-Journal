import type { ReactNode } from "react";
import { getPortfolio, getSelection } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { Nav } from "./nav";
import { TopBar } from "./top-bar";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireUser();
  const [selection, portfolio] = await Promise.all([
    getSelection(session.user.id),
    getPortfolio(session.user.id),
  ]);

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
        <TopBar userName={session.user.name} selection={selection} portfolio={portfolio} />
        <main className="min-w-0 p-4" data-testid="user-email" data-email={session.user.email}>
          {children}
        </main>
      </div>
    </div>
  );
}
