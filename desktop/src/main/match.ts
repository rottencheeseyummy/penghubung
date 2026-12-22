import { basename } from "node:path/posix";

export interface AppInfo { id: string; name: string; ai?: boolean }

/** Apakah jendela ini milik aplikasi itu? Dipakai supaya prompt tidak salah tempel ke aplikasi lain. */
export function belongsTo(a: AppInfo, w: { title: string; exe: string }) {
  const exe = w.exe.toLowerCase(), id = a.id.toLowerCase(), name = a.name.toLowerCase();
  if (id.includes("!")) {
    // "Claude_pzs8…!Claude" berada di "…\WindowsApps\Claude_1.2_x64__pzs8…\"
    const [family, publisher] = id.split("!")[0].split("_");
    if (exe.includes(`\\${family}_`) && exe.includes(publisher)) return true;
  }
  if (exe && (exe === id || basename(exe.replace(/\\/g, "/"), ".exe") === name)) return true;
  return exe.endsWith("applicationframehost.exe") && w.title.toLowerCase().includes(name);
}
