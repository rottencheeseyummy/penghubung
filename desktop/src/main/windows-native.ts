import koffi from "koffi";

export interface WinInfo { id: string; title: string; exe: string; active: boolean; minimized: boolean }

let api: ReturnType<typeof load> | null = null;
function load() {
  const u = koffi.load("user32.dll"), k = koffi.load("kernel32.dll"), d = koffi.load("dwmapi.dll");
  const EnumProc = koffi.proto("bool __stdcall EnumProc(intptr hwnd, intptr param)");
  return {
    EnumWindows: u.func("EnumWindows", "bool", [koffi.pointer(EnumProc), "intptr"]),
    IsWindowVisible: u.func("bool __stdcall IsWindowVisible(intptr h)"),
    IsIconic: u.func("bool __stdcall IsIconic(intptr h)"),
    GetWindowTextW: u.func("int __stdcall GetWindowTextW(intptr h, void *buf, int n)"),
    GetWindowLongW: u.func("int __stdcall GetWindowLongW(intptr h, int i)"),
    GetWindow: u.func("intptr __stdcall GetWindow(intptr h, uint32 c)"),
    GetForegroundWindow: u.func("intptr __stdcall GetForegroundWindow()"),
    SetForegroundWindow: u.func("bool __stdcall SetForegroundWindow(intptr h)"),
    ShowWindow: u.func("bool __stdcall ShowWindow(intptr h, int c)"),
    PostMessageW: u.func("bool __stdcall PostMessageW(intptr h, uint32 m, uintptr w, intptr l)"),
    Pid: u.func("uint32 __stdcall GetWindowThreadProcessId(intptr h, _Out_ uint32 *pid)"),
    LockWorkStation: u.func("bool __stdcall LockWorkStation()"),
    Cloaked: d.func("int __stdcall DwmGetWindowAttribute(intptr h, uint32 a, _Out_ uint32 *v, uint32 n)"),
    OpenProcess: k.func("intptr __stdcall OpenProcess(uint32 a, bool i, uint32 pid)"),
    CloseHandle: k.func("bool __stdcall CloseHandle(intptr h)"),
    ImageName: k.func("bool __stdcall QueryFullProcessImageNameW(intptr h, uint32 f, void *buf, _Inout_ uint32 *n)"),
    PowerStatus: k.func("bool __stdcall GetSystemPowerStatus(void *s)"),
  };
}
const native = () => (api ??= load());

const title = (h: number | bigint) => {
  const b = Buffer.alloc(1024);
  const n = native().GetWindowTextW(h, b, 512);
  return b.toString("utf16le", 0, n * 2);
};

function exeOf(h: number | bigint): string {
  const a = native(), pid = [0];
  a.Pid(h, pid);
  const p = a.OpenProcess(0x1000, false, pid[0]);
  if (!p) return "";
  const b = Buffer.alloc(2048), n = [1024];
  const ok = a.ImageName(p, 0, b, n);
  a.CloseHandle(p);
  return ok ? b.toString("utf16le", 0, n[0] * 2) : "";
}

export function listWindows(): WinInfo[] {
  const a = native(), out: WinInfo[] = [];
  const fg = String(a.GetForegroundWindow());
  a.EnumWindows((h: number | bigint) => {
    if (!a.IsWindowVisible(h) || a.GetWindow(h, 4)) return true;
    if (a.GetWindowLongW(h, -20) & 0x80) return true;
    const cloaked = [0];
    a.Cloaked(h, 14, cloaked, 4);
    const t = title(h);
    if (cloaked[0] || !t || t === "Program Manager") return true;
    out.push({ id: String(h), title: t, exe: exeOf(h), active: String(h) === fg, minimized: a.IsIconic(h) });
    return true;
  }, 0);
  return out;
}

export function foreground() {
  const h = native().GetForegroundWindow();
  return h ? { id: String(h), title: title(h), exe: exeOf(h) } : null;
}

/** `nudge` menekan Alt sebentar: Windows hanya mengizinkan pindah fokus dari proses yang baru menerima input. */
export function focusWindow(id: string, nudge: () => void) {
  const a = native(), h = BigInt(id);
  if (a.IsIconic(h)) a.ShowWindow(h, 9);
  nudge();
  return a.SetForegroundWindow(h);
}
export const closeWindow = (id: string) => native().PostMessageW(BigInt(id), 0x10, 0, 0);
export const lockWindows = () => native().LockWorkStation();

export function battery(): { percent: number; charging: boolean } | null {
  const b = Buffer.alloc(12);
  if (!native().PowerStatus(b) || b[2] > 100) return null;
  return { percent: b[2], charging: b[0] === 1 };
}
