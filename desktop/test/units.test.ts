import assert from "node:assert/strict";
import { test } from "node:test";
import { safeName } from "../src/main/files";
import { belongsTo } from "../src/main/match";
import { magicPacket } from "../src/main/station";
import { listWindows } from "../src/main/windows-native";

const claude = { id: "Claude_pzs8sxrjxfjjc!Claude", name: "Claude" };
const w = (exe: string, title = "x") => ({ exe, title });

test("prompt hanya dianggap milik aplikasi yang benar", () => {
  assert.ok(belongsTo(claude, w("C:\\Program Files\\WindowsApps\\Claude_1.2.3.0_x64__pzs8sxrjxfjjc\\app\\claude.exe")));
  assert.ok(!belongsTo(claude, w("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "Claude - Google Chrome")));
  assert.ok(!belongsTo(claude, w("", "Claude")));
  assert.ok(belongsTo({ id: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", name: "Calculator" }, w("C:\\Windows\\System32\\ApplicationFrameHost.exe", "Calculator")));
  assert.ok(belongsTo({ id: "C:\\Tools\\fcc-desktop.exe", name: "Free Claude Code" }, w("C:\\tools\\fcc-desktop.exe")));
});

test("jendela AI yang sedang terbuka dikenali", { skip: process.platform !== "win32" }, (t) => {
  const apps = [claude, { id: "OpenAI.Codex_2p2nqsd0c76g0!App", name: "ChatGPT" }];
  const open = listWindows();
  assert.ok(open.length > 0);
  // Hanya nama aplikasi yang dicetak, bukan judul jendela.
  t.diagnostic("dikenali: " + (apps.filter((a) => open.some((x) => belongsTo(a, x))).map((a) => a.name).join(", ") || "tidak ada yang terbuka"));
});

test("nama file dari perangkat lain tidak bisa keluar dari folder", () => {
  for (const bad of ["../../x.exe", "..\\..\\x.exe", "C:\\Windows\\x.exe", "/etc/x.exe"]) assert.equal(safeName(bad), "x.exe");
  assert.equal(safeName(".."), "_file");
  assert.equal(safeName("con.txt"), "_con.txt");
  assert.equal(safeName("a:b?.txt"), "a_b_.txt");
});

test("paket Wake-on-LAN", () => {
  const p = magicPacket("aa:bb:cc:dd:ee:ff")!;
  assert.equal(p.length, 102);
  assert.equal(p.toString("hex"), "ff".repeat(6) + "aabbccddeeff".repeat(16));
  assert.equal(magicPacket("rusak"), null);
});

test("modul input tiap sistem bisa diimpor di sistem lain", async () => {
  await Promise.all([import("../src/main/input/linux"), import("../src/main/input/macos"), import("../src/main/input/windows")]);
});

test("input Windows siap dipakai", { skip: process.platform !== "win32" }, async () => {
  const { windowsInjector } = await import("../src/main/input/windows");
  windowsInjector().moveBy(0, 0); // nol piksel: memanggil SendInput tanpa mengganggu pengguna
});

test("input Linux siap dipakai", { skip: process.platform !== "linux" || !process.env.DISPLAY }, async () => {
  const { linuxInjector } = await import("../src/main/input/linux");
  linuxInjector().moveBy(0, 0);
});

test("input macOS siap dipakai", { skip: process.platform !== "darwin" }, async () => {
  const { macosInjector } = await import("../src/main/input/macos");
  const i = macosInjector(() => ({ x: 10, y: 10 }));
  i.move(10, 10);
  i.wheel(0, 0);
});
