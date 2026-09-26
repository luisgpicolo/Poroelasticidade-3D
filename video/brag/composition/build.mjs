// Generates the two Hyperframes projects (square 1080×1080 = principal, landscape 1920×1080)
// from ONE source: composition/src/index.html + composition/assets/.
// Data injected at build time (never fetched at render time):
//   - data/volve-points.json  real Volve top-surface nodes (frontend/src/lib/reservoir-grids/volve.json)
//   - data/audio-data.json    per-frame audio bands of the music window (extract-audio-data.py)
// Usage: node build.mjs
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "data");
const src = readFileSync(join(HERE, "src", "index.html"), "utf8");

const volve = JSON.parse(readFileSync(join(DATA, "volve-points.json"), "utf8"));
const audio = JSON.parse(readFileSync(join(DATA, "audio-data.json"), "utf8"));
// Energy per frame: 0.6·RMS + 0.4·bass (bands 0-1), each normalised to its max, lightly smoothed.
const rms = audio.frames.map((f) => f.rms);
const bass = audio.frames.map((f) => (f.bands[0] + f.bands[1]) / 2);
const mx = (a) => Math.max(...a) || 1;
const rN = mx(rms), bN = mx(bass);
const raw = rms.map((r, i) => 0.6 * (r / rN) + 0.4 * (bass[i] / bN));
const e = raw.map((_, i) => {
  const w = raw.slice(Math.max(0, i - 2), i + 3);
  return +(w.reduce((s, v) => s + v, 0) / w.length).toFixed(3);
});
const AUDIO = { fps: audio.fps, n: e.length, e };
const VOLVE = { n: volve.n, pts: volve.pts };

const FORMATS = {
  square: { W: 1080, H: 1080, FMT: "square", FMTCLASS: "fmt-sq", ISSQ: "true", VIEWER: "viewer-101-square.mp4" },
  landscape: { W: 1920, H: 1080, FMT: "landscape", FMTCLASS: "fmt-land", ISSQ: "false", VIEWER: "viewer-101.mp4" },
};
const SKIP_VIEWER = { square: "viewer-101.mp4", landscape: "viewer-101-square.mp4" };

for (const [name, v] of Object.entries(FORMATS)) {
  const out = join(HERE, name);
  if (existsSync(join(out, "assets"))) rmSync(join(out, "assets"), { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(HERE, "assets"), join(out, "assets"), {
    recursive: true,
    filter: (p) => !p.endsWith(SKIP_VIEWER[name]),
  });
  let html = src;
  for (const [k, val] of Object.entries(v)) html = html.split(`{{${k}}}`).join(String(val));
  html = html.replace("/*__VOLVE__*/null", JSON.stringify(VOLVE)).replace("/*__AUDIO__*/null", JSON.stringify(AUDIO));
  if (/\{\{[A-Z]+\}\}/.test(html)) throw new Error(`unfilled placeholder in ${name}`);
  writeFileSync(join(out, "index.html"), html);
  if (!existsSync(join(out, "hyperframes.json"))) {
    writeFileSync(join(out, "hyperframes.json"), JSON.stringify({ name: `poro3d-brag-${name}` }, null, 2) + "\n");
  }
  console.log(`built ${name}: ${v.W}x${v.H}`);
}
