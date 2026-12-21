import { schema } from "@vtj/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ingestStatement } from "../flex/ingest.ts";
import {
  createConnection,
  inRollback,
  readFixture,
  setupDb,
  teardownDb,
  url,
} from "../flex/test-helpers.ts";
import { connectionsWithoutCheck, recomputeConnection } from "./recompute.ts";

describe.skipIf(!url)("Neuberechnung aus den Faktentabellen", () => {
  beforeAll(setupDb);
  afterAll(teardownDb);

  it("füllt Lots, Schließungen, Kampagnen und den Abgleich und bleibt bei Wiederholung gleich", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      await ingestStatement(db, {
        connection,
        xml: readFixture("synthetic/wheel-campaign.xml"),
        range: { from: "2025-01-01", to: "2025-04-30" },
        mode: "backfill",
      });
      expect(await connectionsWithoutCheck(db)).toContain(connection.id);

      const first = await recomputeConnection(db, connection.id);
      expect(first.accounts).toEqual([
        { ibkrAccountId: "U9000004", ok: true, openLots: 2, campaigns: 4 },
      ]);
      expect(await connectionsWithoutCheck(db)).not.toContain(connection.id);

      const second = await recomputeConnection(db, connection.id);
      expect(second).toEqual(first);

      const lots = await db.select().from(schema.lot);
      expect(lots.map((l) => [l.conid, l.quantity, l.cost]).sort()).toEqual([
        ["920001", "100", "5000"],
        ["930101", "-1", "-2498.38"],
      ]);

      const closings = await db.select().from(schema.lotClosing);
      expect(closings).toHaveLength(7);
      const expired = closings.filter((c) => c.outcome === "expired");
      expect(expired.map((c) => c.realized).sort()).toEqual(["148.95", "148.95"]);

      const campaigns = await db.select().from(schema.campaign);
      const rut = campaigns.find((c) => c.symbol === "RUT");
      expect(rut).toMatchObject({ status: "open", bound: "200000", nextExpiry: "2025-05-16" });
      const abc = campaigns.find((c) => c.symbol === "ABC");
      expect(abc).toMatchObject({ effectiveCost: "53.0105", marketValue: "5200" });
      expect(abc?.optionStats).toEqual([
        { kind: "+C", total: "1", expired: "0", assigned: "1", closed: "0" },
      ]);

      const [check] = await db.select().from(schema.accountCheck);
      expect(check).toMatchObject({
        ok: true,
        positionsAsOf: "2025-04-30",
        positionDiffs: [],
        realizedDiffs: [],
        warnings: [],
        openLots: 2,
        campaigns: 4,
      });
    });
  });

  it("berücksichtigt vom Nutzer gesetzte Kampagnenanfänge", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      await ingestStatement(db, {
        connection,
        xml: readFixture("synthetic/wheel-campaign.xml"),
        range: { from: "2025-01-01", to: "2025-04-30" },
        mode: "backfill",
      });
      const [account] = await db
        .select({ id: schema.brokerAccount.id })
        .from(schema.brokerAccount)
        .where(eq(schema.brokerAccount.flexConnectionId, connection.id));
      if (!account) throw new Error("Depot fehlt");
      // Covered Call vom 24.02.2025: ab hier neue Kampagne.
      await db
        .insert(schema.campaignStart)
        .values({ accountId: account.id, ibkrKey: "5100000009" });

      const result = await recomputeConnection(db, connection.id);
      expect(result.accounts[0]?.campaigns).toBe(5);
      const xyz = (await db.select().from(schema.campaign))
        .filter((c) => c.symbol === "XYZ")
        .sort((a, b) => a.firstDateTime.localeCompare(b.firstDateTime));
      expect(xyz.map((c) => [c.status, c.cashflowTotal])).toEqual([
        ["closed", "297.9"],
        ["closed", "208.95"],
        ["closed", "756.85"],
      ]);
    });
  });

  it("rechnet Master-Konten über alle Unterkonten", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db, {
        kind: "master",
        masterAccountId: "F9000001",
      });
      await ingestStatement(db, {
        connection,
        xml: readFixture("synthetic/master-account.xml"),
        range: { from: "2025-01-01", to: "2025-12-31" },
        mode: "backfill",
      });
      const r = await recomputeConnection(db, connection.id);
      expect(r.accounts.map((a) => [a.ibkrAccountId, a.ok]).sort()).toContainEqual([
        "U9000002",
        true,
      ]);
      const [rut] = await db
        .select()
        .from(schema.campaign)
        .where(eq(schema.campaign.symbol, "RUT"));
      expect(rut?.bound).toBe("618000");
    });
  });
});
