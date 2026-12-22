import { build } from "esbuild";
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";

const test = process.argv.includes("--test");
const node = { bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron", "koffi"], logLevel: "warning" };

if (test) {
  rmSync("dist-test", { recursive: true, force: true });
  await build({ ...node, entryPoints: readdirSync("test").filter((f) => f.endsWith(".test.ts")).map((f) => `test/${f}`), outdir: "dist-test" });
} else {
  rmSync("dist", { recursive: true, force: true });
  mkdirSync("dist", { recursive: true });
  await Promise.all([
    build({ ...node, entryPoints: { main: "src/main/main.ts" }, outdir: "dist" }),
    build({ ...node, entryPoints: { preload: "src/preload/preload.ts" }, outdir: "dist" }),
    build({
      bundle: true, platform: "browser", format: "iife", target: "chrome140", outdir: "dist", logLevel: "warning",
      entryPoints: { app: "src/renderer/app.tsx", viewer: "src/renderer/viewer.tsx", engine: "src/renderer/engine.ts" },
      jsx: "automatic", minify: true, define: { "process.env.NODE_ENV": '"production"' },
      loader: { ".woff2": "file" }, assetNames: "[name]",
    }),
  ]);
  for (const f of ["index.html", "viewer.html", "engine.html", "curtain.html"]) cpSync(`src/renderer/${f}`, `dist/${f}`);
  cpSync("assets", "dist/assets", { recursive: true });
}
