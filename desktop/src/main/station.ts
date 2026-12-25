import { randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { createSocket, type Socket } from "node:dgram";
import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:https";
import { networkInterfaces } from "node:os";
import type { TLSSocket } from "node:tls";
import { generate } from "selfsigned";
import { WebSocket, WebSocketServer } from "ws";
import {
  ALL_PERMS, CODE_MAX_FAILS, CODE_TTL_MS, DISCOVERY_PORT, VERSION,
  newCode, normalizeCode, pairingKey, pairUri, proof, sameProof,
  type Os, type Perms, type Transcript,
} from "../shared/protocol";
import { Link, type Handler } from "./link";

export interface Peer {
  id: string;
  name: string;
  os: Os;
  secret: string;
  perms: Perms;
  macs: string[];
  lastSeen: number;
  /** Ada bila perangkat ini adalah stasiun yang kita hubungi. */
  station?: { hosts: string[]; port: number; fp: string };
}

export interface StationData {
  id: string;
  name: string;
  cert: string;
  key: string;
  peers: Record<string, Peer>;
}

export interface Found { id: string; name: string; os: Os; host: string; port: number }

export async function newStationData(name: string): Promise<StationData> {
  const now = new Date();
  const pems = await generate([{ name: "commonName", value: "Penghubung" }], {
    keyType: "ec",
    curve: "P-256",
    algorithm: "sha256",
    notBeforeDate: new Date(now.getTime() - 86_400_000),
    notAfterDate: new Date(now.getTime() + 20 * 365 * 86_400_000),
  } as any);
  return { id: randomUUID(), name, cert: pems.cert, key: pems.private, peers: {} };
}

const hexFp = (fp256: string) => fp256.replace(/:/g, "").toLowerCase();

export function localAddresses(): string[] {
  const score = (name: string, a: string) =>
    /vethernet|virtual|vmware|docker|loopback|wsl/i.test(name) ? 9
      : a.startsWith("192.168.56.") ? 8
      : a.startsWith("192.168.") ? 0
      : a.startsWith("100.") ? 2 : 1;
  return Object.entries(networkInterfaces())
    .flatMap(([n, list]) => (list ?? []).map((i) => ({ n, i })))
    .filter(({ i }) => i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254."))
    .map(({ n, i }) => ({ a: i.address, s: score(n, i.address) }))
    .filter((x) => x.s < 8)
    .sort((x, y) => x.s - y.s)
    .map((x) => x.a);
}

const VIRTUAL = /vethernet|virtual|vmware|docker|loopback|wsl|tailscale/i;
/** Kartu fisik lebih dulu, karena hanya itu yang bisa membangunkan PC dan penerima membatasi jumlahnya. */
export function macAddresses(): string[] {
  const all = Object.entries(networkInterfaces())
    .flatMap(([n, list]) => (list ?? []).map((i) => ({ n, i })))
    .filter(({ i }) => !i.internal && i.mac !== "00:00:00:00:00:00")
    .sort((a, b) => Number(VIRTUAL.test(a.n)) - Number(VIRTUAL.test(b.n)));
  return [...new Set(all.map(({ i }) => i.mac))];
}

/** Alamat siaran setiap jaringan yang sedang tersambung. */
function broadcasts(): Set<string> {
  const out = new Set(["255.255.255.255"]);
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) {
    if (i.family !== "IPv4" || i.internal) continue;
    const a = i.address.split(".").map(Number), m = i.netmask.split(".").map(Number);
    out.add(a.map((x, k) => (x & m[k]) | (~m[k] & 255)).join("."));
  }
  return out;
}

const firstJson = (ws: WebSocket, ms = 10_000) =>
  new Promise<any>((ok, no) => {
    const done = (f: () => void) => {
      clearTimeout(timer);
      ws.off("message", onMsg);
      ws.off("close", onClose);
      f();
    };
    const onMsg = (d: Buffer, bin: boolean) =>
      done(() => {
        try {
          if (bin) throw new Error();
          ok(JSON.parse(d.toString("utf8")));
        } catch {
          no(new Error("Pesan jabat tangan tidak valid"));
        }
      });
    const onClose = () => done(() => no(new Error("Sambungan ditutup")));
    const timer = setTimeout(() => done(() => no(new Error("Jabat tangan terlalu lama"))), ms);
    ws.on("message", onMsg);
    ws.on("close", onClose);
  });

const clean = (s: unknown, max = 60) => String(s ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, max);
const asOs = (s: unknown): Os => (["windows", "linux", "macos", "android"].includes(s as string) ? (s as Os) : "linux");

const ERRORS: Record<string, string> = {
  code: "Kode salah atau sudah kedaluwarsa",
  unknown: "Perangkat ini belum dipasangkan",
  auth: "Bukti identitas tidak cocok",
  version: "Versi Penghubung berbeda",
};

/**
 * Peristiwa: "change", "link" (Link), "unlink" (Link), "code" (kode baru).
 */
export class Station extends EventEmitter {
  readonly fp: string;
  readonly links = new Map<string, Link>();
  private handlers = new Map<string, { perm: keyof Perms | null; fn: Handler }>();
  private server?: Server;
  private udp?: Socket;
  private code: { value: string; expires: number; fails: number } | null = null;
  private retry = new Map<string, NodeJS.Timeout>();
  private dialing = new Set<string>();
  private handshakes = 0;
  private stopped = false;
  /** PC sedang masuk Sleep: jangan terima sambungan yang akan langsung mati. */
  private asleep = false;
  private asleepTimer?: NodeJS.Timeout;

  constructor(readonly data: StationData, private os: Os, private save: () => void) {
    super();
    this.fp = hexFp(new X509Certificate(data.cert).fingerprint256);
  }

  handle(method: string, perm: keyof Perms | null, fn: Handler) {
    this.handlers.set(method, { perm, fn });
  }

  private dispatch = async (link: Link, method: string, params: any) => {
    const h = this.handlers.get(method);
    if (!h) throw new Error("Perintah tidak dikenal");
    if (h.perm && !link.peer.perms[h.perm]) throw new Error("Izin dimatikan di perangkat tujuan");
    return h.fn(link, params);
  };

  get port(): number {
    const a = this.server?.address();
    return a && typeof a === "object" ? a.port : 0;
  }

  async listen(port: number, discovery = true) {
    const server = createServer({ cert: this.data.cert, key: this.data.key, minVersion: "TLSv1.2" }, (_q, r) => {
      r.writeHead(404).end();
    });
    const wss = new WebSocketServer({ server, maxPayload: 1 << 20 });
    wss.on("connection", (ws, req) => this.accept(ws, req.socket.remoteAddress ?? "").catch(() => ws.close()));
    wss.on("error", () => {});
    this.server = server;
    await new Promise<void>((ok, no) => {
      server.once("error", no);
      server.listen(port, "0.0.0.0", ok);
    });
    if (discovery) this.answerDiscovery();
    for (const p of Object.values(this.data.peers)) if (p.station) this.keepConnected(p.id);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.asleepTimer);
    for (const t of this.retry.values()) clearTimeout(t);
    for (const l of this.links.values()) l.ws.terminate();
    this.udp?.close();
    this.server?.closeAllConnections();
    this.server?.close();
  }

  // ---------- pairing ----------

  openPairing() {
    this.code = { value: newCode(), expires: Date.now() + CODE_TTL_MS, fails: 0 };
    return this.pairing()!;
  }

  closePairing() {
    this.code = null;
  }

  pairing() {
    if (!this.code || Date.now() > this.code.expires) return (this.code = null);
    const hosts = localAddresses();
    const uri = pairUri({ hosts, port: this.port, fp: this.fp, code: this.code.value, name: this.data.name });
    return { code: this.code.value, expires: this.code.expires, hosts, port: this.port, uri };
  }

  // ---------- sisi stasiun ----------

  private async accept(ws: WebSocket, address: string) {
    ws.on("error", () => ws.terminate());
    if (this.asleep || this.handshakes >= 12) return ws.terminate();
    this.handshakes++;
    try {
      const serverNonce = randomBytes(24).toString("hex");
      ws.send(JSON.stringify({ t: "hello", v: VERSION, id: this.data.id, name: this.data.name, os: this.os, nonce: serverNonce }));
      const m = await firstJson(ws);
      const fail = (code: string) => {
        ws.send(JSON.stringify({ t: "err", code }));
        ws.close();
      };
      const clientId = clean(m.id, 64);
      const clientNonce = clean(m.nonce, 128);
      if (!clientId || clientNonce.length < 32 || clientId === this.data.id) return fail("auth");
      const t: Transcript = { fp: this.fp, serverNonce, clientNonce, serverId: this.data.id, clientId };

      let key: Buffer;
      let secret: string | undefined;
      if (m.t === "pair") {
        const code = this.pairing() && this.code;
        if (!code) return fail("code");
        // Dihitung sebelum menunggu, supaya percobaan paralel tidak melewati batas.
        if (++code.fails > CODE_MAX_FAILS) {
          this.code = null;
          this.emit("code");
          return fail("code");
        }
        key = await pairingKey(code.value, serverNonce);
        if (!sameProof(m.proof, proof(key, "client", t)) || this.code !== code) return fail("code");
        this.code = null;
        secret = randomBytes(32).toString("hex");
        const old = this.data.peers[clientId];
        this.data.peers[clientId] = {
          id: clientId, name: clean(m.name) || "Perangkat", os: asOs(m.os), secret,
          perms: old?.perms ?? { ...ALL_PERMS }, macs: [], lastSeen: Date.now(),
        };
        this.emit("code");
      } else if (m.t === "auth") {
        const peer = this.data.peers[clientId];
        if (!peer) return fail("unknown");
        key = Buffer.from(peer.secret, "hex");
        if (!sameProof(m.proof, proof(key, "client", t))) return fail("auth");
        peer.name = clean(m.name) || peer.name;
      } else return fail("auth");

      const peer = this.data.peers[clientId];
      if (Array.isArray(m.macs)) peer.macs = m.macs.slice(0, 8).map((x: unknown) => clean(x, 17));
      ws.send(JSON.stringify({ t: "ok", proof: proof(key, "server", t), secret, macs: macAddresses(), perms: peer.perms }));
      this.attach(ws, peer, address.replace(/^::ffff:/, ""));
    } finally {
      this.handshakes--;
    }
  }

  // ---------- sisi klien ----------

  private open(host: string, port: number, fp?: string): Promise<{ ws: WebSocket; fp: string; hello: any }> {
    return new Promise((ok, no) => {
      // Keaslian tidak bergantung pada CA: sidik jari diperiksa di sini dan diikat ke dalam bukti HMAC.
      const ws = new WebSocket(`wss://${host}:${port}`, { rejectUnauthorized: false, handshakeTimeout: 5000, maxPayload: 1 << 20, allowSynchronousEvents: false });
      let seen = "";
      ws.once("upgrade", (res) => {
        seen = hexFp((res.socket as TLSSocket).getPeerCertificate().fingerprint256 ?? "");
        if (fp && seen !== fp) {
          ws.terminate();
          no(new Error("Sertifikat perangkat berubah. Pasangkan ulang bila memang dipasang ulang."));
        }
      });
      ws.on("error", (e) => no(e));
      firstJson(ws).then(
        (hello) => (hello?.t === "hello" && hello.v === VERSION ? ok({ ws, fp: seen, hello }) : no(new Error(ERRORS.version))),
        no,
      );
    });
  }

  private async greet(host: string, port: number, fp: string | undefined, kind: "pair" | "auth", getKey: (nonce: string, id: string) => Promise<Buffer>) {
    const c = await this.open(host, port, fp);
    try {
      const clientNonce = randomBytes(24).toString("hex");
      const t: Transcript = { fp: c.fp, serverNonce: c.hello.nonce, clientNonce, serverId: c.hello.id, clientId: this.data.id };
      const key = await getKey(c.hello.nonce, c.hello.id);
      const reply = firstJson(c.ws);
      c.ws.send(JSON.stringify({ t: kind, id: this.data.id, name: this.data.name, os: this.os, macs: macAddresses(), nonce: clientNonce, proof: proof(key, "client", t) }));
      const r = await reply;
      if (r?.t !== "ok") throw new Error(ERRORS[r?.code] ?? "Ditolak oleh perangkat tujuan");
      if (!sameProof(r.proof, proof(key, "server", t))) throw new Error("Perangkat tujuan gagal membuktikan identitasnya");
      return { ...c, r };
    } catch (e) {
      c.ws.terminate();
      throw e;
    }
  }

  async pairWith(o: { hosts: string[]; port: number; code: string; fp?: string }): Promise<Peer> {
    let last: Error = new Error("Alamat tidak ada");
    for (const host of o.hosts) {
      try {
        const c = await this.greet(host, o.port, o.fp, "pair", (nonce) => pairingKey(normalizeCode(o.code), nonce));
        const id = clean(c.hello.id, 64);
        const peer: Peer = {
          id, name: clean(c.hello.name) || host, os: asOs(c.hello.os), secret: String(c.r.secret),
          perms: this.data.peers[id]?.perms ?? { ...ALL_PERMS }, macs: c.r.macs ?? [], lastSeen: Date.now(),
          station: { hosts: [host, ...o.hosts.filter((h) => h !== host)], port: o.port, fp: c.fp },
        };
        this.data.peers[id] = peer;
        this.attach(c.ws, peer, host);
        return peer;
      } catch (e) {
        last = e as Error;
        if (last.message === ERRORS.code) break;
      }
    }
    throw last;
  }

  private async keepConnected(id: string, delay = 0) {
    clearTimeout(this.retry.get(id));
    if (this.stopped || this.asleep) return;
    this.retry.set(id, setTimeout(async () => {
      const peer = this.data.peers[id];
      if (!peer?.station || this.links.has(id) || this.dialing.has(id) || this.stopped) return;
      this.dialing.add(id);
      let up = false;
      for (const host of [...peer.station.hosts]) {
        try {
          const c = await this.greet(host, peer.station.port, peer.station.fp, "auth", async () => Buffer.from(peer.secret, "hex"));
          if (!this.data.peers[id] || this.stopped) { c.ws.terminate(); break; }
          peer.name = clean(c.hello.name) || peer.name;
          peer.macs = c.r.macs ?? peer.macs;
          peer.station.hosts = [host, ...peer.station.hosts.filter((h) => h !== host)];
          this.attach(c.ws, peer, host);
          up = true;
          break;
        } catch { /* coba alamat berikutnya */ }
      }
      this.dialing.delete(id);
      if (!up) this.keepConnected(id, Math.min(Math.max(delay * 1.6, 2000), 20_000));
    }, delay));
  }

  reconnectNow() {
    for (const p of Object.values(this.data.peers)) if (p.station && !this.links.has(p.id)) this.keepConnected(p.id);
  }

  /** Memberi tahu semua perangkat sebelum prosesor berhenti, supaya mereka tidak menunggu sambungan yang mati. */
  suspend() {
    this.asleep = true;
    // Kalau Sleep batal, Windows tidak selalu mengirim tanda bangun.
    clearTimeout(this.asleepTimer);
    this.asleepTimer = setTimeout(() => this.resume(), 15_000);
    for (const l of this.links.values()) { l.event("asleep"); l.close(); }
  }

  resume() {
    clearTimeout(this.asleepTimer);
    this.asleep = false;
    this.reconnectNow();
  }

  /** Mengirim sinyal bangun berulang sampai perangkat tersambung lagi. */
  async wake(id: string, ms = 90_000) {
    const peer = this.data.peers[id];
    if (!peer?.macs.length) throw new Error("Alamat kartu jaringan perangkat ini belum dikenal");
    const end = Date.now() + ms;
    for (let n = 0; Date.now() < end; n++) {
      if (this.links.has(id)) return;
      if (!this.data.peers[id] || this.stopped) break;
      await wakeOnLan(peer.macs, peer.station?.hosts);
      if (peer.station && n % 2 === 0 && !this.dialing.has(id)) this.keepConnected(id);
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (!this.links.has(id)) throw new Error("Tidak ada jawaban. Pastikan perangkat itu tidur, bukan mati, dan di jaringan yang sama.");
  }

  private attach(ws: WebSocket, peer: Peer, address: string) {
    const old = this.links.get(peer.id);
    const link = new Link(ws, peer, address, this.dispatch);
    this.links.set(peer.id, link);
    old?.ws.terminate();
    peer.lastSeen = Date.now();
    link.on("close", () => {
      peer.lastSeen = Date.now();
      if (this.links.get(peer.id) === link) this.links.delete(peer.id);
      this.emit("unlink", link);
      this.emit("change");
      if (peer.station && this.data.peers[peer.id] && !this.links.has(peer.id)) this.keepConnected(peer.id, 1000);
    });
    this.save();
    this.emit("link", link);
    this.emit("change");
  }

  forget(id: string) {
    clearTimeout(this.retry.get(id));
    delete this.data.peers[id];
    this.links.get(id)?.close();
    this.save();
    this.emit("change");
  }

  setPerms(id: string, perms: Partial<Perms>) {
    const p = this.data.peers[id];
    if (!p) return;
    Object.assign(p.perms, perms);
    this.save();
    this.emit("perms", id);
    this.emit("change");
  }

  rename(name: string) {
    this.data.name = clean(name) || this.data.name;
    this.save();
    this.emit("change");
  }

  // ---------- penemuan ----------

  private answerDiscovery() {
    const s = createSocket({ type: "udp4", reuseAddr: true });
    s.on("error", () => s.close());
    s.on("message", (buf, from) => {
      if (buf.length > 512) return;
      try {
        const m = JSON.parse(buf.toString("utf8"));
        if (m.penghubung !== VERSION || m.q !== "who") return;
        const { id, name } = this.data;
        s.send(JSON.stringify({ penghubung: VERSION, id, name, os: this.os, port: this.port }), from.port, from.address);
      } catch { /* bukan paket kita */ }
    });
    s.bind(DISCOVERY_PORT, () => (this.udp = s));
  }

  discover(ms = 1500): Promise<Found[]> {
    return new Promise((done) => {
      const found = new Map<string, Found>();
      const s = createSocket("udp4");
      s.on("error", () => {});
      s.on("message", (buf, from) => {
        try {
          const m = JSON.parse(buf.toString("utf8"));
          const port = Number(m.port);
          if (m.penghubung !== VERSION || !m.id || m.id === this.data.id || !(port > 0 && port < 65536)) return;
          if (!found.has(m.id)) found.set(m.id, { id: clean(m.id, 64), name: clean(m.name), os: asOs(m.os), host: from.address, port });
        } catch { /* abaikan */ }
      });
      s.bind(0, () => {
        s.setBroadcast(true);
        const q = JSON.stringify({ penghubung: VERSION, q: "who" });
        for (const t of broadcasts()) s.send(q, DISCOVERY_PORT, t, () => {});
      });
      setTimeout(() => { s.close(); done([...found.values()]); }, ms);
    });
  }
}

export function magicPacket(mac: string): Buffer | null {
  const raw = Buffer.from(mac.replace(/[^0-9a-f]/gi, ""), "hex");
  return raw.length === 6 ? Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(raw)]) : null;
}

/** Dikirim juga langsung ke alamat terakhir, karena sebagian router tidak meneruskan siaran ke Wi-Fi yang tidur. */
export function wakeOnLan(macs: string[], hosts: string[] = []): Promise<void> {
  return new Promise((done) => {
    const s = createSocket("udp4");
    s.on("error", () => done());
    s.bind(0, () => {
      s.setBroadcast(true);
      let left = 0;
      for (const mac of macs) {
        const packet = magicPacket(mac);
        if (!packet) continue;
        for (const to of [...broadcasts(), ...hosts]) for (const port of [7, 9]) {
          left++;
          s.send(packet, port, to, () => { if (--left === 0) { s.close(); done(); } });
        }
      }
      if (!left) { s.close(); done(); }
    });
  });
}
