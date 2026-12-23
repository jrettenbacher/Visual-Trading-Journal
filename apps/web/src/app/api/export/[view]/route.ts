import { buildExport, isExportView } from "@/lib/export";
import { loadJournal } from "@/lib/journal-db";
import { getPortfolio } from "@/lib/portfolio";
import { requireUser } from "@/lib/session";
import { today } from "@/lib/view-helpers";

export const dynamic = "force-dynamic";

/** CSV-Download eines Bereichs, mit denselben Such- und Filterparametern wie die Seite. */
export async function GET(request: Request, ctx: { params: Promise<{ view: string }> }) {
  const session = await requireUser();
  const { view } = await ctx.params;
  if (!isExportView(view)) return new Response("Unbekannter Bereich", { status: 404 });
  const [p, journal] = await Promise.all([
    getPortfolio(session.user.id),
    loadJournal(session.user.id),
  ]);
  if (!p) return new Response("Noch kein Depot verbunden", { status: 404 });
  const sp = new URL(request.url).searchParams;
  const get = (k: string) => sp.get(k) ?? "";
  const csv = buildExport(view, p, journal, {
    q: get("q"),
    stimmung: get("stimmung"),
    kommentar: get("kommentar"),
    art: get("art"),
    risiko: get("risiko"),
    branche: get("branche"),
    strategie: get("strategie"),
    sort: get("sort"),
  });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="vtj-${view}-${today()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
