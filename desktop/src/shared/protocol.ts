import { createHmac, pbkdf2, randomInt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

export const VERSION = 1;
export const PORT = 47801;
export const DISCOVERY_PORT = 47800;
export const CHUNK = 64 * 1024;
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const CODE_TTL_MS = 5 * 60_000;
export const CODE_MAX_FAILS = 5;

export type Os = "windows" | "linux" | "macos" | "android";

export interface Perms {
  view: boolean;
  control: boolean;
  files: boolean;
  clipboard: boolean;
}
export const ALL_PERMS: Perms = { view: true, control: true, files: true, clipboard: true };

export type Role = "client" | "server";

export interface Transcript {
  fp: string;
  serverNonce: string;
  clientNonce: string;
  serverId: string;
  clientId: string;
}

export function proof(key: Buffer, role: Role, t: Transcript): string {
  return createHmac("sha256", key)
    .update([role, t.fp, t.serverNonce, t.clientNonce, t.serverId, t.clientId].join("|"))
    .digest("hex");
}

export function sameProof(a: unknown, b: string): boolean {
  if (typeof a !== "string" || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

const kdf = promisify(pbkdf2);
/** Kode pendek diperlambat supaya bukti yang tertangkap tidak bisa ditebak secara offline. */
export function pairingKey(code: string, serverNonce: string): Promise<Buffer> {
  return kdf(normalizeCode(code), serverNonce, 200_000, 32, "sha256");
}

export const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function newCode(): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

export function pairUri(o: { hosts: string[]; port: number; fp: string; code: string; name: string }): string {
  const q = new URLSearchParams({ h: o.hosts.join(","), p: String(o.port), f: o.fp, c: o.code, n: o.name });
  return `penghubung://pair?${q}`;
}

export function parsePairUri(uri: string) {
  const m = /^penghubung:\/\/pair\?(.+)$/.exec(uri.trim());
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  const fp = q.get("f") ?? "";
  const hosts = (q.get("h") ?? "").split(",").filter(Boolean);
  const port = Number(q.get("p") ?? PORT);
  if (!/^[0-9a-f]{64}$/.test(fp) || !hosts.length || !(port > 0 && port < 65536)) return null;
  return { hosts, port, fp, code: normalizeCode(q.get("c") ?? ""), name: q.get("n") ?? "" };
}
