export const SCHEMA_VERSION = 1 as const;

export type DocumentKind = "canvas" | "notebook";

export interface EntityMetadata {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export function bundleExtensionForKind(kind: DocumentKind): ".ajna-canvas" | ".ajna-notebook" {
  return kind === "canvas" ? ".ajna-canvas" : ".ajna-notebook";
}

function fillRandomBytes(buffer: Uint8Array): void {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(buffer);
    return;
  }
  for (let i = 0; i < buffer.length; i += 1) {
    buffer[i] = Math.floor(Math.random() * 256);
  }
}

/**
 * Generates an RFC 9562 UUID v7 string (48-bit Unix ms timestamp + version 7 + variant 10 + 74 bits random).
 * Pure TypeScript with no browser DOM dependencies.
 */
export function generateUuidV7(timestampMs: number = Date.now(), randomBytes?: Uint8Array): string {
  const bytes = new Uint8Array(16);
  if (randomBytes && randomBytes.length >= 16) {
    bytes.set(randomBytes.subarray(0, 16));
  } else {
    fillRandomBytes(bytes);
  }

  const ts = Math.max(0, Math.floor(timestampMs));
  bytes[0] = Math.floor(ts / 2 ** 40) & 0xff;
  bytes[1] = Math.floor(ts / 2 ** 32) & 0xff;
  bytes[2] = (ts >>> 24) & 0xff;
  bytes[3] = (ts >>> 16) & 0xff;
  bytes[4] = (ts >>> 8) & 0xff;
  bytes[5] = ts & 0xff;

  const b6 = bytes[6] ?? 0;
  const b8 = bytes[8] ?? 0;
  bytes[6] = (b6 & 0x0f) | 0x70;
  bytes[8] = (b8 & 0x3f) | 0x80;

  let hex = "";
  for (let i = 0; i < 16; i += 1) {
    const byte = bytes[i] ?? 0;
    hex += byte.toString(16).padStart(2, "0");
    if (i === 3 || i === 5 || i === 7 || i === 9) {
      hex += "-";
    }
  }
  return hex;
}
