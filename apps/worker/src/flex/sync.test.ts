import { schema } from "@vtj/db";
import { FlexClient, type RateLimiter } from "@vtj/flex";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgRateLimiter } from "./pg-rate-limiter.ts";
import { runFlexSync } from "./sync.ts";
import {
  createConnection,
  inRollback,
  readFixture,
  setupDb,
  teardownDb,
  tokenKey,
  url,
} from "./test-helpers.ts";

const noLimit: RateLimiter = { acquire: async () => {} };

/** Simuliert IBKR: SendRequest gibt einen Referenzcode, GetStatement die Datei. */
function fakeIbkr(statement: (fd: string | null, td: string | null) => string | { error: string }) {
  const requests: { path: string; fd: string | null; td: string | null; t: string | null }[] = [];
  let pending: { fd: string | null; td: string | null } = { fd: null, td: null };
  const fetchFn = (async (input: URL) => {
    const u = new URL(input);
    const path = u.pathname.split("/").at(-1) ?? "";
    requests.push({
      path,
      fd: u.searchParams.get("fd"),
      td: u.searchParams.get("td"),
      t: u.searchParams.get("t"),
    });
    if (path === "SendRequest") {
      pending = { fd: u.searchParams.get("fd"), td: u.searchParams.get("td") };
      const r = statement(pending.fd, pending.td);
      if (typeof r !== "string") {
        return new Response(
          `<FlexStatementResponse><Status>Fail</Status><ErrorCode>${r.error}</ErrorCode><ErrorMessage>x</ErrorMessage></FlexStatementResponse>`,
        );
      }
      return new Response(
        "<FlexStatementResponse><Status>Success</Status><ReferenceCode>42</ReferenceCode><Url>https://example.invalid/GetStatement</Url></FlexStatementResponse>",
      );
    }
    return new Response(statement(pending.fd, pending.td) as string);
  }) as unknown as typeof fetch;
  const client = new FlexClient({ limiter: noLimit, fetch: fetchFn, sleep: async () => {} });
  return { client, requests };
}

