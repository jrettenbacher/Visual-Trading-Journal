"use client";

import { type ReactNode, useState } from "react";

/**
 * Zeile einer Order, die sich zu ihren Teilausführungen aufklappen lässt.
 * Zellen und Detailzeilen rendert der Server.
 */
export function ExpandableRows({
  cells,
  details,
  className,
}: {
  cells: ReactNode;
  details: ReactNode | null;
  className: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className={className}>
        <td className="w-6 px-2 py-1.5 align-middle">
          {details ? (
            <button
              type="button"
              aria-expanded={open}
              aria-label={open ? "Teilausführungen zuklappen" : "Teilausführungen aufklappen"}
              onClick={() => setOpen((o) => !o)}
              className="text-muted hover:text-white"
            >
              {open ? "▾" : "▸"}
            </button>
          ) : null}
        </td>
        {cells}
      </tr>
      {open ? details : null}
    </>
  );
}
