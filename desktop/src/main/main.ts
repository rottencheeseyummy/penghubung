import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import {
  app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification,
  powerMonitor, safeStorage, screen, session, shell, Tray,
} from "electron";
import QRCode from "qrcode";
import { PORT, type Os } from "../shared/protocol";
import { QUALITY, type Quality, type Settings, type UiState } from "../shared/ui";
import { appIcon, focus, launchApp, listApps, sendPrompt } from "./apps";
import { Files } from "./files";
import { displayRect, injector, inputError, InputSession } from "./input";
import type { Link } from "./link";
import { Standby, lockScreen, realSleep } from "./standby";
import { localAddresses, newStationData, Station, type StationData } from "./station";
import { stats } from "./stats";
import { allowNetworkWake, NO_WAKE, readPower, readWake, skipSignIn, writePower } from "./wake";
import { closeWindow, listWindows } from "./windows-native";

const OS: Os = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
const at = (f: string) => join(__dirname, f);

// Profil terpisah untuk menjalankan dua stasiun di satu PC saat pengujian.
if (process.env.PENGHUBUNG_PROFILE) app.setPath("userData", process.env.PENGHUBUNG_PROFILE);
const listenPort = Number(process.env.PENGHUBUNG_PORT) || PORT;

// HP tidak bisa menerjemahkan nama mDNS yang dipakai Chromium untuk menyamarkan alamat lokal.
app.commandLine.appendSwitch("disable-features", "WebRtcHideLocalIpsWithMdns");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start).catch((e) => { dialog.showErrorBox("Penghubung", String(e?.stack ?? e)); app.quit(); });

interface Saved { station: StationData; settings: Settings }

