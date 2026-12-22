import koffi from "koffi";
import { KEYS } from "./keys";
import type { Injector, MediaAction } from "./types";

/** XTest: berjalan di X11 dan pada aplikasi XWayland. Sesi Wayland murni tidak mengizinkan injeksi input. */
export function linuxInjector(): Injector {
  const x11 = koffi.load("libX11.so.6"), xtst = koffi.load("libXtst.so.6");
  const dpy = x11.func("void *XOpenDisplay(const char *name)")(null);
  if (!dpy) throw new Error("Tidak ada server X11");
  const flush = x11.func("int XFlush(void *d)");
  const motion = xtst.func("int XTestFakeMotionEvent(void *d, int screen, int x, int y, unsigned long delay)");
  const rel = xtst.func("int XTestFakeRelativeMotionEvent(void *d, int x, int y, unsigned long delay)");
  const btn = xtst.func("int XTestFakeButtonEvent(void *d, unsigned int b, int down, unsigned long delay)");
  const key = xtst.func("int XTestFakeKeyEvent(void *d, unsigned int k, int down, unsigned long delay)");
  const media: Record<MediaAction, number> = { play: 164, next: 163, prev: 165, up: 115, down: 114, mute: 113 };
  const acc = { x: 0, y: 0 };
  const steps = (axis: "x" | "y", d: number, neg: number, pos: number) => {
    acc[axis] += d;
    while (Math.abs(acc[axis]) >= 120) {
      const b = acc[axis] > 0 ? pos : neg;
      btn(dpy, b, 1, 0);
      btn(dpy, b, 0, 0);
      acc[axis] -= Math.sign(acc[axis]) * 120;
    }
  };
  return {
    move(x, y) { motion(dpy, -1, Math.round(x), Math.round(y), 0); flush(dpy); },
    moveBy(dx, dy) { rel(dpy, dx, dy, 0); flush(dpy); },
    button(b, down) { btn(dpy, b + 1, down ? 1 : 0, 0); flush(dpy); },
    wheel(dx, dy) { steps("y", dy, 4, 5); steps("x", dx, 6, 7); flush(dpy); },
    key(code, down) {
      const k = KEYS[code]?.[1];
      if (k) { key(dpy, k + 8, down ? 1 : 0, 0); flush(dpy); }
    },
    text: () => false,
    media(a) { key(dpy, media[a] + 8, 1, 0); key(dpy, media[a] + 8, 0, 0); flush(dpy); },
  };
}
