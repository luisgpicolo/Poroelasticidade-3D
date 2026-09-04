import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
// As mesmas cores em hex E em rgb()/rgba(). A forma rgba escapou desta rede
// uma vez: `rgba(59,130,246,0.15)` é o #3b82f6 proibido escrito por extenso,
// e passou despercebido porque o detector só olhava hex.
const FORBIDDEN =
  /#(6366f1|5b5bd6|3e63dd|8b5cf6|8b8bf5|3b82f6)\b|rgba?\(\s*(?:99\s*,\s*102\s*,\s*241|91\s*,\s*91\s*,\s*214|62\s*,\s*99\s*,\s*221|139\s*,\s*92\s*,\s*246|139\s*,\s*139\s*,\s*245|59\s*,\s*130\s*,\s*246)\s*[,)]/gi;

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    /* `.svg` entra por causa do favicon: o cromo do navegador nao resolve
       `var()`, entao `app/icon.svg` carrega cor LITERAL — e ficava fora da rede
       de cores proibidas. Apontado pela tarefa da marca. */
    else if ([".ts", ".tsx", ".css", ".svg"].includes(extname(p))) acc.push(p);
  }
  return acc;
}

/* Comentario NAO e divida. `canvasMounts` chegou a marcar 18 quando havia 2
   montagens reais: as outras 16 eram a string "<Canvas" dentro de comentarios
   que EXPLICAM a arquitetura do palco unico. Um medidor que pune a prosa
   empurra quem o le a apagar explicacao para baixar numero — o oposto do que
   ele existe para fazer. Tira a linha de comentario antes de contar. */
/* Remove o bloco inteiro, nao a linha "que parece comentario": as linhas de
   CONTINUACAO dentro de `/* ... *\/` costumam nao ter asterisco na margem, e
   um filtro por linha deixa passar justamente as que explicam arquitetura —
   foi o que sobrou de 18 para 5 na primeira tentativa. */
/* Comentario de linha so quando o `//` nao vem colado a `:` — senao
   `"http://…"` vira "comentario" e apaga o resto da linha, escondendo divida.
   Pego pelo caso de controle da extensao a `.svg` (xmlns="http://…"). */
const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const count = (files, re) =>
  files.reduce(
    (n, f) => n + (stripComments(readFileSync(f, "utf8")).match(re) ?? []).length,
    0,
  );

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