async function start() {
  app.setAppUserModelId("id.penghubung.desktop");
  Menu.setApplicationMenu(null);

  // ---------- penyimpanan ----------
  const file = join(app.getPath("userData"), "stasiun.dat");
  const saved = await loadSaved(file);
  const { settings } = saved;
  const save = () => {
    const json = JSON.stringify(saved);
    const body = safeStorage.isEncryptionAvailable() ? Buffer.concat([Buffer.from("E1"), safeStorage.encryptString(json)]) : Buffer.from("P1" + json);
    writeFileSync(file + ".tmp", body, { mode: 0o600 });
    renameSync(file + ".tmp", file);
  };
  save();

  const station = new Station(saved.station, OS, save);
  let netError = "";
  let win: BrowserWindow | null = null;
  let quitting = false;
  const readLid = () => readPower("SUB_BUTTONS", "LIDACTION");
  let lid = await readLid();
  let wake = NO_WAKE;

  // ---------- keadaan untuk antarmuka ----------
  let dirty = false;
  const changed = () => {
    if (dirty) return;
    dirty = true;
    setTimeout(async () => {
      dirty = false;
      updateTray();
      if (win && !win.isDestroyed()) win.webContents.send("state", await state());
    }, 60);
  };
  const state = async (): Promise<UiState> => {
    const p = station.pairing();
    return {
      self: { id: station.data.id, name: station.data.name, os: OS, port: station.port, addresses: localAddresses(), error: netError || inputError },
      peers: Object.values(station.data.peers).map((x) => ({
        id: x.id, name: x.name, os: x.os, online: station.links.has(x.id), address: station.links.get(x.id)?.address ?? "",
        perms: x.perms, lastSeen: x.lastSeen, canWake: x.macs.length > 0 && x.os !== "android",
        watching: [...hosting.values()].some((h) => h.link.peer.id === x.id),
        viewing: [...viewers.values()].some((v) => v.link.peer.id === x.id),
      })),
      pairing: p && { code: p.code, expires: p.expires, qr: await QRCode.toString(p.uri, { type: "svg", margin: 0, errorCorrectionLevel: "L" }) },
      standby: standby.on,
      lid: { supported: !!lid, staysOn: !!lid && lid.ac === 0 && lid.dc === 0 },
      wake: { supported: wake.supported, network: wake.network, direct: wake.direct },
      settings,
      transfers: [...files.list.values()].slice(-20).reverse().map(({ path: _p, ...t }) => t),
    };
  };

  const standby = new Standby(changed);
  standby.keepAwake(settings.keepAwake);
  const checkWake = async () => { wake = await readWake(); changed(); };
  void checkWake();
  // Windows menutup desktop dengan layar kunci yang tidak bisa dilihat atau dikontrol aplikasi biasa.
  const locked = () => OS === "windows" && powerMonitor.getSystemIdleState(60) === "locked";
  const files = new Files(() => settings.downloadDir, (t) => {
    changed();
    if (t.state === "done" && t.dir === "in") notify("File diterima", t.name, () => t.path && shell.showItemInFolder(t.path));
  });
  const notify = (title: string, body: string, click?: () => void) => {
    const n = new Notification({ title, body, silent: true });
    if (click) n.on("click", click);
    n.show();
  };

  // ---------- jendela ----------
  const secure = (w: BrowserWindow) => {
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.webContents.setWebRTCIPHandlingPolicy("default");
  };
  const web = { preload: at("preload.js"), contextIsolation: true, sandbox: true, backgroundThrottling: false };
  const showMain = () => {
    if (win && !win.isDestroyed()) { win.show(); win.focus(); return; }
    win = new BrowserWindow({
      width: 1060, height: 720, minWidth: 760, minHeight: 560, show: false, title: "Penghubung", icon: at("assets/icon.png"),
      backgroundColor: "#f4f5f6", titleBarStyle: "hidden",
      ...(OS === "macos" ? {} : { titleBarOverlay: { color: "#00000000", symbolColor: "#7a828a", height: 40 } }),
      webPreferences: web,
    });
    secure(win);
    win.loadFile(at("index.html"));
    win.once("ready-to-show", () => win?.show());
    // Menutup jendela tidak memutus stasiun; keluar dilakukan dari ikon tray.
    win.on("close", (e) => { if (!quitting) { e.preventDefault(); win?.hide(); } });
    win.on("closed", () => (win = null));
  };

  const engine = new BrowserWindow({ show: false, webPreferences: web });
  secure(engine);
  await engine.loadFile(at("engine.html"));

  // ---------- layar PC ini ditonton perangkat lain ----------
  const hosting = new Map<string, { link: Link; input: InputSession }>();
  let source: { display?: string; audio: boolean } = { audio: false };
  let queue = Promise.resolve();
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(["media", "display-capture", "fullscreen", "keyboardLock", "pointerLock"].includes(perm) && !!wc));
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
    try {
      const all = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
      const want = source.display ?? String(screen.getPrimaryDisplay().id);
      const video = all.find((s) => s.display_id === want) ?? all[0];
      cb(source.audio && OS === "windows" ? { video, audio: "loopback" } : { video });
    } catch {
      cb({});
    }
  });

  const stopHosting = (s: string, tell = true) => {
    const h = hosting.get(s);
    if (!h) return;
    hosting.delete(s);
    standby.watched(hosting.size > 0);
    h.input.release();
    engine.webContents.send("stop", { s });
    if (tell) h.link.event("screen.ended", { s });
    changed();
  };

  station.handle("screen.displays", "view", () =>
    screen.getAllDisplays().map((d, i) => ({ id: String(d.id), name: d.label || `Monitor ${i + 1}`, width: d.size.width, height: d.size.height, primary: d.id === screen.getPrimaryDisplay().id })));
  station.handle("screen.start", "view", async (link, p) => {
    const s = String(p.s);
    if (!/^[\w-]{8,64}$/.test(s) || hosting.has(s)) throw new Error("Sesi tidak valid");
    if (locked()) throw new Error("Komputer terkunci. Buka kuncinya di komputer dulu.");
    for (const [id, h] of hosting) if (h.link.peer.id === link.peer.id) stopHosting(id, false);
    const q = QUALITY[p.quality as Quality] ?? QUALITY.seimbang;
    const display = p.display ? String(p.display) : undefined;
    hosting.set(s, { link, input: new InputSession(() => displayRect(display)) });
    standby.watched(true);
    // PC yang dibangunkan lewat jaringan membiarkan layarnya padam sampai ada gerakan.
    injector()?.moveBy(1, 0);
    injector()?.moveBy(-1, 0);
    changed();
    const job = queue.then(async () => {
      const open = (audio: boolean): Promise<string> => {
        source = { display, audio };
        // DOMException kehilangan pesannya saat menyeberang ke proses utama, jadi pesannya diambil di sana.
        // Argumen kedua memberi izin gestur yang diminta getDisplayMedia.
        return engine.webContents.executeJavaScript(`window.phStart(${JSON.stringify({ s, ...q, audio })}).then(() => "", (e) => e.name + ": " + e.message)`, true);
      };
      let fail = await open(!!p.audio);
      // PC tanpa perangkat suara menolak seluruh tangkapan, padahal gambarnya bisa.
      if (fail && p.audio) fail = await open(false);
      if (fail) throw new Error(fail);
    });
    queue = job.catch(() => {});
    try {
      await job;
    } catch (e) {
      stopHosting(s, false);
      throw new Error(`Layar tidak bisa ditangkap: ${(e as Error).message}`);
    }
    if (!standby.on) notify(`${link.peer.name} melihat layar ini`, "Putuskan kapan saja dari Penghubung.", showMain);
    return { ok: true, control: link.peer.perms.control && !!injector() };
  });
  station.handle("screen.stop", null, (_l, p) => {
    stopHosting(String(p.s), false);
    viewers.get(String(p.s))?.win.close();
  });

  ipcMain.on("input", (e, { s, m }) => {
    if (e.sender !== engine.webContents) return;
    const h = hosting.get(s);
    if (h?.link.peer.perms.control) h.input.apply(m);
  });
  ipcMain.on("session-end", (e, { s }) => { if (e.sender === engine.webContents) stopHosting(s); });

  // ---------- melihat layar perangkat lain ----------
  const viewers = new Map<string, { link: Link; win: BrowserWindow }>();
  const openViewer = async (peerId: string, opt: { quality?: Quality; audio?: boolean; display?: string } = {}) => {
    const link = linkOf(peerId);
    for (const v of viewers.values()) if (v.link.peer.id === peerId) { v.win.focus(); return; }
    const s = randomUUID();
    const phone = link.peer.os === "android";
    const w = new BrowserWindow({
      width: phone ? 460 : 1280, height: phone ? 900 : 780, minWidth: 320, minHeight: 320, title: link.peer.name, icon: at("assets/icon.png"),
      backgroundColor: "#0e0f11", webPreferences: web,
    });
    secure(w);
    viewers.set(s, { link, win: w });
    changed();
    w.on("closed", () => {
      viewers.delete(s);
      link.request("screen.stop", { s }).catch(() => {});
      changed();
    });
    w.on("page-title-updated", (e) => e.preventDefault());
    await w.loadFile(at("viewer.html"));
    w.webContents.send("viewer", { s, name: link.peer.name, os: link.peer.os, status: phone ? "Setujui berbagi layar di HP…" : "Menyambungkan…" });
    try {
      const r = await link.request("screen.start", { s, quality: opt.quality ?? "seimbang", audio: opt.audio ?? !phone, display: opt.display }, 90_000);
      if (!w.isDestroyed()) w.webContents.send("viewer", { s, control: r?.control !== false });
    } catch (e) {
      if (!w.isDestroyed()) w.webContents.send("viewer", { s, error: (e as Error).message });
    }
  };

  ipcMain.on("rtc-out", (e, { s, n, p }) => {
    if (!["rtc.offer", "rtc.answer", "rtc.ice"].includes(n)) return;
    const link = e.sender === engine.webContents ? hosting.get(s)?.link
      : viewers.get(s)?.win.webContents === e.sender ? viewers.get(s)!.link : undefined;
    link?.event(n, { ...p, s });
  });

  // ---------- perintah dari perangkat lain ----------
  station.handle("apps.list", "control", () => listApps());
  station.handle("apps.icon", "control", (_l, p) => appIcon(String(p.id)));
  station.handle("apps.launch", "control", async (_l, p) => void (await launchApp(String(p.id))));
  station.handle("windows.list", "control", () => (OS === "windows" ? listWindows() : []));
  station.handle("windows.focus", "control", (_l, p) => { focus(String(p.id)); });
  station.handle("windows.close", "control", (_l, p) => { closeWindow(String(p.id)); });
  station.handle("prompt.send", "control", (_l, p) => sendPrompt({ app: p.app ? String(p.app) : undefined, text: p.text, enter: p.enter !== false }));
  station.handle("media", "control", (_l, p) => { if (["play", "next", "prev", "up", "down", "mute"].includes(p.a)) injector()?.media(p.a); });
  station.handle("stats.get", null, () => ({ ...stats(), standby: standby.on, locked: locked(), ...(OS === "windows" ? { wake: wake.network } : {}) }));
  station.handle("clip.set", "clipboard", async (_l, p) => { lastClip = String(p.text ?? "").slice(0, 500_000); await clipboard.writeText(lastClip); });
  station.handle("clip.get", "clipboard", async () => (await clipboard.readText()).slice(0, 500_000));
  station.handle("file.begin", "files", (l, p) => files.begin(l, p));
  station.handle("file.end", "files", (l, p) => files.end(l, p));
  station.handle("power", "control", (_l, p) => {
    if (p.a === "standby.on") void standby.start();
    else if (p.a === "standby.off") void standby.stop();
    else if (p.a === "lock") lockScreen();
    else if (p.a === "sleep") setTimeout(() => void realSleep(), 400);
    else throw new Error("Perintah daya tidak dikenal");
  });

  station.on("link", (link: Link) => {
    link.on("binary", (d: Buffer) => { if (link.peer.perms.files) files.chunk(link, d); });
    link.on("event", (n: string, p: any) => {
      const s = String(p.s);
      if (n.startsWith("rtc.")) {
        if (hosting.get(s)?.link === link) engine.webContents.send("rtc", { s, n, p });
        else if (viewers.get(s)?.link === link) viewers.get(s)!.win.webContents.send("rtc", { s, n, p });
      } else if (n === "screen.ended" && viewers.get(s)?.link === link) {
        viewers.get(s)!.win.webContents.send("viewer", { s, error: "Berbagi layar dihentikan" });
      }
    });
  });
  station.on("unlink", (link: Link) => {
    for (const [s, h] of hosting) if (h.link === link) stopHosting(s, false);
    for (const v of viewers.values()) if (v.link === link && !v.win.isDestroyed()) v.win.webContents.send("viewer", { error: "Perangkat terputus" });
    files.dropLink(link);
  });
  station.on("perms", (id: string) => {
    for (const [s, h] of hosting) if (h.link.peer.id === id && !h.link.peer.perms.view) stopHosting(s);
    for (const h of hosting.values()) if (h.link.peer.id === id && !h.link.peer.perms.control) h.input.release();
  });
  station.on("change", changed);
  station.on("code", changed);

  // ---------- clipboard otomatis ----------
  let lastClip = await clipboard.readText();
  setInterval(async () => {
    if (!settings.clipboardSync) return;
    const now = await clipboard.readText().catch(() => "");
    if (now === lastClip || !now) return;
    lastClip = now;
    for (const l of station.links.values()) if (l.peer.perms.clipboard) l.request("clip.set", { text: now.slice(0, 500_000) }).catch(() => {});
  }, 1000);

  // ---------- perintah dari antarmuka sendiri ----------
  const linkOf = (id: string) => {
    const l = station.links.get(id);
    if (!l) throw new Error("Perangkat tidak tersambung");
    return l;
  };
  const RELAY = new Set(["apps.list", "apps.icon", "apps.launch", "prompt.send", "power", "stats.get", "media", "windows.list", "windows.focus", "screen.displays"]);
  const calls: Record<string, (...a: any[]) => unknown> = {
    "state": state,
    "pair.open": () => { station.openPairing(); changed(); },
    "pair.close": () => { station.closePairing(); changed(); },
    "pair.with": async (host: string, port: number, code: string) => { await station.pairWith({ hosts: [host], port, code }); },
    "discover": () => station.discover(),
    "peer.forget": (id: string) => station.forget(id),
    "peer.perms": (id: string, p: any) => station.setPerms(id, p),
    "peer.wake": (id: string) => station.wake(id),
    "peer.request": (id: string, m: string, p: unknown) => {
      if (!RELAY.has(m)) throw new Error("Perintah tidak diizinkan");
      return linkOf(id).request(m, p, m === "apps.list" ? 60_000 : 25_000);
    },
    "peer.stopWatching": (id: string) => { for (const [s, h] of hosting) if (h.link.peer.id === id) stopHosting(s); },
    "screen.open": openViewer,
    "clip.send": async (id: string) => linkOf(id).request("clip.set", { text: (await clipboard.readText()).slice(0, 500_000) }),
    "clip.take": async (id: string) => { const t = await linkOf(id).request<string>("clip.get"); lastClip = t; await clipboard.writeText(t); },
    "file.pick": async (id: string) => {
      const r = await dialog.showOpenDialog(win!, { properties: ["openFile", "multiSelections"] });
      for (const p of r.filePaths) await files.send(linkOf(id), p);
    },
    "file.send": async (id: string, paths: string[]) => { for (const p of paths) await files.send(linkOf(id), p); },
    "folder.open": () => { mkdirSync(settings.downloadDir, { recursive: true }); return shell.openPath(settings.downloadDir); },
    "folder.pick": async () => {
      const r = await dialog.showOpenDialog(win!, { properties: ["openDirectory", "createDirectory"], defaultPath: settings.downloadDir });
      if (r.filePaths[0]) { settings.downloadDir = r.filePaths[0]; save(); changed(); }
    },
    "self.rename": (n: string) => station.rename(n),
    "standby": (on: boolean) => (on ? standby.start() : standby.stop()),
    "set": async (key: string, v: boolean) => {
      if (key === "keepAwake") { settings.keepAwake = v; standby.keepAwake(v); }
      else if (key === "clipboardSync") { lastClip = await clipboard.readText(); settings.clipboardSync = v; }
      else if (key === "autostart") { settings.autostart = v; app.setLoginItemSettings({ openAtLogin: v, args: ["--tersembunyi"] }); }
      save();
      changed();
    },
    "lid": async (stayOn: boolean) => {
      if (!lid) return;
      if (stayOn) { settings.lidSaved ??= lid; await writePower("SUB_BUTTONS", "LIDACTION", { ac: 0, dc: 0 }); }
      else { await writePower("SUB_BUTTONS", "LIDACTION", settings.lidSaved ?? { ac: 1, dc: 1 }); settings.lidSaved = null; }
      lid = await readLid();
      save();
      changed();
    },
    "wake.network": async (on: boolean) => {
      const hibernate = await readPower("SUB_SLEEP", "HIBERNATEIDLE");
      const before = settings.wakeSaved ?? { armed: wake.armed, hibernate };
      await allowNetworkWake(on, before.armed);
      await checkWake();
      if (wake.network !== on) throw new Error("Windows tidak menerima perubahan ini. Periksa kartu jaringan di Device Manager.");
      // Hibernasi mematikan kartu jaringan. Saat memakai baterai dibiarkan, karena itu menyelamatkan pekerjaan bila baterai habis.
      if (on && hibernate) await writePower("SUB_SLEEP", "HIBERNATEIDLE", { ac: 0, dc: hibernate.dc });
      if (!on && before.hibernate) await writePower("SUB_SLEEP", "HIBERNATEIDLE", before.hibernate);
      settings.wakeSaved = on ? before : null;
      save();
    },
    "wake.direct": async (yes: boolean) => {
      await skipSignIn(yes);
      await checkWake();
      if (wake.direct !== yes) throw new Error("Windows tidak menerima perubahan ini. Mungkin diatur oleh organisasi.");
    },
  };
  ipcMain.handle("call", async (e, method: string, args: unknown[]) => {
    if (e.sender !== win?.webContents || !Object.hasOwn(calls, method)) return { e: "Tidak diizinkan" };
    try {
      return { r: await calls[method](...args) };
    } catch (err) {
      return { e: (err as Error).message };
    }
  });

  // ---------- tray, pintasan, daya ----------
  const tray = new Tray(nativeImage.createFromPath(at("assets/tray.png")));
  const quit = () => { quitting = true; app.quit(); };
  let trayKey = "";
  const updateTray = () => {
    const online = station.links.size, seen = hosting.size;
    const key = `${online}|${seen}|${standby.on}`;
    if (key === trayKey) return;
    trayKey = key;
    tray.setToolTip(seen ? "Penghubung: layar ini sedang ditonton" : `Penghubung: ${online} perangkat tersambung`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Buka Penghubung", click: showMain },
      { label: standby.on ? "Akhiri Siaga" : "Mulai Siaga", accelerator: "Ctrl+Alt+S", click: () => void (standby.on ? standby.stop() : standby.start()) },
      { label: "Putuskan semua penonton", enabled: seen > 0, click: () => { for (const s of [...hosting.keys()]) stopHosting(s); } },
      { type: "separator" },
      { label: "Keluar", click: quit },
    ]));
  };
  tray.on("click", showMain);
  updateTray();
  globalShortcut.register("Control+Alt+S", () => void (standby.on ? standby.stop() : standby.start()));

  app.on("second-instance", showMain);
  app.on("activate", showMain);
  app.on("window-all-closed", () => {});
  let cleaned = false;
  app.on("before-quit", (e) => {
    quitting = true;
    if (cleaned) return;
    // Kecerahan layar harus pulih sebelum proses berhenti.
    e.preventDefault();
    for (const s of [...hosting.keys()]) stopHosting(s);
    void standby.stop().finally(() => { cleaned = true; station.stop(); app.quit(); });
  });
  powerMonitor.on("suspend", () => station.suspend());
  powerMonitor.on("resume", () => { standby.resumed(); station.resume(); });

  try {
    await station.listen(listenPort, !process.env.PENGHUBUNG_PORT);
  } catch (e) {
    netError = (e as NodeJS.ErrnoException).code === "EADDRINUSE" ? `Port ${listenPort} dipakai aplikasi lain` : (e as Error).message;
  }
  if (!process.argv.includes("--tersembunyi")) showMain();
  injector();
  void listApps().catch(() => {});
}

async function loadSaved(file: string): Promise<Saved> {
  if (existsSync(file)) {
    const b = readFileSync(file);
    const json = b.toString("utf8", 0, 2) === "E1" ? safeStorage.decryptString(b.subarray(2)) : b.toString("utf8", 2);
    return JSON.parse(json);
  }
  return {
    station: await newStationData(hostname()),
    settings: { autostart: false, keepAwake: true, clipboardSync: false, downloadDir: join(app.getPath("downloads"), "Penghubung"), lidSaved: null },
  };
}
