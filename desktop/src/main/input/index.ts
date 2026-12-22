import { clipboard, screen } from "electron";
import { linuxInjector } from "./linux";
import { macosInjector } from "./macos";
import type { Injector, Rect } from "./types";
import { windowsInjector } from "./windows";
import { KEYS } from "./keys";

let inj: Injector | null = null;
export let inputError = "";

export function injector(): Injector | null {
  if (inj || inputError) return inj;
  try {
    inj = process.platform === "win32" ? windowsInjector()
      : process.platform === "darwin" ? macosInjector(() => screen.getCursorScreenPoint())
      : linuxInjector();
  } catch (e) {
    inputError = `Kontrol tidak tersedia: ${(e as Error).message}`;
  }
  return inj;
}

export function displayRect(id: string | undefined): Rect {
  const d = screen.getAllDisplays().find((x) => String(x.id) === id) ?? screen.getPrimaryDisplay();
  if (process.platform === "win32") return screen.dipToScreenRect(null, d.bounds);
  if (process.platform === "darwin") return d.bounds;
  const s = d.scaleFactor;
  return { x: d.bounds.x * s, y: d.bounds.y * s, width: d.bounds.width * s, height: d.bounds.height * s };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function chord(...codes: string[]) {
  const i = injector();
  if (!i) return;
  for (const c of codes) i.key(c, true);
  await sleep(20);
  for (const c of codes.reverse()) i.key(c, false);
}

export async function paste(text: string) {
  const before = await clipboard.readText();
  await clipboard.writeText(text);
  await sleep(60);
  await chord(process.platform === "darwin" ? "MetaLeft" : "ControlLeft", "KeyV");
  await sleep(350);
  // Hanya dikembalikan bila belum diganti oleh pengguna atau aplikasi lain.
  if ((await clipboard.readText()) === text) await clipboard.writeText(before);
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const unit = (v: unknown) => Math.min(1, Math.max(0, num(v)));

/** Satu per sesi layar. Tombol yang masih tertekan dilepas saat sesi berakhir. */
export class InputSession {
  private keys = new Set<string>();
  private buttons = new Set<0 | 1 | 2>();
  constructor(private rect: () => Rect) {}

  apply(m: any) {
    // Untuk pengujian di PC yang sedang dipakai: catat saja, jangan gerakkan apa pun.
    if (process.env.PENGHUBUNG_INPUT === "catat") return console.log("INPUT " + JSON.stringify(m));
    const i = injector();
    if (!i || !m) return;
    switch (m.k) {
      case "m": {
        const r = this.rect();
        return i.move(r.x + unit(m.x) * (r.width - 1), r.y + unit(m.y) * (r.height - 1));
      }
      case "r": return i.moveBy(Math.round(num(m.x)), Math.round(num(m.y)));
      case "b": {
        if (![0, 1, 2].includes(m.b)) return;
        m.d ? this.buttons.add(m.b) : this.buttons.delete(m.b);
        return i.button(m.b, !!m.d);
      }
      case "w": return i.wheel(Math.max(-2400, Math.min(2400, num(m.x))), Math.max(-2400, Math.min(2400, num(m.y))));
      case "k": {
        if (!Object.hasOwn(KEYS, m.c)) return;
        m.d ? this.keys.add(m.c) : this.keys.delete(m.c);
        return i.key(m.c, !!m.d);
      }
      case "t": {
        const s = String(m.s ?? "").slice(0, 20_000);
        if (s && !i.text(s)) void paste(s);
        return;
      }
    }
  }

  release() {
    const i = injector();
    if (!i) return;
    for (const c of this.keys) i.key(c, false);
    for (const b of this.buttons) i.button(b, false);
    this.keys.clear();
    this.buttons.clear();
  }
}