describe.skipIf(!url)("Flex-Sync je Verbindung", () => {
  beforeAll(setupDb);
  afterAll(teardownDb);

  it("lädt die Historie seit Kontoeröffnung in 365-Tage-Blöcken und setzt danach täglich fort", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      const xml = readFixture("synthetic/single-account.xml");
      // Jede Abfrage liefert eine eigene Datei (anderer Zeitstempel), wie bei IBKR.
      const ibkr = fakeIbkr((fd, td) => xml.replace("20260102;081500", `${fd}${td}`.slice(0, 8)));
      const today = () => "2026-01-02";

      const first = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today },
        {
          connectionId: connection.id,
          mode: "backfill",
          trigger: "test",
        },
      );
      expect(ibkr.requests[0]?.t).toBe("TESTTOKEN");
      // Zuerst das letzte Jahr (Konten und Eröffnungsdatum), dann ab 15.03.2019.
      expect(first.imported[0]).toEqual({ from: "2025-01-02", to: "2026-01-01" });
      expect(first.imported.slice(1, 3)).toEqual([
        { from: "2019-03-15", to: "2020-03-13" },
        { from: "2020-03-14", to: "2021-03-13" },
      ]);
      expect(first.imported.at(-1)?.to).toBe("2026-01-01");
      expect(first.imported).toHaveLength(1 + 7);
      // Nach dem vollständigen Backfill rechnet der Worker Lots und Kampagnen neu.
      expect(first.recomputeError).toBeUndefined();
      expect(first.recompute?.accounts).toEqual([
        { ibkrAccountId: "U9000001", ok: true, openLots: 2, campaigns: 1 },
      ]);

      const [conn] = await db
        .select()
        .from(schema.flexConnection)
        .where(eq(schema.flexConnection.id, connection.id));
      expect(conn?.status).toBe("ok");
      expect(conn?.backfillCompletedAt).not.toBeNull();

      // Fortsetzen: fertige Blöcke werden übersprungen.
      const again = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today },
        {
          connectionId: connection.id,
          mode: "backfill",
          trigger: "test",
        },
      );
      expect(again.imported).toHaveLength(0);
      expect(again.skipped).toHaveLength(7);

      // Täglich: ab dem letzten Import mit 5 Tagen Überlappung.
      const daily = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today: () => "2026-01-05" },
        {
          connectionId: connection.id,
          mode: "daily",
          trigger: "test",
        },
      );
      expect(daily.imported).toEqual([{ from: "2025-12-27", to: "2026-01-04" }]);
    });
  });

  it("hält den Backfill an der Zeitgrenze an und setzt ihn später fort", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db, { historyStart: "2022-01-01" });
      const xml = readFixture("synthetic/single-account.xml");
      const ibkr = fakeIbkr((fd) => xml.replace("20260102;081500", `${fd};000000`));
      const today = () => "2026-01-02";
      const paused = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today, deadline: 0 },
        {
          connectionId: connection.id,
          mode: "backfill",
          trigger: "test",
        },
      );
      expect(paused.paused).toBe(true);
      expect(paused.imported).toHaveLength(0);
      expect(paused.recompute).toBeUndefined();
      const done = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today },
        {
          connectionId: connection.id,
          mode: "daily",
          trigger: "test",
        },
      );
      expect(done.imported[0]).toEqual({ from: "2022-01-01", to: "2022-12-31" });
      expect(done.imported).toHaveLength(5);
    });
  });

  it("lernt ein junges Konto mit kürzerem Zeitraum kennen, wenn IBKR für ein Jahr 1003 meldet", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      const xml = readFixture("synthetic/single-account.xml").replace(
        'dateOpened="20190315"',
        'dateOpened="20250615"',
      );
      // IBKR liefert nichts für Zeiträume, die vor der Kontoeröffnung beginnen.
      const ibkr = fakeIbkr((fd, td) =>
        fd !== null && fd < "20250615"
          ? { error: "1003" }
          : xml.replace("20260102;081500", `${fd}${td}`.slice(0, 8)),
      );
      const res = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today: () => "2026-01-02" },
        {
          connectionId: connection.id,
          mode: "backfill",
          trigger: "test",
        },
      );
      expect(res.error).toBeUndefined();
      expect(res.imported).toEqual([
        { from: "2025-10-04", to: "2026-01-01" },
        { from: "2025-06-15", to: "2026-01-01" },
      ]);
      const [conn] = await db
        .select()
        .from(schema.flexConnection)
        .where(eq(schema.flexConnection.id, connection.id));
      expect(conn).toMatchObject({ status: "ok", lastError: null });
      expect(conn?.backfillCompletedAt).not.toBeNull();
      const failed = await db
        .select()
        .from(schema.importRun)
        .where(eq(schema.importRun.connectionId, connection.id));
      expect(failed.filter((r) => r.status === "failed").map((r) => r.errorCode)).toEqual(["1003"]);
    });
  });

  it("überspringt Blöcke ohne Bericht und vermerkt sie an der Verbindung", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db, { historyStart: "2024-01-01" });
      const xml = readFixture("synthetic/single-account.xml");
      const ibkr = fakeIbkr((fd, td) =>
        fd !== null && fd < "20241231"
          ? { error: "1003" }
          : xml.replace("20260102;081500", `${fd}${td}`.slice(0, 8)),
      );
      const res = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today: () => "2026-01-02" },
        {
          connectionId: connection.id,
          mode: "backfill",
          trigger: "test",
        },
      );
      expect(res.unavailable).toEqual([
        { from: "2024-01-01", to: "2024-06-30" },
        { from: "2024-07-01", to: "2024-12-30" },
      ]);
      expect(res.imported).toEqual([
        { from: "2024-12-31", to: "2025-12-30" },
        { from: "2025-12-31", to: "2026-01-01" },
      ]);
      const [conn] = await db
        .select()
        .from(schema.flexConnection)
        .where(eq(schema.flexConnection.id, connection.id));
      expect(conn).toMatchObject({ status: "ok", lastErrorCode: "1003" });
      expect(conn?.lastError).toMatch(/2024-01-01 bis 2024-06-30/);
    });
  });

  it("fragt Zeiträume, die an einem Samstag enden, nur bis Freitag ab", async () => {
    await inRollback(async (db) => {
      // 2024-11-23 + 364 Tage = 2025-11-22, ein Samstag; heute 2025-11-23 → gestern Samstag.
      const connection = await createConnection(db, { historyStart: "2024-11-23" });
      const xml = readFixture("synthetic/single-account.xml");
      const saturday = (d: string) =>
        new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T00:00:00Z`).getUTCDay() === 6;
      const asked: string[] = [];
      // Wie beobachtet: IBKR meldet 1003, wenn td ein Samstag ist.
      const ibkr = fakeIbkr((fd, td) => {
        asked.push(`${fd}-${td}`);
        return td && saturday(td)
          ? { error: "1003" }
          : xml.replace("20260102;081500", `${fd}${td}`.slice(0, 8));
      });
      const res = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today: () => "2025-11-23" },
        { connectionId: connection.id, mode: "backfill", trigger: "test" },
      );
      expect(res.error).toBeUndefined();
      expect(res.unavailable).toBeUndefined();
      expect(res.imported).toEqual([{ from: "2024-11-23", to: "2025-11-22" }]);
      expect([...new Set(asked)]).toEqual(["20241123-20251121"]);
    });
  });

  it("halbiert einen Block, wenn IBKR den Zeitraum als zu lang ablehnt", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db, { historyStart: "2024-01-01" });
      const xml = readFixture("synthetic/single-account.xml");
      const days = (fd: string, td: string) =>
        (Date.parse(`${td.slice(0, 4)}-${td.slice(4, 6)}-${td.slice(6)}`) -
          Date.parse(`${fd.slice(0, 4)}-${fd.slice(4, 6)}-${fd.slice(6)}`)) /
          86_400_000 +
        1;
      // Angenommen, IBKR erlaubt höchstens 364 Tage je Abfrage.
      const ibkr = fakeIbkr((fd, td) =>
        fd && td && days(fd, td) > 364
          ? { error: "1003" }
          : xml.replace("20260102;081500", `${fd}${td}`.slice(0, 8)),
      );
      const res = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today: () => "2026-01-02" },
        {
          connectionId: connection.id,
          mode: "backfill",
          trigger: "test",
        },
      );
      expect(res.unavailable).toBeUndefined();
      expect(res.imported.slice(0, 2)).toEqual([
        { from: "2024-01-01", to: "2024-06-30" },
        { from: "2024-07-01", to: "2024-12-30" },
      ]);
    });
  });

  it("vermerkt einen abgelaufenen Token an der Verbindung, ohne zu wiederholen", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      const ibkr = fakeIbkr(() => ({ error: "1012" }));
      const res = await runFlexSync(
        { db, client: ibkr.client, tokenKey, today: () => "2026-01-02" },
        {
          connectionId: connection.id,
          mode: "backfill",
          trigger: "test",
        },
      );
      expect(res.error?.code).toBe("1012");
      expect(ibkr.requests).toHaveLength(1);
      const [conn] = await db
        .select()
        .from(schema.flexConnection)
        .where(eq(schema.flexConnection.id, connection.id));
      expect(conn).toMatchObject({ status: "error", lastErrorCode: "1012" });
      expect(conn?.lastError).toMatch(/Token abgelaufen/);
    });
  });

  it("wirft bei vorübergehenden Fehlern, damit pg-boss später wiederholt", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      const ibkr = fakeIbkr(() => ({ error: "1001" }));
      await expect(
        runFlexSync(
          { db, client: ibkr.client, tokenKey, today: () => "2026-01-02" },
          {
            connectionId: connection.id,
            mode: "daily",
            trigger: "test",
          },
        ),
      ).rejects.toThrow(/1001/);
      expect(ibkr.requests).toHaveLength(5);
    });
  });

  it("drosselt Anfragen je Verbindung über die Datenbank", async () => {
    await inRollback(async (db) => {
      const connection = await createConnection(db);
      let now = Date.parse("2026-01-02T08:00:00Z");
      const limiter = new PgRateLimiter(
        db,
        undefined,
        async (ms) => {
          now += ms;
        },
        () => now,
      );
      const times: number[] = [];
      for (let i = 0; i < 11; i++) {
        await limiter.acquire(connection.id);
        times.push(now);
      }
      for (let i = 1; i < times.length; i++) {
        expect((times[i] as number) - (times[i - 1] as number)).toBeGreaterThanOrEqual(1_200);
      }
      expect((times[10] as number) - (times[0] as number)).toBeGreaterThanOrEqual(61_000);
      const rows = await db
        .select()
        .from(schema.flexRequest)
        .where(eq(schema.flexRequest.connectionId, connection.id))
        .orderBy(asc(schema.flexRequest.requestedAt));
      expect(rows).toHaveLength(11);
    });
  });
});
