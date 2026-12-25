import { execFile } from "node:child_process";

const run = (cmd: string, args: string[]) =>
  new Promise<string>((ok, no) => execFile(cmd, args, { windowsHide: true }, (e, out) => (e ? no(e) : ok(out))));
const ps = (s: string) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", s]);

/** Nilai satu pengaturan daya: saat dicolok (ac) dan saat memakai baterai (dc). */
export interface PowerValue { ac: number; dc: number }

export function parsePower(out: string): PowerValue | null {
  // Dua angka heksadesimal terakhir selalu AC lalu DC, apa pun bahasa Windows-nya.
  const hex = [...out.matchAll(/0x([0-9a-f]{8})/gi)].map((m) => parseInt(m[1], 16));
  return hex.length >= 2 ? { ac: hex.at(-2)!, dc: hex.at(-1)! } : null;
}

export async function readPower(sub: string, key: string): Promise<PowerValue | null> {
  if (process.platform !== "win32") return null;
  return run("powercfg", ["/qh", "SCHEME_CURRENT", sub, key]).then(parsePower, () => null);
}

export async function writePower(sub: string, key: string, v: PowerValue) {
  await run("powercfg", ["/setacvalueindex", "SCHEME_CURRENT", sub, key, String(v.ac)]);
  await run("powercfg", ["/setdcvalueindex", "SCHEME_CURRENT", sub, key, String(v.dc)]);
  await run("powercfg", ["/setactive", "SCHEME_CURRENT"]);
}

// ---------- bangun dari Sleep sungguhan ----------

export interface WakeState {
  /** Ada kartu jaringan yang bisa membangunkan PC. */
  supported: boolean;
  /** Kartu jaringan yang sedang dipakai sudah diizinkan membangunkan PC. */
  network: boolean;
  /** Windows langsung ke desktop setelah bangun, tanpa layar kunci. */
  direct: boolean;
  armed: string[];
}
export const NO_WAKE: WakeState = { supported: false, network: false, direct: false, armed: [] };

export interface AdapterReport { net: { name: string; up: boolean }[]; can: string[]; armed: string[] }

export function judgeWake(r: AdapterReport, lock: PowerValue | null): WakeState {
  const has = (list: string[], name: string) => list.some((x) => x.trim() === name);
  const able = r.net.filter((n) => has(r.can, n.name) || has(r.armed, n.name));
  const used = r.net.some((n) => n.up) ? able.filter((n) => n.up) : able;
  return {
    supported: able.length > 0,
    network: used.length > 0 && used.every((n) => has(r.armed, n.name)),
    direct: !!lock && lock.ac === 0 && lock.dc === 0,
    armed: able.filter((n) => has(r.armed, n.name)).map((n) => n.name),
  };
}

export async function readWake(): Promise<WakeState> {
  if (process.platform !== "win32") return NO_WAKE;
  try {
    const [out, lock] = await Promise.all([
      ps(`ConvertTo-Json -Compress -Depth 4 @{
        net = @(Get-NetAdapter -Physical | ForEach-Object { @{ name = $_.InterfaceDescription; up = ($_.Status -eq 'Up') } })
        can = @(powercfg /devicequery wake_programmable)
        armed = @(powercfg /devicequery wake_armed)
      }`),
      readPower("SUB_NONE", "CONSOLELOCK"),
    ]);
    return judgeWake(JSON.parse(out), lock);
  } catch {
    return NO_WAKE;
  }
}

/** Menjalankan skrip tetap lewat permintaan izin administrator. Hasilnya diperiksa pemanggil dengan readWake. */
const elevated = (script: string) =>
  ps(`Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${Buffer.from(script, "utf16le").toString("base64")}'`)
    .catch(() => { throw new Error("Izin administrator tidak diberikan"); });

/**
 * "Hanya paket ajaib" wajib ikut menyala: tanpa itu Windows juga bangun oleh percobaan sambung biasa,
 * sehingga HP yang mencoba menyambung ulang akan membangunkan PC terus-menerus.
 */
export const networkScript = (on: boolean, keep: string[] = []) => `
$keep = @(${keep.map((k) => `'${k.replace(/'/g, "''")}'`).join(",")})
$power = @(Get-CimInstance -Namespace root/wmi -ClassName MSPower_DeviceWakeEnable -ErrorAction SilentlyContinue)
$magic = @(Get-CimInstance -Namespace root/wmi -ClassName MSNdis_DeviceWakeOnMagicPacketOnly -ErrorAction SilentlyContinue)
foreach ($a in Get-NetAdapter -Physical) {
  $id = $a.PnPDeviceID + '_'
  $magic | Where-Object { $_.InstanceName.StartsWith($id, 'OrdinalIgnoreCase') } | Set-CimInstance -Property @{ EnableWakeOnMagicPacketOnly = $${on} } -ErrorAction SilentlyContinue
  if ($keep -contains $a.InterfaceDescription) { continue }
  $power | Where-Object { $_.InstanceName.StartsWith($id, 'OrdinalIgnoreCase') } | Set-CimInstance -Property @{ Enable = $${on} } -ErrorAction SilentlyContinue
}`;

/** `keep`: kartu yang sudah diizinkan sebelum Penghubung mengubah apa pun, jadi tidak ikut dimatikan. */
export const allowNetworkWake = (on: boolean, keep: string[] = []) => elevated(networkScript(on, on ? [] : keep));

export const skipSignIn = (yes: boolean) => {
  const v = yes ? 0 : 1;
  return elevated(`powercfg /setacvalueindex SCHEME_CURRENT SUB_NONE CONSOLELOCK ${v}
powercfg /setdcvalueindex SCHEME_CURRENT SUB_NONE CONSOLELOCK ${v}
powercfg /setactive SCHEME_CURRENT`);
};
