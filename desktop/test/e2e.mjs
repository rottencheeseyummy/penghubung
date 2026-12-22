// Uji ujung ke ujung: dua stasiun nyata di satu PC. Jalankan: node test/e2e.mjs
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import electron from "electron";
import koffi from "koffi";
import { WebSocket } from "ws";

const dir = mkdtempSync(join(tmpdir(), "penghubung-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, info = "") => { if (!ok) failed++; console.log(`${ok ? "OK  " : "GAGAL"} ${name}${info ? `  (${info})` : ""}`); };

function boot(name, port, debug) {
  const env = { ...process.env, PENGHUBUNG_PROFILE: join(dir, name), PENGHUBUNG_PORT: String(port) };
  delete env.ELECTRON_RUN_AS_NODE;
  const p = spawn(electron, [".", `--remote-debugging-port=${debug}`, "--remote-allow-origins=*"], { env, stdio: ["ignore", "pipe", "pipe"] });
  p.stderr.on("data", (d) => /error|exception/i.test(d) && !/DevTools|gpu|cache/i.test(d) && console.log(`[${name}] ${String(d).trim().slice(0, 400)}`));
  return { p, debug };
}
async function page(inst, file, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    const t = await fetch(`http://127.0.0.1:${inst.debug}/json`).then((r) => r.json()).catch(() => []);
    const hit = t.find((x) => x.url.endsWith(file));
    if (hit) {
      const ws = new WebSocket(hit.webSocketDebuggerUrl);
      await new Promise((ok, no) => { ws.on("open", ok); ws.on("error", no); });
      let id = 0;
      const wait = new Map();
      ws.on("message", (d) => { const m = JSON.parse(d); wait.get(m.id)?.(m); });
      return async (expr) => {
        const i = ++id;
        const m = await new Promise((ok) => { wait.set(i, ok); ws.send(JSON.stringify({ id: i, method: "Runtime.evaluate", params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
        if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description ?? "gagal");
        return m.result?.result?.value;
      };
    }
  }
  throw new Error(`Halaman ${file} tidak muncul`);
}
const caller = (ev) => async (m, ...a) => {
  const r = await ev(`ph.call(${JSON.stringify(m)}, ...${JSON.stringify(a)})`);
  if (r.e) throw new Error(r.e);
  return r.r;
};
const until = async (f, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await f(); if (v) return v; } return null; };

const A = boot("a", 47811, 9341), B = boot("b", 47812, 9342);
try {
  const [a, b] = (await Promise.all([page(A, "index.html"), page(B, "index.html")])).map(caller);
  await a("pair.open");
  const sa = await a("state");
  check("stasiun mendengarkan", sa.self.port === 47811 && !sa.self.error, sa.self.error);
  await b("pair.with", "127.0.0.1", 47811, sa.pairing.code);
  const idA = sa.self.id;
  check("tersambung setelah pairing", await until(async () => (await b("state")).peers.find((p) => p.id === idA)?.online));

  let t = Date.now();
  const apps = await b("peer.request", idA, "apps.list", {});
  check("daftar aplikasi", apps.length > 20, `${apps.length} aplikasi, ${Date.now() - t} ms, AI: ${apps.filter((x) => x.ai).map((x) => x.name).join(", ")}`);
  const icon = await until(() => b("peer.request", idA, "apps.icon", { id: (apps.find((x) => x.ai) ?? apps[0]).id }), 20_000);
  check("ikon aplikasi", icon?.startsWith("iVBOR"), `${icon?.length ?? 0} byte`);
  check("daftar jendela", (await b("peer.request", idA, "windows.list", {})).length > 0);
  const st = await b("peer.request", idA, "stats.get", {});
  check("status perangkat", st.ram > 0, JSON.stringify(st));
  let denied = ""; await b("peer.request", idA, "apps.launch", { id: "C:\\Windows\\System32\\cmd.exe" }).catch((e) => (denied = e.message));
  check("program di luar daftar ditolak", denied === "Aplikasi tidak ditemukan", denied);

  // file 24 MB
  const src = join(dir, "uji.bin"), body = randomBytes(24 * 1024 * 1024);
  writeFileSync(src, body);
  await a("state");
  t = Date.now();
  await b("file.send", idA, [src]);
  const tr = await until(async () => (await a("state")).transfers.find((x) => x.state !== "active"));
  const down = (await a("state")).settings.downloadDir;
  const got = readdirSync(down).filter((f) => /^uji( \(\d+\))?\.bin$/.test(f)).at(-1);
  const same = got && createHash("sha256").update(readFileSync(join(down, got))).digest("hex") === createHash("sha256").update(body).digest("hex");
  check("file utuh", tr?.state === "done" && same, `24 MB dalam ${Date.now() - t} ms`);
  if (same) rmSync(join(down, got));

  // layar
  t = Date.now();
  await b("screen.open", idA, { quality: "seimbang", audio: true });
  const view = await page(B, "viewer.html");
  const ready = await until(() => view(`(()=>{const v=document.querySelector('video');return v&&v.videoWidth>0&&v.currentTime>0?v.videoWidth+'x'+v.videoHeight:''})()`), 20_000);
  check("video tampil", !!ready, `${ready}, ${Date.now() - t} ms sampai gambar pertama`);
  if (!ready) console.log("   status:", await view(`document.body.innerText`));

  const luma = `(()=>{const v=document.querySelector('video'),c=new OffscreenCanvas(64,36),x=c.getContext('2d');x.drawImage(v,0,0,64,36);const d=x.getImageData(0,0,64,36).data;let s=0;for(let i=0;i<d.length;i+=4)s+=d[i]+d[i+1]+d[i+2];return Math.round(s/d.length*4/3)})()`;
  const P = koffi.struct("PT", { x: "long", y: "long" });
  const u = koffi.load("user32.dll"), GetCursorPos = u.func("bool __stdcall GetCursorPos(_Out_ PT *p)"), pos = () => { const o = {}; GetCursorPos(o); return o; };
  const home = pos();
  const point = (x, y) => view(`(()=>{const v=document.querySelector('video'),r=v.getBoundingClientRect(),k=Math.min(r.width/v.videoWidth,r.height/v.videoHeight),w=v.videoWidth*k,h=v.videoHeight*k;v.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:r.left+(r.width-w)/2+w*${x},clientY:r.top+(r.height-h)/2+h*${y}}))})()`);
  await sleep(300); await point(0.25, 0.5); await sleep(150); const p1 = pos(); await point(0.75, 0.5); await sleep(150); const p2 = pos();
  check("mouse mengikuti perangkat lain", p2.x - p1.x > 400, `${JSON.stringify(home)} -> ${JSON.stringify(p1)} -> ${JSON.stringify(p2)}`);
  // Gerakan kecil terus-menerus memaksa layar berubah, sehingga fps terukur bermakna.
  for (let i = 0; i < 90; i++) { await point(0.4 + 0.2 * Math.sin(i / 6), 0.5); await sleep(30); }
  check("laju gambar", true, await view(`document.querySelector('.tool span')?.textContent`));

  const before = await view(luma);
  await b("peer.request", idA, "power", { a: "standby.on" });
  await sleep(3500);
  const during = await view(luma);
  check("Siaga aktif", (await a("state")).standby === true);
  check("desktop tetap terlihat dari jauh saat Siaga", during > 4 && Math.abs(during - before) < 40, `terang ${before} -> ${during}`);
  await point(0.3, 0.5); await sleep(200); const p3 = pos(); await point(0.6, 0.5); await sleep(200); const p4 = pos();
  check("kontrol tetap jalan saat Siaga", p4.x - p3.x > 200);
  await b("peer.request", idA, "power", { a: "standby.off" });
  await sleep(2500);
  check("Siaga berakhir", (await a("state")).standby === false);

  const idB = (await b("state")).self.id;
  await a("peer.perms", idB, { view: false });
  check("mencabut izin menghentikan tontonan", await until(async () => /dihentikan|terputus/i.test(await view(`document.body.innerText`)), 5000));
} catch (e) {
  check("tanpa kesalahan", false, e.stack);
} finally {
  A.p.kill(); B.p.kill();
  await sleep(1200);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(failed ? `${failed} gagal` : "Semua lolos");
  process.exit(failed ? 1 : 0);
}
