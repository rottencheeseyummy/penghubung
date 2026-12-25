import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { connect, createServer as tcpServer } from "node:net";
import { after, test } from "node:test";
import { WebSocket } from "ws";
import { newStationData, Station } from "../src/main/station";
import { newCode, pairingKey, parsePairUri, proof } from "../src/shared/protocol";

const open: Station[] = [];
async function make(name: string, listen = true) {
  const s = new Station(await newStationData(name), "windows", () => {});
  if (listen) await s.listen(0, false);
  open.push(s);
  return s;
}
after(() => open.forEach((s) => s.stop()));
const once = (s: Station, ev: string) => new Promise<any>((ok) => s.once(ev, ok));

test("pairing lewat QR lalu perintah dua arah", async () => {
  const pc = await make("PC"), hp = await make("HP", false);
  pc.handle("tambah", "control", (_l, p) => p.a + p.b);
  hp.handle("nama", null, () => "hp");
  const q = parsePairUri(pc.openPairing().uri)!;
  const up = once(pc, "link");
  await hp.pairWith({ ...q, hosts: ["127.0.0.1"] });
  const fromPc = await up;
  assert.equal(await hp.links.get(pc.data.id)!.request("tambah", { a: 2, b: 3 }), 5);
  assert.equal(await fromPc.request("nama"), "hp");
  pc.setPerms(hp.data.id, { control: false });
  await assert.rejects(hp.links.get(pc.data.id)!.request("tambah", { a: 1, b: 1 }), /Izin/);
  assert.equal(pc.pairing(), null, "kode hanya sekali pakai");
});

test("tersambung ulang sendiri setelah putus", async () => {
  const pc = await make("PC"), hp = await make("HP", false);
  await hp.pairWith({ hosts: ["127.0.0.1"], port: pc.port, code: pc.openPairing().code });
  const again = once(pc, "link");
  pc.links.get(hp.data.id)?.ws.terminate();
  await again;
  assert.ok(pc.links.has(hp.data.id));
});

test("kode salah ditolak dan hangus setelah lima kali, juga saat paralel", async () => {
  const pc = await make("PC");
  const real = pc.openPairing().code;
  const bad = await Promise.allSettled(Array.from({ length: 8 }, async () => {
    const x = new Station(await newStationData("X"), "linux", () => {});
    return x.pairWith({ hosts: ["127.0.0.1"], port: pc.port, code: newCode() });
  }));
  assert.ok(bad.every((r) => r.status === "rejected"));
  const late = await make("Telat", false);
  await assert.rejects(late.pairWith({ hosts: ["127.0.0.1"], port: pc.port, code: real }), /Kode salah/);
});

test("perangkat asing tidak bisa masuk tanpa rahasia", async () => {
  const pc = await make("PC"), hp = await make("HP", false);
  await hp.pairWith({ hosts: ["127.0.0.1"], port: pc.port, code: pc.openPairing().code });
  const reply = await new Promise<any>((ok) => {
    const ws = new WebSocket(`wss://127.0.0.1:${pc.port}`, { rejectUnauthorized: false });
    ws.on("message", (d) => {
      const m = JSON.parse(d.toString());
      if (m.t !== "hello") return ok(m);
      const nonce = randomBytes(24).toString("hex");
      const t = { fp: pc.fp, serverNonce: m.nonce, clientNonce: nonce, serverId: m.id, clientId: hp.data.id };
      ws.send(JSON.stringify({ t: "auth", id: hp.data.id, name: "palsu", os: "android", nonce, proof: proof(randomBytes(32), "client", t) }));
    });
  });
  assert.deepEqual(reply, { t: "err", code: "auth" });
});

test("perintah sebelum jabat tangan tidak pernah dijalankan", async () => {
  const pc = await make("PC");
  let ran = false;
  pc.handle("bahaya", null, () => (ran = true));
  await new Promise<void>((ok) => {
    const ws = new WebSocket(`wss://127.0.0.1:${pc.port}`, { rejectUnauthorized: false });
    ws.on("open", () => ws.send(JSON.stringify({ t: "req", i: 1, m: "bahaya", p: {} })));
    ws.on("close", () => ok());
    ws.on("error", () => {});
  });
  assert.equal(ran, false);
});

test("perantara dengan sertifikat lain terdeteksi, walau kodenya benar", async () => {
  const pc = await make("PC"), mitm = await make("MITM"), hp = await make("HP", false);
  const code = pc.openPairing().code;
  // Perantara meneruskan nonce asli, tetapi korban melihat sertifikat perantara.
  const upstream = new WebSocket(`wss://127.0.0.1:${pc.port}`, { rejectUnauthorized: false });
  const hello = await new Promise<any>((ok) => upstream.once("message", (d) => ok(JSON.parse(d.toString()))));
  const nonce = randomBytes(24).toString("hex");
  const seenByVictim = { fp: mitm.fp, serverNonce: hello.nonce, clientNonce: nonce, serverId: hello.id, clientId: hp.data.id };
  const victimProof = proof(await pairingKey(code, hello.nonce), "client", seenByVictim);
  const r = new Promise<any>((ok) => upstream.once("message", (d) => ok(JSON.parse(d.toString()))));
  upstream.send(JSON.stringify({ t: "pair", id: hp.data.id, name: "HP", os: "android", nonce, proof: victimProof }));
  assert.equal((await r).code, "code");
});

test("sidik jari yang dikunci menolak stasiun palsu di alamat yang sama", async () => {
  const pc = await make("PC"), fake = await make("Palsu"), hp = await make("HP", false);
  // Alamat yang dituju dibelokkan ke stasiun palsu.
  const proxy = tcpServer((s) => { const d = connect(fake.port, "127.0.0.1"); s.pipe(d).pipe(s); s.on("error", () => {}); d.on("error", () => {}); });
  await new Promise<void>((ok) => proxy.listen(0, "127.0.0.1", ok));
  const port = (proxy.address() as any).port;
  await assert.rejects(hp.pairWith({ hosts: ["127.0.0.1"], port, code: pc.openPairing().code, fp: pc.fp }), /Sertifikat/);
  proxy.close();
});

test("pamit tidur, menolak sambungan selama tidur, lalu tersambung lagi setelah bangun", async () => {
  const pc = await make("PC"), hp = await make("HP", false);
  await hp.pairWith({ hosts: ["127.0.0.1"], port: pc.port, code: pc.openPairing().code });
  const told = new Promise<string>((ok) => hp.links.get(pc.data.id)!.on("event", ok));
  const down = once(hp, "unlink");
  pc.suspend();
  assert.equal(await told, "asleep");
  await down;
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(hp.links.size, 0, "tidak tersambung selama tidur");
  hp.data.peers[pc.data.id].macs = ["02:00:00:00:00:01"];
  const woke = hp.wake(pc.data.id, 15_000);
  pc.resume();
  await woke;
  assert.ok(hp.links.has(pc.data.id));
});

test("membangunkan perangkat yang tidak menjawab berakhir dengan pesan jelas", async () => {
  const pc = await make("PC"), hp = await make("HP", false);
  await hp.pairWith({ hosts: ["127.0.0.1"], port: pc.port, code: pc.openPairing().code });
  const down = once(hp, "unlink");
  pc.suspend();
  await down;
  hp.data.peers[pc.data.id].macs = [];
  await assert.rejects(hp.wake(pc.data.id, 100), /belum dikenal/);
  hp.data.peers[pc.data.id].macs = ["02:00:00:00:00:01"];
  await assert.rejects(hp.wake(pc.data.id, 100), /Tidak ada jawaban/);
});
