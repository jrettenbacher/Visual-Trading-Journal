import { describe, expect, it, vi } from "vitest";
import { backupName, compareTables, libpqEnv, manifestName, withDatabase } from "./backup.ts";
import { BlobContainer, ManagedIdentityToken, parseBlobList } from "./blob.ts";
import { connectionWarnings } from "./checks.ts";
import { emitOps, OPS_EVENTS, opsRecord } from "./events.ts";

describe("Betriebsereignisse", () => {
  it("schreibt eine JSON-Zeile mit Marker, Stufe und Ereignis", () => {
    const at = new Date("2026-12-20T10:00:00Z");
    expect(opsRecord(OPS_EVENTS.flexSyncFailed, { code: "1012" }, "error", at)).toEqual({
      vtj: "ops",
      level: "error",
      event: "flex.sync.failed",
      at: "2026-12-20T10:00:00.000Z",
      code: "1012",
    });
    // Details dürfen Marker und Ereignis nicht überschreiben.
    const r = opsRecord(OPS_EVENTS.workerRun, { vtj: "x", event: "y" } as Record<string, unknown>);
    expect(r.vtj).toBe("ops");
    expect(r.event).toBe("worker.run.completed");
  });

  it("Fehler gehen nach stderr, alles andere nach stdout", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    emitOps(OPS_EVENTS.workerRun);
    emitOps(OPS_EVENTS.jobFailed, { command: "backup" }, "error");
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).event).toBe("worker.run.completed");
    expect(JSON.parse(String(err.mock.calls[0]?.[0])).command).toBe("backup");
    log.mockRestore();
    err.mockRestore();
  });
});

describe("Warnungen je Verbindung", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const base = {
    id: "c1",
    label: "Privat",
    tokenExpiresAt: null,
    lastSyncAt: new Date("2026-12-20T07:00:00Z"),
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };

  it("warnt 14 Tage vor Ablauf des Tokens und danach", () => {
    expect(
      connectionWarnings([{ ...base, tokenExpiresAt: new Date("2027-01-10T00:00:00Z") }], now),
    ).toEqual([]);
    expect(
      connectionWarnings([{ ...base, tokenExpiresAt: new Date("2027-01-03T12:00:00Z") }], now),
    ).toEqual([{ connectionId: "c1", label: "Privat", kind: "token_expiring", value: 14 }]);
    expect(
      connectionWarnings([{ ...base, tokenExpiresAt: new Date("2026-12-19T00:00:00Z") }], now)[0]
        ?.value,
    ).toBe(-2);
  });

  it("meldet Verbindungen ohne erfolgreichen Import seit 36 Stunden", () => {
    expect(
      connectionWarnings([{ ...base, lastSyncAt: new Date("2026-12-19T01:00:00Z") }], now),
    ).toEqual([]);
    expect(
      connectionWarnings([{ ...base, lastSyncAt: new Date("2026-12-19T00:00:00Z") }], now),
    ).toEqual([{ connectionId: "c1", label: "Privat", kind: "stale", value: 36 }]);
  });

  it("neue Verbindungen ohne Import erst nach Ablauf der Frist", () => {
    const fresh = { ...base, lastSyncAt: null, createdAt: new Date("2026-12-20T09:00:00Z") };
    expect(connectionWarnings([fresh], now)).toEqual([]);
    const old = { ...fresh, createdAt: new Date("2026-12-18T00:00:00Z") };
    expect(connectionWarnings([old], now).map((w) => w.kind)).toEqual(["stale"]);
  });
});

