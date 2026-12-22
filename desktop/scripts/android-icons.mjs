// Menyalin ikon Lucide (lisensi ISC) menjadi ImageVector Compose, supaya HP dan desktop memakai set yang sama.
import { writeFileSync } from "node:fs";
import * as L from "lucide-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const want = { Back: "ArrowLeft", Plus: "Plus", Close: "X", Keyboard: "Keyboard", Touch: "Pointer", Mouse: "MousePointer2", Apps: "LayoutGrid", Prompt: "MessageSquareText", Moon: "Moon", Sound: "Volume2", Mute: "VolumeX", Upload: "Upload", CopyOut: "ClipboardCopy", CopyIn: "ClipboardPaste", Monitor: "MonitorPlay", Send: "SendHorizontal", Lock: "Lock", Power: "Power", Scan: "ScanQrCode", Refresh: "RefreshCw", Windows: "AppWindow", More: "Ellipsis" };
const num = (s, k) => Number(new RegExp(`\\b${k}="([^"]+)"`).exec(s)?.[1] ?? 0);
const toPath = (tag, s) => {
  // "m" kecil di awal berarti absolut hanya bila berdiri sendiri; setelah digabung harus ditulis "M".
  if (tag === "path") return / d="([^"]+)"/.exec(s)[1].replace(/^m\s*(-?[\d.]+)[\s,]*(-?[\d.]+)\s*(?=[-\d.])/, "M$1 $2l").replace(/^m/, "M");
  if (tag === "line") return `M${num(s, "x1")},${num(s, "y1")}L${num(s, "x2")},${num(s, "y2")}`;
  if (tag === "circle") { const r = num(s, "r"); return `M${num(s, "cx") - r},${num(s, "cy")}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0z`; }
  if (tag === "rect") { const x = num(s, "x"), y = num(s, "y"), w = num(s, "width"), h = num(s, "height"), r = num(s, "rx"); return `M${x + r},${y}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${2 * r - w}a${r},${r} 0 0 1 ${-r},${-r}v${2 * r - h}a${r},${r} 0 0 1 ${r},${-r}z`; }
  throw new Error(tag);
};
const rows = Object.entries(want).map(([k, n]) => {
  const svg = renderToStaticMarkup(createElement(L[n]));
  const d = [...svg.matchAll(/<(path|line|circle|rect)\b([^>]*)>/g)].map((m) => toPath(m[1], m[2])).join(" ");
  return `    val ${k} = icon("${d}")`;
});
writeFileSync("../android/app/src/main/java/id/penghubung/app/Icons.kt", `package id.penghubung.app

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** Dihasilkan oleh desktop/scripts/android-icons.mjs dari Lucide (lisensi ISC). Jangan disunting manual. */
object Icons {
    private fun icon(d: String) = ImageVector.Builder(defaultWidth = 20.dp, defaultHeight = 20.dp, viewportWidth = 24f, viewportHeight = 24f)
        .addPath(addPathNodes(d), stroke = SolidColor(Color.Black), strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round).build()
${rows.join("\n")}
}
`);
console.log(rows.length, "ikon");
