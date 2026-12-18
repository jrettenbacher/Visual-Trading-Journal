import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Liest eine Datei aus `fixtures/flex` im Repo (nur für Tests). */
export function readFixture(name: string): string {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/flex");
  return readFileSync(resolve(root, name), "utf8");
}
