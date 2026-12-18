import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Verschlüsselung der Flex-Tokens mit AES-256-GCM.
 * Format (Base64): Version (1 Byte) | IV (12 Byte) | Ciphertext | Tag (16 Byte).
 * Der Schlüssel kommt aus TOKEN_ENCRYPTION_KEY (32 Byte als 64 Hex-Zeichen),
 * in Azure aus dem Key Vault.
 */

const VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
/** Bindet den Ciphertext an seinen Zweck; ein Token-Ciphertext lässt sich nicht anderswo unterschieben. */
const AAD = Buffer.from("vtj:flex-token:v1");

export function parseKey(hex: string | undefined): Buffer {
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("TOKEN_ENCRYPTION_KEY muss 32 Byte als 64 Hex-Zeichen sein");
  }
  const key = Buffer.from(hex, "hex");
  if (process.env.NODE_ENV === "production" && key.every((b) => b === 0)) {
    throw new Error("TOKEN_ENCRYPTION_KEY ist der Platzhalter aus .env.example");
  }
  return key;
}

export function tokenKeyFromEnv(): Buffer {
  return parseKey(process.env.TOKEN_ENCRYPTION_KEY);
}

export function encryptToken(plain: string, key: Buffer): string {
  if (plain.length === 0) throw new Error("Leerer Token");
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, ct, cipher.getAuthTag()]).toString("base64");
}

export function decryptToken(encoded: string, key: Buffer): string {
  const buf = Buffer.from(encoded, "base64");
  if (buf.length < 1 + IV_LENGTH + TAG_LENGTH + 1 || buf[0] !== VERSION) {
    throw new Error("Verschlüsselter Token hat ein unbekanntes Format");
  }
  const iv = buf.subarray(1, 1 + IV_LENGTH);
  const tag = buf.subarray(buf.length - TAG_LENGTH);
  const ct = buf.subarray(1 + IV_LENGTH, buf.length - TAG_LENGTH);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

/** Für Anzeige und Logs: nur die letzten 4 Zeichen. */
export function maskToken(plain: string): string {
  return plain.length <= 4 ? "****" : `****${plain.slice(-4)}`;
}
