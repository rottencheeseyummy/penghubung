export interface Ph {
  call(method: string, ...args: unknown[]): Promise<{ r?: any; e?: string }>;
  send(channel: "rtc-out" | "input" | "session-end", data: unknown): void;
  on(channel: "state" | "rtc" | "stop" | "viewer", fn: (d: any) => void): () => void;
  pathOf(f: File): string;
}
export const ph = (globalThis as any).ph as Ph;
export async function call<T = any>(method: string, ...args: unknown[]): Promise<T> {
  const { r, e } = await ph.call(method, ...args);
  if (e) throw new Error(e);
  return r;
}
