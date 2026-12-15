export function Placeholder({ title, milestone }: { title: string; milestone: string }) {
  return (
    <section className="rounded border border-border bg-panel p-6">
      <h1 className="mb-2 text-base font-semibold">{title}</h1>
      <p className="text-sm text-muted">Folgt in {milestone}.</p>
    </section>
  );
}
