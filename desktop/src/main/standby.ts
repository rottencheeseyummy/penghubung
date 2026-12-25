import { execFile } from "node:child_process";
import { join } from "node:path";
import { BrowserWindow, powerMonitor, powerSaveBlocker, screen } from "electron";
import { lockWindows } from "./windows-native";

const run = (cmd: string, args: string[]) =>
  new Promise<string>((ok, no) => execFile(cmd, args, { windowsHide: true }, (e, out) => (e ? no(e) : ok(out))));
const ps = (s: string) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", s]);

/**
 * Siaga: PC tampak tidur, tetapi tetap bekerja.
 * Tirai hitam menutup semua monitor dan dikecualikan dari tangkapan layar,
 * jadi orang di depan PC melihat layar gelap sementara perangkat jarak jauh melihat desktop.
 */
export class Standby {
  on = false;
  private curtains: BrowserWindow[] = [];
  private awakeId: number | null = null;
  private wantAwake = false;
  private watchId: number | null = null;
  private holdId: number | null = null;
  private holdTimer?: NodeJS.Timeout;
  private afterWake?: NodeJS.Timeout;
  private displayId: number | null = null;
  private brightness: number | null = null;

  constructor(private changed: () => void) {
    const rebuild = () => { if (this.on) this.hang(); };
    screen.on("display-added", rebuild);
    screen.on("display-removed", rebuild);
    screen.on("display-metrics-changed", (_e, _d, m) => { if (m.includes("bounds")) rebuild(); });
  }

  /** Mencegah PC tertidur sendiri karena tidak dipakai. */
  keepAwake(yes: boolean) {
    this.wantAwake = yes;
    clearInterval(this.afterWake);
    this.block(yes);
  }

  private block(yes: boolean) {
    if (yes && this.awakeId === null) this.awakeId = powerSaveBlocker.start("prevent-app-suspension");
    if (!yes && this.awakeId !== null) { powerSaveBlocker.stop(this.awakeId); this.awakeId = null; }
  }

  /** Selama ditonton, layar harus menyala: layar yang padam tidak bisa ditangkap. */
  watched(yes: boolean) {
    if (yes && this.watchId === null) this.watchId = powerSaveBlocker.start("prevent-display-sleep");
    if (!yes && this.watchId !== null) { powerSaveBlocker.stop(this.watchId); this.watchId = null; }
  }

  /**
   * Windows menidurkan lagi PC yang dibangunkan lewat jaringan setelah sekitar dua menit.
   * PC ditahan sebentar supaya HP sempat menyambung. "Jangan tidur sendiri" baru berlaku lagi setelah
   * PC dipakai, supaya PC yang bangun sendiri di malam hari tidak menyala sampai pagi.
   */
  resumed(holdMs = 180_000) {
    if (this.holdId === null) this.holdId = powerSaveBlocker.start("prevent-app-suspension");
    clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(() => { if (this.holdId !== null) powerSaveBlocker.stop(this.holdId); this.holdId = null; }, holdMs);
    clearInterval(this.afterWake);
    if (!this.wantAwake) return;
    this.block(false);
    const since = Date.now();
    this.afterWake = setInterval(() => {
      if (powerMonitor.getSystemIdleTime() * 1000 >= Date.now() - since) return;
      clearInterval(this.afterWake);
      this.block(true);
    }, 5000);
  }

  async start() {
    if (this.on) return;
    this.on = true;
    // Desktop harus tetap digambar agar bisa ditangkap; yang dipadamkan hanya cahayanya.
    this.displayId = powerSaveBlocker.start("prevent-display-sleep");
    this.hang();
    this.changed();
    if (process.platform === "win32") {
      try {
        const now = Number((await ps("(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness")).trim());
        if (this.on && now > 0) { this.brightness = now; await this.setBrightness(0); }
      } catch { /* monitor eksternal tidak mendukung pengaturan kecerahan */ }
    }
  }

  async stop() {
    if (!this.on) return;
    this.on = false;
    this.drop();
    if (this.displayId !== null) powerSaveBlocker.stop(this.displayId);
    this.displayId = null;
    this.changed();
    if (this.brightness !== null) {
      const b = this.brightness;
      this.brightness = null;
      await this.setBrightness(b).catch(() => {});
    }
  }

  private setBrightness(v: number) {
    return ps(`Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=[uint32]0;Brightness=[byte]${v}} | Out-Null`);
  }

  private drop() {
    for (const w of this.curtains) if (!w.isDestroyed()) w.destroy();
    this.curtains = [];
  }

  private hang() {
    this.drop();
    for (const d of screen.getAllDisplays()) {
      const w = new BrowserWindow({
        ...d.bounds, frame: false, show: false, focusable: false, skipTaskbar: true, resizable: false, movable: false,
        backgroundColor: "#000000", hasShadow: false, roundedCorners: false, webPreferences: { sandbox: true },
      });
      w.setContentProtection(true);
      w.setIgnoreMouseEvents(true);
      w.setAlwaysOnTop(true, "screen-saver");
      w.setBounds(d.bounds);
      w.loadFile(join(__dirname, "curtain.html"));
      w.once("ready-to-show", () => w.showInactive());
      this.curtains.push(w);
    }
  }
}

export function lockScreen() {
  if (process.platform === "win32") lockWindows();
  else if (process.platform === "darwin") void run("pmset", ["displaysleepnow"]);
  else void run("loginctl", ["lock-session"]);
}

export function realSleep() {
  if (process.platform === "win32")
    return ps("Add-Type -AssemblyName System.Windows.Forms; [void][Windows.Forms.Application]::SetSuspendState('Suspend',$false,$false)");
  if (process.platform === "darwin") return run("pmset", ["sleepnow"]);
  return run("systemctl", ["suspend"]);
}
