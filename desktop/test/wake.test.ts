import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { judgeWake, networkScript, parsePower, readWake } from "../src/main/wake";

const wifi = "Intel(R) Wi-Fi 6 AX203", lan = "Realtek PCIe GbE Family Controller";
const net = [{ name: wifi, up: true }, { name: lan, up: false }];

test("kesiapan bangun mengikuti kartu jaringan yang sedang dipakai", () => {
  const keyboard = "HID Keyboard Device";
  assert.deepEqual(judgeWake({ net, can: [wifi, lan], armed: [keyboard] }, { ac: 1, dc: 1 }), { supported: true, network: false, direct: false, armed: [] });
  assert.equal(judgeWake({ net, can: [wifi, lan], armed: [lan] }, null).network, false, "kabel yang tidak dicolok tidak dihitung");
  assert.equal(judgeWake({ net, can: [wifi, lan], armed: [wifi] }, null).network, true);
  assert.equal(judgeWake({ net, can: [], armed: [] }, null).supported, false);
  assert.equal(judgeWake({ net, can: [wifi], armed: [] }, { ac: 0, dc: 0 }).direct, true);
  assert.equal(judgeWake({ net, can: [wifi], armed: [] }, { ac: 0, dc: 1 }).direct, false);
});

test("membaca angka powercfg dalam bahasa apa pun", () => {
  assert.deepEqual(parsePower("Kemungkinan: 0x00000000\n AC: 0x00002a30\n DC: 0x00000001"), { ac: 0x2a30, dc: 1 });
  assert.equal(parsePower("kosong"), null);
});

test("skrip izin bangun sah dan aman dari tanda kutip", { skip: process.platform !== "win32" }, () => {
  for (const s of [networkScript(true), networkScript(false, ["Kartu 'aneh'", wifi])]) {
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "$e=$null; [void][Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($env:PH_S)),[ref]$null,[ref]$e); $e.Count"],
      { env: { ...process.env, PH_S: Buffer.from(s, "utf16le").toString("base64") }, encoding: "utf8" });
    assert.equal(out.trim(), "0");
  }
});

test("status bangun terbaca di Windows tanpa administrator", { skip: process.platform !== "win32" }, async (t) => {
  const w = await readWake();
  t.diagnostic(JSON.stringify(w));
  assert.equal(typeof w.network, "boolean");
});
