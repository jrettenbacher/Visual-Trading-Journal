import { loadCoreInput } from "@vtj/analysis";
import { schema } from "@vtj/db";
import { FlexError, STATEMENT_NOT_AVAILABLE } from "@vtj/flex";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ingestTradeConfirms, syncTradeConfirms } from "./confirms.ts";
import { ingestStatement } from "./ingest.ts";
import {
  createConnection,
  inRollback,
  readFixture,
  setupDb,
  teardownDb,
  url,
} from "./test-helpers.ts";

describe.skipIf(!url)("Handelsbestätigungen", () => {
  beforeAll(setupDb);
  afterAll(teardownDb);

  it("speichert nur, was die Tagesabrechnung noch nicht abdeckt, und löscht Abgedecktes", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      await ingestStatement(db, {
        connection,
        xml: readFixture("synthetic/lot-methods.xml"),
        range: { from: "2024-01-01", to: "2024-05-31" },
        mode: "backfill",
      });
      const xml = readFixture("synthetic/trade-confirms.xml");
      const first = await ingestTradeConfirms(db, connection, xml);
      // 5400000006 liegt am 1. Mai, also vor dem Stichtag 31. Mai
      expect(first).toEqual({ stored: 3, removed: 0, unknownAccounts: 0 });

      const [account] = await db.select().from(schema.brokerAccount);
      if (!account) throw new Error("Depot fehlt");
      const { input } = await loadCoreInput(db, [account.id]);
      expect(input.executions.filter((e) => e.provisional).map((e) => e.key)).toEqual([
        "5400000010",
        "5400000011",
        "5400000012",
      ]);

      // Die Tagesabrechnung reicht jetzt bis 3. Juni: alles abgedeckt
      await db
        .update(schema.positionSnapshot)
        .set({ reportDate: "2024-06-03" })
        .where(eq(schema.positionSnapshot.accountId, account.id));
      const again = await ingestTradeConfirms(db, connection, xml);
      expect(again).toEqual({ stored: 0, removed: 3, unknownAccounts: 0 });
      const after = await loadCoreInput(db, [account.id]);
      expect(after.input.executions.some((e) => e.provisional)).toBe(false);
    });
  });

  it("ruft die Query nur mit Query-ID ab; 1003 heißt keine Trades heute", async () => {
    await inRollback(async (db) => {
      const fetches: string[] = [];
      const client = {
        fetchStatement: async (req: { queryId: string }) => {
          fetches.push(req.queryId);
          throw new FlexError("Statement not available", STATEMENT_NOT_AVAILABLE, false);
        },
      } as never;
      const without = await createConnection(db);
      expect(await syncTradeConfirms({ db, client, log: () => {} }, without, "T")).toBeNull();

      const connection = await createConnection(db, {
        queryIds: { activity: "111", tradeConfirm: "222" },
      });
      const result = await syncTradeConfirms({ db, client, log: () => {} }, connection, "T");
      expect(fetches).toEqual(["222"]);
      expect(result).toEqual({ stored: 0, removed: 0, unknownAccounts: 0 });
      const [row] = await db
        .select()
        .from(schema.flexConnection)
        .where(eq(schema.flexConnection.id, connection.id));
      expect(row?.lastConfirmAt).not.toBeNull();
      expect(row?.lastConfirmError).toBeNull();
    });
  });
});
