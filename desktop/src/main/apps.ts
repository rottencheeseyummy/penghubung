import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { app } from "electron";
import { chord, injector, paste } from "./input";
import { belongsTo, type AppInfo } from "./match";
import { focusWindow, foreground, listWindows } from "./windows-native";


const AI = /^(claude|chatgpt|gemini|copilot|perplexity|grok|deepseek|cursor|lm studio|ollama|msty|jan)$/i;
const NOISE = /uninstall|readme|release notes|documentation|\bmanual\b|website|license/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iconDir = () => join(app.getPath("userData"), "icons");
const iconFile = (id: string) => join(iconDir(), createHash("sha1").update(id).digest("hex") + ".png");

// Ikon diambil dari Shell, sehingga aplikasi Store dan aplikasi biasa diperlakukan sama.
const PS = String.raw`
$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'
$dir=$env:PH_ICONS
$apps=@(Get-StartApps | ForEach-Object { [pscustomobject]@{ id=$_.AppID; name=$_.Name } })
[Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject $apps)); [Console]::Out.Flush()
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
[ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItemImageFactory { [PreserveSig] int GetImage(SZ size, int flags, out IntPtr hbm); }
[StructLayout(LayoutKind.Sequential)] public struct SZ { public int cx, cy; }
[StructLayout(LayoutKind.Sequential)] public struct BIH { public int size, w, h; public short planes, bpp; public int comp, img, xp, yp, used, imp; }
public static class PhIcon {
  [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)] static extern void SHCreateItemFromParsingName(string p, IntPtr b, [In] ref Guid g, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  [DllImport("gdi32.dll")] static extern int GetDIBits(IntPtr dc, IntPtr h, uint s, uint n, IntPtr bits, ref BIH b, uint u);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  public static void Save(string id, string file) {
    Guid g = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"); IShellItemImageFactory f;
    SHCreateItemFromParsingName("shell:AppsFolder\\" + id, IntPtr.Zero, ref g, out f);
    SZ s; s.cx = 96; s.cy = 96; IntPtr h; if (f.GetImage(s, 4, out h) != 0) return;
    try { using (Bitmap b = new Bitmap(96, 96, PixelFormat.Format32bppPArgb)) {
      BitmapData d = b.LockBits(new Rectangle(0,0,96,96), ImageLockMode.WriteOnly, PixelFormat.Format32bppPArgb);
      BIH i = new BIH(); i.size = 40; i.w = 96; i.h = -96; i.planes = 1; i.bpp = 32;
      IntPtr dc = GetDC(IntPtr.Zero); GetDIBits(dc, h, 0, 96, d.Scan0, ref i, 0); ReleaseDC(IntPtr.Zero, dc);
      b.UnlockBits(d); b.Save(file, ImageFormat.Png); } } finally { DeleteObject(h); }
  }
}
'@
$sha=[Security.Cryptography.SHA1]::Create()
foreach($a in $apps){ $n=-join($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($a.id))|ForEach-Object{$_.ToString('x2')}); $f=Join-Path $dir "$n.png"; if(-not(Test-Path -LiteralPath $f)){ try{[PhIcon]::Save($a.id,$f)}catch{} } }
`;

let cache: { at: number; list: AppInfo[] } | null = null;
let loading: Promise<AppInfo[]> | null = null;

const tidy = (raw: AppInfo[]) => {
  const seen = new Set<string>();
  return raw
    .filter((a) => a.id && a.name && !NOISE.test(a.name) && !/^https?:/i.test(a.id) && !seen.has(a.name) && seen.add(a.name))
    .map((a) => (AI.test(a.name) ? { ...a, ai: true } : a))
    .sort((a, b) => a.name.localeCompare(b.name));
};

function loadWindows(): Promise<AppInfo[]> {
  mkdirSync(iconDir(), { recursive: true });
  return new Promise((ok, no) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(PS, "utf16le").toString("base64")], {
      windowsHide: true, env: { ...process.env, PH_ICONS: iconDir() }, stdio: ["ignore", "pipe", "ignore"],
    });
    let buf = "", sent = false;
    p.stdout.setEncoding("utf8").on("data", (d) => {
      buf += d;
      const n = buf.indexOf("\n");
      if (sent || n < 0) return;
      sent = true;
      try { ok(tidy(JSON.parse(buf.slice(0, n)))); } catch (e) { no(e as Error); }
    });
    p.on("error", no);
    p.on("close", () => { if (!sent) no(new Error("Daftar aplikasi tidak bisa dibaca")); });
  });
}

