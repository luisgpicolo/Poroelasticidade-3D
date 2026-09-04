import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
const FORBIDDEN = /#(6366f1|5b5bd6|3e63dd|8b5cf6|8b8bf5|3b82f6)\b/gi;

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if ([".ts", ".tsx", ".css"].includes(extname(p))) acc.push(p);
  }
  return acc;
}

const count = (files, re) =>
  files.reduce((n, f) => n + (readFileSync(f, "utf8").match(re) ?? []).length, 0);

const files = walk(SRC);
const metrics = {
  inlineStyles: count(files, /style=\{\{/g),
  fixedGrids: count(files, /1fr 1fr/g),
  onMouseEnter: count(files, /onMouseEnter/g),
  hardcodedHex: count(files, /#[0-9a-f]{6}\b/gi),
  forbiddenHex: count(files, FORBIDDEN),
  canvasMounts: count(files, /<Canvas\b/g),
  moduleImports: count(files, /@\/modules\//g),
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(metrics, null, 2));
} else {
  for (const [k, v] of Object.entries(metrics)) console.log(`${k.padEnd(16)} ${v}`);
}
