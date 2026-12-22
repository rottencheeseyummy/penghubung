export interface Rect { x: number; y: number; width: number; height: number }
/** Semua koordinat dalam piksel fisik desktop virtual. */
export interface Injector {
  move(x: number, y: number): void;
  moveBy(dx: number, dy: number): void;
  button(b: 0 | 1 | 2, down: boolean): void;
  wheel(dx: number, dy: number): void;
  key(code: string, down: boolean): void;
  /** Mengembalikan false bila sistem ini tidak bisa mengetik Unicode langsung. */
  text(s: string): boolean;
  media(a: MediaAction): void;
}
export type MediaAction = "play" | "next" | "prev" | "up" | "down" | "mute";