function loadLinux(): AppInfo[] {
  const dirs = ["/usr/share/applications", "/usr/local/share/applications", "/var/lib/flatpak/exports/share/applications", join(homedir(), ".local/share/applications")];
  return tidy(dirs.filter(existsSync).flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".desktop")).flatMap((f) => {
    const s = readFileSync(join(d, f), "utf8").split(/^\[(?!Desktop Entry)/m)[0];
    if (/^(NoDisplay|Hidden)=true/m.test(s)) return [];
    const name = /^Name=(.+)$/m.exec(s)?.[1];
    return name ? [{ id: f, name }] : [];
  })));
}

const loadMac = (): AppInfo[] =>
  tidy(["/Applications", "/System/Applications", join(homedir(), "Applications")].filter(existsSync)
    .flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".app")).map((f) => ({ id: join(d, f), name: basename(f, ".app") }))));

export function listApps(): Promise<AppInfo[]> {
  if (cache) {
    // Daftar lama langsung dipakai; membacanya ulang bisa makan puluhan detik di PC yang lambat.
    if (Date.now() - cache.at > 5 * 60_000) reload().catch(() => {});
    return Promise.resolve(cache.list);
  }
  return reload();
}

function reload(): Promise<AppInfo[]> {
  return (loading ??= (async () => {
    try {
      const list = process.platform === "win32" ? await loadWindows() : process.platform === "darwin" ? loadMac() : loadLinux();
      cache = { at: Date.now(), list };
      return list;
    } finally {
      loading = null;
    }
  })());
}

export async function appIcon(id: string): Promise<string | null> {
  if (!(await listApps()).some((a) => a.id === id)) return null;
  if (process.platform === "darwin") return (await app.getFileIcon(id, { size: "normal" })).toPNG().toString("base64");
  const f = iconFile(id);
  return existsSync(f) ? readFileSync(f).toString("base64") : null;
}

/** Hanya menjalankan aplikasi yang ada di daftar; perangkat lain tidak bisa mengirim perintah bebas. */
export async function launchApp(id: string): Promise<AppInfo> {
  const a = (await listApps()).find((x) => x.id === id);
  if (!a) throw new Error("Aplikasi tidak ditemukan");
  if (process.platform === "win32") spawn("explorer.exe", [`shell:AppsFolder\\${a.id}`], { detached: true, stdio: "ignore" }).unref();
  else if (process.platform === "darwin") execFile("open", [a.id], () => {});
  else execFile("gtk-launch", [a.id], () => {});
  return a;
}

const nudge = () => { injector()?.key("AltLeft", true); injector()?.key("AltLeft", false); };
export const focus = (id: string) => focusWindow(id, nudge);

/**
 * Membuka aplikasi tujuan, menunggu sampai benar-benar di depan, lalu menempelkan teks.
 * Bila jendelanya tidak kunjung di depan, teks TIDAK dikirim supaya tidak masuk ke aplikasi lain.
 */
export async function sendPrompt(p: { app?: string; text: string; enter: boolean }) {
  const text = String(p.text ?? "").slice(0, 100_000);
  if (!text.trim()) throw new Error("Teks kosong");
  if (p.app) {
    const target = (await listApps()).find((x) => x.id === p.app);
    if (!target) throw new Error("Aplikasi tidak ditemukan");
    if (process.platform === "win32") {
      const open = listWindows().find((w) => belongsTo(target, w));
      if (open) focus(open.id);
      else await launchApp(target.id);
      const until = Date.now() + 15_000;
      let ready = false;
      while (!ready && Date.now() < until) {
        await sleep(200);
        const fg = foreground();
        ready = !!fg && belongsTo(target, fg);
        if (!ready) {
          const w = listWindows().find((x) => belongsTo(target, x));
          if (w) focus(w.id);
        }
      }
      if (!ready) throw new Error(`${target.name} tidak muncul di depan, jadi teks belum dikirim`);
      await sleep(open ? 350 : 2500);
      const fg = foreground();
      if (!fg || !belongsTo(target, fg)) throw new Error("Jendela lain mengambil alih, jadi teks belum dikirim");
    } else {
      await launchApp(target.id);
      await sleep(3000);
    }
  }
  await paste(text);
  if (p.enter) await chord("Enter");
}

