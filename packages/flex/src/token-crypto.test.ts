import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptToken, encryptToken, maskToken, parseKey } from "./token-crypto.ts";

describe("Token-Verschlüsselung", () => {
  const key = randomBytes(32);

  it("verschlüsselt und entschlüsselt", () => {
    const c = encryptToken("123456789012345678901234", key);
    expect(c).not.toContain("1234567890");
    expect(decryptToken(c, key)).toBe("123456789012345678901234");
    expect(encryptToken("abc", key)).not.toBe(encryptToken("abc", key));
  });

  it("erkennt Manipulation und falschen Schlüssel", () => {
    const c = Buffer.from(encryptToken("geheim", key), "base64");
    c[c.length - 20] = (c[c.length - 20] as number) ^ 1;
    expect(() => decryptToken(c.toString("base64"), key)).toThrow();
    expect(() => decryptToken(encryptToken("geheim", key), randomBytes(32))).toThrow();
  });

  it("prüft das Schlüsselformat", () => {
    expect(() => parseKey("abc")).toThrow(/64 Hex/);
    expect(parseKey("ab".repeat(32))).toHaveLength(32);
    expect(maskToken("123456789")).toBe("****6789");
  });
});
