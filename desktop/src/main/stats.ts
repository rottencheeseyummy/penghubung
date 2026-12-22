import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cpus, freemem, totalmem, uptime } from "node:os";
import { battery } from "./windows-native";

let last = sample();
let cpu = 0;
function sample() {
  let idle = 0, total = 0;
  for (const c of cpus()) { idle += c.times.idle; for (const t of Object.values(c.times)) total += t; }
  return { idle, total, at: Date.now() };
}

let macBattery: { percent: number; charging: boolean } | null = null;
function readBattery() {
  if (process.platform === "win32") return battery();
  if (process.platform === "darwin") {
    execFile("pmset", ["-g", "batt"], (_e, out) => {
      const m = /(\d+)%/.exec(out ?? "");
      macBattery = m ? { percent: Number(m[1]), charging: /AC Power/.test(out) } : null;
    });
    return macBattery;
  }
  const root = "/sys/class/power_supply";
  const b = existsSync(root) ? readdirSync(root).find((x) => x.startsWith("BAT")) : undefined;
  if (!b) return null;
  return {
    percent: Number(readFileSync(`${root}/${b}/capacity`, "utf8")),
    charging: readFileSync(`${root}/${b}/status`, "utf8").trim() !== "Discharging",
  };
}

export function stats() {
  const now = sample();
  if (now.at - last.at > 400 && now.total > last.total) {
    cpu = Math.round(100 * (1 - (now.idle - last.idle) / (now.total - last.total)));
    last = now;
  }
  return { cpu, ram: Math.round(100 * (1 - freemem() / totalmem())), ramTotal: totalmem(), battery: readBattery(), uptime: Math.round(uptime()) };
}
