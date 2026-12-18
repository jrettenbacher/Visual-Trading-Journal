import { describe, expect, it } from "vitest";
import { parseConnectionInput } from "./flex-connection-input";

function form(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

describe("Eingaben für Flex-Verbindungen", () => {
  it("akzeptiert ein Einzelkonto und ignoriert die Master-ID", () => {
    const r = parseConnectionInput(
      form({
        label: " Privat ",
        kind: "single",
        token: "123456789012345678901234",
        queryId: "987654",
        masterAccountId: "F1234567",
      }),
    );
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({ label: "Privat", masterAccountId: null, historyStart: null });
  });

  it("verlangt beim Master-Konto die Master-ID", () => {
    const r = parseConnectionInput(
      form({ label: "GmbH", kind: "master", token: "123456789012", queryId: "1234" }),
    );
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["masterAccountId"]);
    const ok = parseConnectionInput(
      form({
        label: "GmbH",
        kind: "master",
        token: "123456789012",
        queryId: "1234",
        masterAccountId: "f1234567",
        historyStart: "2019-01-01",
      }),
    );
    expect(ok.data).toMatchObject({ masterAccountId: "F1234567", historyStart: "2019-01-01" });
  });

  it("weist offensichtlich falsche Tokens und Query-IDs ab", () => {
    const r = parseConnectionInput(
      form({ label: "x", kind: "single", token: "abc", queryId: "q1" }),
    );
    expect(r.error?.issues.map((i) => i.path[0]).sort()).toEqual(["queryId", "token"]);
  });
});
