import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import type { Peer } from "./station";

type Pending = { ok: (r: any) => void; no: (e: Error) => void; timer: NodeJS.Timeout };
export type Handler = (link: Link, params: any) => unknown;

/** Sambungan yang sudah terbukti asli. Setara di kedua sisi: request, response, event, dan data biner. */
export class Link extends EventEmitter {
  private seq = 0;
  private pending = new Map<number, Pending>();
  private alive = true;
  private beat: NodeJS.Timeout;

  constructor(
    readonly ws: WebSocket,
    readonly peer: Peer,
    readonly address: string,
    private dispatch: (link: Link, method: string, params: any) => Promise<unknown>,
  ) {
    super();
    ws.on("message", (data: Buffer, binary: boolean) => {
      this.alive = true;
      if (binary) this.emit("binary", data);
      else this.onText(data.toString("utf8"));
    });
    ws.on("pong", () => (this.alive = true));
    ws.on("close", () => this.dispose());
    ws.on("error", () => ws.terminate());
    this.beat = setInterval(() => {
      if (!this.alive) return ws.terminate();
      this.alive = false;
      ws.ping();
    }, 10_000);
  }

  private onText(raw: string) {
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m?.t === "req" && typeof m.m === "string") {
      this.dispatch(this, m.m, m.p ?? {}).then(
        (r) => this.raw({ t: "res", i: m.i, r: r ?? null }),
        (e) => this.raw({ t: "res", i: m.i, e: e instanceof Error ? e.message : String(e) }),
      );
    } else if (m?.t === "res") {
      const p = this.pending.get(m.i);
      if (!p) return;
      this.pending.delete(m.i);
      clearTimeout(p.timer);
      if (m.e !== undefined) p.no(new Error(String(m.e)));
      else p.ok(m.r);
    } else if (m?.t === "ev" && typeof m.n === "string") {
      this.emit("event", m.n, m.p ?? {});
    }
  }

  private raw(o: unknown) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o));
  }

  request<T = any>(method: string, params: unknown = {}, timeoutMs = 15_000): Promise<T> {
    if (this.ws.readyState !== 1) return Promise.reject(new Error("Perangkat terputus"));
    const i = ++this.seq;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => {
        this.pending.delete(i);
        no(new Error("Perangkat tidak menjawab"));
      }, timeoutMs);
      this.pending.set(i, { ok, no, timer });
      this.raw({ t: "req", i, m: method, p: params });
    });
  }

  event(name: string, params: unknown = {}) {
    this.raw({ t: "ev", n: name, p: params });
  }

  /** Selesai saat data benar-benar diserahkan ke soket, sehingga file besar tidak menumpuk di memori. */
  binary(data: Buffer): Promise<void> {
    return new Promise((ok, no) => {
      if (this.ws.readyState !== 1) return no(new Error("Perangkat terputus"));
      this.ws.send(data, { binary: true }, (e) => (e ? no(e) : ok()));
    });
  }

  close() {
    this.ws.close();
    setTimeout(() => this.ws.terminate(), 1500).unref();
  }

  private dispose() {
    clearInterval(this.beat);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.no(new Error("Perangkat terputus"));
    }
    this.pending.clear();
    this.emit("close");
    this.removeAllListeners();
  }
}
