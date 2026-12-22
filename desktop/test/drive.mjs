// Mengendalikan aplikasi yang berjalan dengan --remote-debugging-port. node test/drive.mjs <port> <halaman> <ekspresi|@shot berkas>
import { writeFileSync } from "node:fs";
import { WebSocket } from "ws";
const [port, file, expr, out] = process.argv.slice(2);
const t = (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json())).find((x) => x.url.endsWith(file));
if (!t) { console.log("halaman tidak ada"); process.exit(1); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((ok) => ws.on("open", ok));
const shot = expr === "@shot";
ws.send(JSON.stringify({ id: 1, method: shot ? "Page.captureScreenshot" : "Runtime.evaluate", params: shot ? {} : { expression: expr, awaitPromise: true, returnByValue: true } }));
const m = await new Promise((ok) => ws.on("message", (d) => ok(JSON.parse(d))));
if (shot) writeFileSync(out, Buffer.from(m.result.data, "base64"));
else console.log(typeof m.result?.result?.value === "string" ? m.result.result.value : JSON.stringify(m.result?.result?.value ?? m.result ?? m));
process.exit(0);
