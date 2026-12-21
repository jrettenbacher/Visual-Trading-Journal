import type { ReactNode } from "react";
import { IxLogo } from "@/components/logo";
import { getPortfolio, getSelection } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { getViewPrefs } from "@/lib/theme";
import { MobileNav, Nav } from "./nav";
import { TopBar } from "./top-bar";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireUser();
  const [selection, portfolio, prefs] = await Promise.all([
    getSelection(session.user.id),
    getPortfolio(session.user.id),
    getViewPrefs(),
  ]);

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-52 shrink-0 border-r border-border bg-nav md:block print:hidden">
        <div className="border-b border-border px-5 pt-5 pb-4">
          <IxLogo />
        </div>
        <Nav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          userName={session.user.name}
          selection={selection}
          portfolio={portfolio}
          prefs={prefs}
        />
        <main
          className="min-w-0 p-4 pb-20 md:pb-4"
          data-testid="user-email"
          data-email={session.user.email}
        >
          {children}
        </main>
      </div>
      <MobileNav />
    </div>
  );
}
