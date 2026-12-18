import Link from "next/link";

export default function DepotPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-base font-semibold">Depotübersicht</h1>
      <section className="rounded border border-border bg-panel p-6">
        <h2 className="mb-2 text-base font-semibold">Kennzahlen folgen in M3</h2>
        <p className="text-sm text-muted">
          Depots verbindest du unter{" "}
          <Link className="text-accent" href="/verbindungen">
            Verbindungen
          </Link>
          . Die Historie wird im Hintergrund geladen.
        </p>
      </section>
    </div>
  );
}
