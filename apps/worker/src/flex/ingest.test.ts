import { schema } from "@vtj/db";
import { eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ingestStatement } from "./ingest.ts";
import {
  createConnection,
  inRollback,
  readFixture,
  setupDb,
  teardownDb,
  url,
} from "./test-helpers.ts";

const range = { from: "2025-01-01", to: "2025-12-31" };

describe.skipIf(!url)("Flex-Import in die Datenbank", () => {
  beforeAll(setupDb);
  afterAll(teardownDb);

  it("importiert ein Einzelkonto und erkennt dieselbe Datei wieder", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      const xml = readFixture("synthetic/single-account.xml");

      const first = await ingestStatement(db, { connection, xml, range, mode: "backfill" });
      expect(first.status).toBe("success");
      expect(first.counts).toMatchObject({
        trades: 5,
        closedLots: 2,
        optionEvents: 2,
        cashTransactions: 4,
        positions: 2,
        navs: 3,
        navChanges: 1,
        fxRates: 2,
      });
      expect(first.rows).toEqual({ new: 19, updated: 0, known: 0 });

      const [account] = await db.select().from(schema.brokerAccount);
      expect(account).toMatchObject({
        ibkrAccountId: "U9000001",
        kind: "single",
        baseCurrency: "EUR",
        openedOn: "2019-03-15",
        flexConnectionId: connection.id,
        name: "Testdepot",
      });

      const [trade] = await db
        .select()
        .from(schema.trade)
        .where(eq(schema.trade.tradeId, "5000000001"));
      expect(trade).toMatchObject({
        netCash: "818.95",
        tradePrice: "8.2",
        dateTime: "2025-09-12 15:45:12",
      });
      const [inst] = await db
        .select()
        .from(schema.instrument)
        .where(eq(schema.instrument.conid, "900101"));
      expect(inst).toMatchObject({
        strike: "500",
        expiry: "2026-01-16",
        underlyingConid: "900001",
        multiplier: "100",
      });

      const again = await ingestStatement(db, { connection, xml, range, mode: "backfill" });
      expect(again.status).toBe("duplicate");
      const [raw] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.rawStatement);
      expect(raw?.n).toBe(1);
    });
  });

  it("lädt einen Zeitraum erneut ohne Dubletten", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      const xml = readFixture("synthetic/single-account.xml");
      await ingestStatement(db, { connection, xml, range, mode: "backfill" });
      // Neu erzeugt (anderer Zeitstempel) und eine Buchung von IBKR korrigiert.
      const changed = xml
        .replace('whenGenerated="20260102;081500"', 'whenGenerated="20260103;081500"')
        .replace(
          'amount="14.2" type="Broker Interest Received"',
          'amount="14.25" type="Broker Interest Received"',
        );
      const second = await ingestStatement(db, { connection, xml: changed, range, mode: "daily" });
      expect(second.status).toBe("success");
      expect(second.rows).toEqual({ new: 0, updated: 1, known: 18 });

      const count = async (t: PgTable) =>
        (await db.select({ n: sql<number>`count(*)::int` }).from(t))[0]?.n;
      expect(await count(schema.trade)).toBe(5);
      expect(await count(schema.ibkrClosedLot)).toBe(2);
      expect(await count(schema.cashTransaction)).toBe(4);
      expect(await count(schema.navSnapshot)).toBe(3);
      expect(await count(schema.rawStatement)).toBe(2);
      const [interest] = await db
        .select()
        .from(schema.cashTransaction)
        .where(eq(schema.cashTransaction.transactionId, "6000000104"));
      expect(interest?.amount).toBe("14.25");
    });
  });

  it("legt bei einem Master-Konto Master und Unterkonten an", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db, {
        kind: "master",
        masterAccountId: "F9000000",
      });
      const xml = readFixture("synthetic/master-account.xml");
      const res = await ingestStatement(db, { connection, xml, range, mode: "backfill" });
      expect(res.accounts).toEqual(["U9000002", "U9000003"]);

      const accounts = await db.select().from(schema.brokerAccount);
      const master = accounts.find((a) => a.kind === "master");
      expect(master?.ibkrAccountId).toBe("F9000000");
      const subs = accounts.filter((a) => a.kind === "sub");
      expect(subs.map((a) => a.ibkrAccountId).sort()).toEqual(["U9000002", "U9000003"]);
      for (const s of subs) expect(s.parentId).toBe(master?.id);

      const transfers = await db.select().from(schema.transfer);
      expect(transfers.map((t) => t.counterpartyAccount).sort()).toEqual(["U9000002", "U9000003"]);
    });
  });

  it("lehnt eine Datei ab, deren Konto zu einer anderen Verbindung gehört", async () => {
    await inRollback(async (db) => {
      const xml = readFixture("synthetic/single-account.xml");
      const a = await createConnection(db);
      await ingestStatement(db, { connection: a, xml, range, mode: "backfill" });
      const b = await createConnection(db);
      await expect(
        ingestStatement(db, {
          connection: b,
          xml: xml.replace("081500", "081501"),
          range,
          mode: "backfill",
        }),
      ).rejects.toThrow(/anderen Flex-Verbindung/);
      const runs = await db
        .select()
        .from(schema.importRun)
        .where(eq(schema.importRun.connectionId, b.id));
      expect(runs[0]).toMatchObject({ status: "failed", errorCode: "account" });
    });
  });
});
