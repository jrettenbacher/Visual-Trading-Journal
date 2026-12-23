"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Depot" },
  { href: "/positionen", label: "Positionen" },
  { href: "/trades", label: "Trades" },
  { href: "/bar", label: "Bar" },
  { href: "/strategien", label: "Strategien" },
] as const;

const SETTINGS = [{ href: "/verbindungen", label: "Verbindungen" }] as const;

const isActive = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" || pathname.startsWith("/rendite") : pathname.startsWith(href);

/** Leiste am unteren Rand für schmale Bildschirme (Handy), statt der linken Navigation. */
export function MobileNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Navigation (mobil)"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-nav pb-[env(safe-area-inset-bottom)] text-[11px] md:hidden print:hidden"
    >
      {[...ITEMS, ...SETTINGS].map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex-1 border-t-2 py-3 text-center ${active ? "border-gold font-medium text-ink" : "border-transparent text-muted"}`}
          >
            {item.href === "/verbindungen" ? "IBKR" : item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Hauptnavigation" className="flex flex-col py-4 text-sm">
      {[...ITEMS, ...SETTINGS].map((item, i) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`border-l-2 px-5 py-2.5 ${i === ITEMS.length ? "mt-6" : ""} ${active ? "border-gold bg-raised font-medium text-ink" : "border-transparent text-muted hover:bg-raised/60 hover:text-ink"}`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
