"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Depot" },
  { href: "/positionen", label: "Positionen" },
  { href: "/trades", label: "Trades" },
  { href: "/bar", label: "Bar" },
] as const;

export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Hauptnavigation" className="flex flex-col py-4 text-sm">
      {ITEMS.map((item) => {
        const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`px-5 py-2.5 ${active ? "bg-panel text-white" : "text-muted hover:text-white"}`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
