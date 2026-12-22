import koffi from "koffi";
import { KEYS } from "./keys";
import type { Injector, MediaAction } from "./types";

// INPUT 64-bit: type @0, union @8, total 40 byte.
const SIZE = 40;
const mouse = (dx: number, dy: number, data: number, flags: number) => {
  const b = Buffer.alloc(SIZE);
  b.writeInt32LE(dx, 8);
  b.writeInt32LE(dy, 12);
  b.writeInt32LE(data, 16);
  b.writeUInt32LE(flags, 20);
  return b;
};
const kbd = (vk: number, scan: number, flags: number) => {
  const b = Buffer.alloc(SIZE);
  b.writeUInt32LE(1, 0);
  b.writeUInt16LE(vk, 8);
  b.writeUInt16LE(scan, 10);
  b.writeUInt32LE(flags, 12);
  return b;
};
const KEYUP = 2, UNICODE = 4, SCANCODE = 8, EXT = 1;
const VK: Record<MediaAction, number> = { play: 0xb3, next: 0xb0, prev: 0xb1, up: 0xaf, down: 0xae, mute: 0xad };

/** Pustaka baru dimuat saat dipanggil, karena berkas ini juga ikut di Linux dan macOS. */
export function windowsInjector(): Injector {
  const user32 = koffi.load("user32.dll");
  const SendInput = user32.func("uint32 __stdcall SendInput(uint32 n, void *inputs, int size)");
  const GetSystemMetrics = user32.func("int __stdcall GetSystemMetrics(int i)");
  const send = (...list: Buffer[]) => void SendInput(list.length, Buffer.concat(list), SIZE);
  return {
    move(x, y) {
      const vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
      const n = (v: number, o: number, len: number) => Math.round(((v - o + 0.5) * 65536) / len);
      send(mouse(n(x, vx, vw), n(y, vy, vh), 0, 0x8000 | 0x4000 | 0x0001));
    },
    moveBy: (dx, dy) => send(mouse(dx, dy, 0, 1)),
    button: (b, down) => send(mouse(0, 0, 0, [down ? 2 : 4, down ? 0x20 : 0x40, down ? 8 : 0x10][b])),
    wheel(dx, dy) {
      if (dy) send(mouse(0, 0, -Math.round(dy), 0x0800));
      if (dx) send(mouse(0, 0, Math.round(dx), 0x1000));
    },
    key(code, down) {
      const sc = KEYS[code]?.[0];
      if (sc) send(kbd(0, sc & 0xff, SCANCODE | (sc > 0xff ? EXT : 0) | (down ? 0 : KEYUP)));
    },
    text(s) {
      const list: Buffer[] = [];
      for (const u of s.replace(/\r\n?/g, "\n").split("")) {
        if (u === "\n") list.push(kbd(0, 0x1c, SCANCODE), kbd(0, 0x1c, SCANCODE | KEYUP));
        else list.push(kbd(0, u.charCodeAt(0), UNICODE), kbd(0, u.charCodeAt(0), UNICODE | KEYUP));
      }
      for (let i = 0; i < list.length; i += 200) send(...list.slice(i, i + 200));
      return true;
    },
    media: (a) => send(kbd(VK[a], 0, EXT), kbd(VK[a], 0, EXT | KEYUP)),
  };
}