describe("Blob Storage", () => {
  it("holt das Token über den Identitätsendpunkt und speichert es zwischen", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ access_token: "tok", expires_on: String(Date.now() / 1000 + 3600) }),
    );
    const t = new ManagedIdentityToken({
      endpoint: "http://localhost:42356/msi/token",
      header: "geheim",
      clientId: "cid",
      fetch,
    });
    expect(await t.token()).toBe("tok");
    expect(await t.token()).toBe("tok");
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toContain("resource=https%3A%2F%2Fstorage.azure.com%2F");
    expect(url).toContain("client_id=cid");
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers["X-IDENTITY-HEADER"]).toBe("geheim");
  });

  it("lädt hoch, listet über mehrere Seiten und lädt herunter", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const page1 = `<?xml version="1.0"?><EnumerationResults><Blobs>
      <Blob><Name>vtj/2026/12/a.dump</Name><Properties><Last-Modified>Sun, 20 Dec 2026 02:30:00 GMT</Last-Modified><Content-Length>12</Content-Length></Properties></Blob>
      </Blobs><NextMarker>m2</NextMarker></EnumerationResults>`;
    const page2 = `<?xml version="1.0"?><EnumerationResults><Blobs>
      <Blob><Name>vtj/2026/12/a&amp;b.json</Name><Properties><Content-Length>3</Content-Length></Properties></Blob>
      </Blobs><NextMarker /></EnumerationResults>`;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (init?.method === "PUT") return new Response(null, { status: 201 });
      if (url.includes("comp=list")) return new Response(url.includes("marker=m2") ? page2 : page1);
      return new Response(new Uint8Array([1, 2, 3]));
    });
    const store = new BlobContainer("vtjbackup", "db-backups", { token: async () => "tok" }, fetch);

    await store.upload("vtj/x y.dump", new Uint8Array([9]), "application/octet-stream");
    expect(calls[0]?.url).toBe("https://vtjbackup.blob.core.windows.net/db-backups/vtj/x%20y.dump");
    const h = calls[0]?.init?.headers as Record<string, string>;
    expect(h.Authorization).toBe("Bearer tok");
    expect(h["x-ms-blob-type"]).toBe("BlockBlob");

    const items = await store.list("vtj/");
    expect(items.map((i) => i.name)).toEqual(["vtj/2026/12/a.dump", "vtj/2026/12/a&b.json"]);
    expect(items[0]?.size).toBe(12);
    expect(items[0]?.lastModified.toISOString()).toBe("2026-12-20T02:30:00.000Z");

    expect([...(await store.download("vtj/2026/12/a.dump"))]).toEqual([1, 2, 3]);
  });

  it("meldet Fehler beim Hochladen mit Status", async () => {
    const store = new BlobContainer(
      "a",
      "c",
      { token: async () => "t" },
      async () => new Response("AuthorizationFailure", { status: 403 }),
    );
    await expect(store.upload("x", new Uint8Array(), "text/plain")).rejects.toThrow(/403/);
  });

  it("ignoriert Einträge ohne Namen", () => {
    expect(parseBlobList("<Blobs><Blob><Properties/></Blob></Blobs>")).toEqual([]);
  });
});

describe("Sicherung", () => {
  it("benennt Sicherungen nach Zeitpunkt, sortierbar und ohne Doppelpunkte", () => {
    const name = backupName(new Date("2026-12-20T02:30:05.123Z"));
    expect(name).toBe("vtj/2026/12/vtj-2026-12-20T02-30-05Z.dump");
    expect(manifestName(name)).toBe("vtj/2026/12/vtj-2026-12-20T02-30-05Z.json");
  });

  it("übergibt die Verbindung als PG-Variablen, nicht in der Befehlszeile", () => {
    const env = libpqEnv("postgresql://admin:p%40ss@db.example:5432/vtj?sslmode=verify-full");
    expect(env).toMatchObject({
      PGHOST: "db.example",
      PGPORT: "5432",
      PGUSER: "admin",
      PGPASSWORD: "p@ss",
      PGDATABASE: "vtj",
      PGSSLMODE: "verify-full",
      PGSSLROOTCERT: "system",
    });
    expect(libpqEnv("postgres://u:p@localhost/vtj", "other")).toMatchObject({
      PGDATABASE: "other",
      PGPORT: "5432",
    });
    expect(libpqEnv("postgres://u:p@localhost/vtj").PGSSLMODE).toBeUndefined();
    expect(withDatabase("postgres://u:p@h:5432/vtj?sslmode=require", "t")).toBe(
      "postgres://u:p@h:5432/t?sslmode=require",
    );
  });

  it("vergleicht Tabellen und Zeilenzahlen mit dem Manifest", () => {
    expect(compareTables({ "public.a": 1 }, { "public.a": 1 })).toEqual([]);
    expect(
      compareTables({ "public.a": 2, "public.b": 0 }, { "public.a": 1, "public.c": 0 }),
    ).toEqual(["public.a: 1 statt 2 Zeilen", "public.b fehlt", "public.c ist nicht im Manifest"]);
  });
});
