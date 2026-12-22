// Menjalankan dua stasiun dari aplikasi terpaket lalu menghubungkannya. Input hanya dicatat, jadi mouse tidak bergerak.
// node test/smoke.mjs [argumen tambahan untuk aplikasi]
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocket } from "ws";

const release = resolve(import.meta.dirname, "../release");
const exe = [
  "win-unpacked/Penghubung.exe", "win-arm64-unpacked/Penghubung.exe",
  "linux-unpacked/penghubung-desktop", "linux-arm64-unpacked/penghubung-desktop",
  "mac/Penghubung.app/Contents/MacOS/Penghubung", "mac-arm64/Penghubung.app/Contents/MacOS/Penghubung",
].map((f) => join(release, f)).find(existsSync);
if (!exe) { console.error("Aplikasi terpaket belum ada di release/. Jalankan electron-builder dulu."); process.exit(2); }

const dir = mkdtempSync(join(tmpdir(), "penghubung-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, info = "", required = true) => {
  if (!ok && required) failed++;
  console.log(`${ok ? "OK   " : required ? "GAGAL" : "LEWAT"} ${name}${info ? `  (${info})` : ""}`);
};
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await f(); if (v) return v; } return null; };

function boot(name, port, debug) {
  const env = { ...process.env, PENGHUBUNG_PROFILE: join(dir, name), PENGHUBUNG_PORT: String(port), PENGHUBUNG_INPUT: "catat" };
  delete env.ELECTRON_RUN_AS_NODE;
  const p = spawn(exe, [`--remote-debugging-port=${debug}`, "--remote-allow-origins=*", ...process.argv.slice(2)], { env, stdio: ["ignore", "pipe", "pipe"] });
  const inst = { p, debug, log: "" };
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (inst.log = (inst.log + d).slice(-20_000)));
  return inst;
}
async function evaluate(inst, file, expression) {
  const pages = await fetch(`http://127.0.0.1:${inst.debug}/json`).then((r) => r.json()).catch(() => []);
  const url = pages.find((x) => x.url.endsWith(file))?.webSocketDebuggerUrl;
  if (!url) return undefined;
  const ws = new WebSocket(url);
  try {
    await new Promise((ok, no) => { ws.on("open", ok); ws.on("error", no); });
    ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    const m = await new Promise((ok, no) => { ws.on("message", (d) => ok(JSON.parse(d))); ws.on("close", () => no(new Error("halaman tertutup"))); });
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description ?? "ekspresi gagal");
    return m.result?.result?.value;
  } finally { ws.close(); }
}
const caller = (inst) => async (m, ...a) => {
  const r = await evaluate(inst, "index.html", `ph.call(${JSON.stringify(m)}, ...${JSON.stringify(a)})`);
  if (!r || r.e) throw new Error(`${m}: ${r?.e ?? "tidak ada jawaban"}`);
  return r.r;
};

const A = boot("a", 47811, 9341), B = boot("b", 47812, 9342), a = caller(A), b = caller(B);
try {
  for (const [n, i] of [["pertama", A], ["kedua", B]]) {
    const up = await until(() => evaluate(i, "index.html", "typeof ph").catch(() => null), 45_000);
    check(`stasiun ${n} terbuka`, up === "object");
  }
  await a("pair.open");
  const { self, pairing } = await a("state");
  check("mendengarkan tanpa kesalahan", self.port === 47811 && !self.error, self.error || self.os);
  await b("pair.with", "127.0.0.1", 47811, pairing.code);
  check("dua stasiun tersambung", await until(async () => (await b("state")).peers.find((p) => p.id === self.id)?.online, 15_000));
  const st = await b("peer.request", self.id, "stats.get", {});
  check("status perangkat", st.ram > 0, JSON.stringify(st));
  const apps = await b("peer.request", self.id, "apps.list", {});
  check("daftar aplikasi", Array.isArray(apps), `${apps.length} aplikasi`);

  await b("screen.open", self.id, { quality: "hemat" });
  const size = await until(() => evaluate(B, "viewer.html", "(()=>{const v=document.querySelector('video');return v&&v.videoWidth>0&&v.currentTime>0?v.videoWidth+'x'+v.videoHeight:''})()").catch(() => ""), 25_000);
  // macOS menunggu persetujuan Screen Recording dari pengguna, yang tidak bisa diberikan mesin build.
  check("layar tampil di perangkat lain", !!size, size || String(await evaluate(B, "viewer.html", "document.body.innerText")).slice(0, 200), process.platform !== "darwin");
} catch (e) {
  check("tanpa kesalahan", false, e.stack);
} finally {
  if (failed) for (const i of [A, B]) console.log(`--- log ${i.debug}\n${i.log.slice(-3000)}`);
  A.p.kill(); B.p.kill();
  await sleep(1500);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(failed ? `${failed} gagal` : "Semua lolos");
  process.exit(failed ? 1 : 0);
}
