import { Placeholder } from "@/components/placeholder";

export default function DepotPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-base font-semibold">Depotübersicht</h1>
      <Placeholder
        title="Noch keine Depots verbunden"
        milestone="M1 (Anbindung der IBKR-Depots per Flex Query)"
      />
    </div>
  );
}
