import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, type WriteStream } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { basename as posixBase } from "node:path/posix";
import { CHUNK } from "../shared/protocol";
import type { Link } from "./link";

export interface Transfer { id: string; peer: string; name: string; size: number; done: number; dir: "in" | "out"; state: "active" | "done" | "error"; path?: string; error?: string }

/** Nama dari perangkat lain tidak boleh menentukan folder tujuan. */
export function safeName(raw: unknown): string {
  let n = posixBase(String(raw ?? "").replace(/\\/g, "/")).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").slice(0, 180);
  if (!n || /^\.*$/.test(n) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = `_${n || "file"}`;
  return n;
}

export function freePath(dir: string, name: string): string {
  const ext = extname(name), stem = basename(name, ext);
  let p = join(dir, name);
  for (let i = 1; existsSync(p); i++) p = join(dir, `${stem} (${i})${ext}`);
  return p;
}

export class Files {
  readonly list = new Map<string, Transfer>();
  private sinks = new Map<string, { out: WriteStream; tmp: string; link: Link }>();
  constructor(private dir: () => string, private changed: (t: Transfer) => void) {}

  begin(link: Link, p: any) {
    const id = String(p.id), size = Number(p.size);
    if (!/^[0-9a-f]{32}$/.test(id) || this.list.has(id) || !(size >= 0)) throw new Error("Permintaan file tidak valid");
    mkdirSync(this.dir(), { recursive: true });
    const tmp = join(this.dir(), `.${id}.part`);
    const out = createWriteStream(tmp, { flags: "wx" });
    const t: Transfer = { id, peer: link.peer.id, name: safeName(p.name), size, done: 0, dir: "in", state: "active" };
    out.on("error", (e) => this.fail(id, e.message));
    this.list.set(id, t);
    this.sinks.set(id, { out, tmp, link });
    this.changed(t);
  }

  chunk(link: Link, data: Buffer) {
    if (data.length < 17) return;
    const id = data.toString("hex", 0, 16), s = this.sinks.get(id), t = this.list.get(id);
    if (!s || !t || s.link !== link) return;
    t.done += data.length - 16;
    if (t.done > t.size) return this.fail(id, "Ukuran file melebihi yang dijanjikan");
    if (!s.out.write(data.subarray(16))) {
      link.ws.pause();
      s.out.once("drain", () => link.ws.resume());
    }
    this.changed(t);
  }

  async end(link: Link, p: any) {
    const id = String(p.id), s = this.sinks.get(id), t = this.list.get(id);
    if (!s || !t || s.link !== link) throw new Error("Transfer tidak ditemukan");
    this.sinks.delete(id);
    await new Promise<void>((ok) => s.out.end(ok));
    if (t.done !== t.size) {
      await unlink(s.tmp).catch(() => {});
      t.state = "error"; t.error = "File tidak lengkap";
      this.changed(t);
      throw new Error(t.error);
    }
    t.path = freePath(this.dir(), t.name);
    await rename(s.tmp, t.path);
    t.state = "done";
    this.changed(t);
  }

  private fail(id: string, why: string) {
    const s = this.sinks.get(id), t = this.list.get(id);
    this.sinks.delete(id);
    if (s) { s.out.destroy(); s.link.ws.resume(); void unlink(s.tmp).catch(() => {}); }
    if (t && t.state === "active") { t.state = "error"; t.error = why; this.changed(t); }
  }

  dropLink(link: Link) {
    for (const [id, s] of this.sinks) if (s.link === link) this.fail(id, "Sambungan terputus");
  }

  async send(link: Link, path: string) {
    const st = statSync(path);
    if (!st.isFile()) throw new Error("Hanya file yang bisa dikirim, bukan folder");
    const raw = randomBytes(16);
    const t: Transfer = { id: raw.toString("hex"), peer: link.peer.id, name: basename(path), size: st.size, done: 0, dir: "out", state: "active", path };
    this.list.set(t.id, t);
    this.changed(t);
    try {
      await link.request("file.begin", { id: t.id, name: t.name, size: t.size });
      for await (const c of createReadStream(path, { highWaterMark: CHUNK })) {
        await link.binary(Buffer.concat([raw, c as Buffer]));
        t.done += (c as Buffer).length;
        this.changed(t);
      }
      await link.request("file.end", { id: t.id }, 60_000);
      t.state = "done";
    } catch (e) {
      t.state = "error";
      t.error = (e as Error).message;
    }
    this.changed(t);
  }
}
