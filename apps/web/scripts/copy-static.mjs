// Next.js legt im Standalone-Build keine statischen Dateien ab; hier kopieren,
// damit `pnpm start` und das Docker-Image denselben Ordner nutzen.
import { cpSync, existsSync } from "node:fs";

const target = ".next/standalone/apps/web";
cpSync(".next/static", `${target}/.next/static`, { recursive: true });
if (existsSync("public")) cpSync("public", `${target}/public`, { recursive: true });
