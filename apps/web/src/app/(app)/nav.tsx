"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Depot" },
  { href: "/positionen", label: "Positionen" },
  { href: "/trades", label: "Trades" },
  { href: "/bar", label: "Bar" },
] as const;

const SETTINGS = [{ href: "/verbindungen", label: "Verbindungen" }] as const;

export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Hauptnavigation" className="flex flex-col py-4 text-sm">
      {[...ITEMS, ...SETTINGS].map((item, i) => {
        const active =
          item.href === "/"
            ? pathname === "/" || pathname.startsWith("/rendite")
            : pathname.startsWith(item.href);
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
