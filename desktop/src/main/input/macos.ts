import { execFile } from "node:child_process";
import koffi from "koffi";
import { KEYS } from "./keys";
import type { Injector, MediaAction } from "./types";

/** CGEvent. Membutuhkan izin Accessibility di System Settings. */
export function macosInjector(cursor: () => { x: number; y: number }): Injector {
  const cg = koffi.load("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices");
  const cf = koffi.load("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation");
  koffi.struct("CGPoint", { x: "double", y: "double" });
  const mouse = cg.func("void *CGEventCreateMouseEvent(void *src, uint32 type, CGPoint p, uint32 button)");
  const wheel = cg.func("void *CGEventCreateScrollWheelEvent2(void *src, uint32 unit, uint32 count, int32 a, int32 b, int32 c)");
  const kbd = cg.func("void *CGEventCreateKeyboardEvent(void *src, uint16 key, bool down)");
  const setText = cg.func("void CGEventKeyboardSetUnicodeString(void *e, unsigned long n, const uint16 *s)");
  const setFlags = cg.func("void CGEventSetFlags(void *e, uint64 flags)");
  const post = cg.func("void CGEventPost(uint32 tap, void *e)");
  const release = cf.func("void CFRelease(void *o)");
  const fire = (e: unknown) => { post(0, e); release(e); };
  let held: 0 | 1 | 2 | null = null;
  const mods = new Set<string>();
  const FLAG: Record<string, number> = { Shift: 0x20000, Control: 0x40000, Alt: 0x80000, Meta: 0x100000 };
  const flags = () => [...mods].reduce((f, m) => f | FLAG[m.replace(/(Left|Right)$/, "")], 0);
  const BTN = [0, 2, 1];
  const move = (x: number, y: number) =>
    fire(mouse(null, held === null ? 5 : [6, 27, 7][held], { x, y }, held === null ? 0 : BTN[held]));
  const osa = (s: string) => execFile("osascript", ["-e", s], () => {});
  const media: Record<MediaAction, () => void> = {
    up: () => osa("set volume output volume ((output volume of (get volume settings)) + 6)"),
    down: () => osa("set volume output volume ((output volume of (get volume settings)) - 6)"),
    mute: () => osa("set volume output muted (not (output muted of (get volume settings)))"),
    play: () => osa('tell application "Music" to playpause'),
    next: () => osa('tell application "Music" to next track'),
    prev: () => osa('tell application "Music" to previous track'),
  };
  return {
    move,
    moveBy(dx, dy) { const c = cursor(); move(c.x + dx, c.y + dy); },
    button(b, down) {
      held = down ? b : null;
      fire(mouse(null, [down ? 1 : 2, down ? 25 : 26, down ? 3 : 4][b], cursor(), BTN[b]));
    },
    wheel: (dx, dy) => fire(wheel(null, 0, 2, -Math.round(dy), -Math.round(dx), 0)),
    key(code, down) {
      const k = KEYS[code]?.[2];
      if (k === undefined) return;
      if (/^(Shift|Control|Alt|Meta)/.test(code)) down ? mods.add(code) : mods.delete(code);
      const e = kbd(null, k, down);
      setFlags(e, flags());
      fire(e);
    },
    text(s) {
      for (const ch of s) {
        const u = Uint16Array.from(ch.split("").map((c) => c.charCodeAt(0)));
        for (const down of [true, false]) {
          const e = kbd(null, 0, down);
          setText(e, u.length, u);
          fire(e);
        }
      }
      return true;
    },
    media: (a) => media[a](),
  };
}
