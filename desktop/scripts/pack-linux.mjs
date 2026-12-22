// Memaketkan versi Linux dari sistem apa pun. Pustaka native Linux dipasang di folder terpisah,
// jadi node_modules untuk sistem ini tidak berubah.
import { execFileSync } from "node:child_process";
import { closeSync, cpSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { create } from "tar";

const root = resolve(import.meta.dirname, ".."), stage = join(root, "release", "tahap-linux");
execFileSync(process.execPath, [join(root, "scripts/build.mjs")], { cwd: root, stdio: "inherit" });
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const { build } = pkg;
for (const k of ["devDependencies", "scripts", "build"]) delete pkg[k];
writeFileSync(join(stage, "package.json"), JSON.stringify(pkg, null, 2));
for (const d of ["dist", "assets"]) cpSync(join(root, d), join(stage, d), { recursive: true });
execFileSync("npm", ["install", "--omit=dev", "--no-fund", "--no-audit", "--os=linux", "--cpu=x64", "--libc=glibc"], { cwd: stage, stdio: "inherit", shell: true });
const electronVersion = JSON.parse(readFileSync(join(root, "node_modules/electron/package.json"), "utf8")).version;
writeFileSync(join(stage, "builder.json"), JSON.stringify({ ...build, electronVersion, npmRebuild: false, directories: { output: join(root, "release"), buildResources: "assets" } }));
const args = process.argv.slice(2), wanted = args.length ? args : ["tar.gz"], tarball = wanted.includes("tar.gz");
const targets = wanted.filter((t) => t !== "tar.gz");
if (!targets.length) targets.push("dir");
execFileSync(process.execPath, [join(root, "node_modules/electron-builder/cli.js"), "--linux", ...targets, "--x64", "--publish", "never", "--projectDir", stage, "--config", join(stage, "builder.json")], { cwd: root, stdio: "inherit" });
rmSync(stage, { recursive: true, force: true });
if (tarball) await pack(pkg.version);

// Windows tidak menyimpan izin eksekusi, jadi izin ditulis langsung ke arsip berdasarkan isi berkas (ELF atau skrip).
async function pack(version) {
  const dir = join(root, "release/linux-unpacked"), prefix = `Penghubung-${version}-linux-x64`;
  const runnable = (file) => {
    const fd = openSync(file, "r"), b = Buffer.alloc(4);
    try { readSync(fd, b, 0, 4, 0); } finally { closeSync(fd); }
    return b.toString("latin1") === "\x7fELF" || b.toString("latin1", 0, 2) === "#!";
  };
  await create({
    cwd: dir, prefix, gzip: true, portable: true, file: join(root, "release", `${prefix}.tar.gz`),
    onWriteEntry: (e) => { e.stat.mode = e.stat.isDirectory() ? 0o40755 : runnable(e.absolute) ? 0o100755 : 0o100644; },
  }, ["."]);
}
