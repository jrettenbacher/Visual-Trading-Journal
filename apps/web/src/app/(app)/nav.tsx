"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Depot" },
  { href: "/positionen", label: "Positionen" },
  { href: "/trades", label: "Trades" },
  { href: "/bar", label: "Bar" },
] as const;

<<<<<<< HEAD
const SETTINGS = [{ href: "/verbindungen", label: "Verbindungen" }] as const;

=======
>>>>>>> origin/main
export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Hauptnavigation" className="flex flex-col py-4 text-sm">
<<<<<<< HEAD
      {[...ITEMS, ...SETTINGS].map((item, i) => {
=======
      {ITEMS.map((item) => {
>>>>>>> origin/main
        const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
<<<<<<< HEAD
            className={`px-5 py-2.5 ${i === ITEMS.length ? "mt-6 border-t border-border" : ""} ${active ? "bg-panel text-white" : "text-muted hover:text-white"}`}
=======
            className={`px-5 py-2.5 ${active ? "bg-panel text-white" : "text-muted hover:text-white"}`}
>>>>>>> origin/main
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
