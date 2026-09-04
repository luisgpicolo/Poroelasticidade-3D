#!/usr/bin/env node
/**
 * Gerador da marca do Poro3D — a silhueta REAL do campo de Volve.
 *
 * A marca não é ilustração: é a máscara de células ativas que já está em
 * `src/lib/reservoir-grids/volve.json` (`active`, 46×50, 931 células = 40,5%),
 * o mesmo dado que o herói coloca em cena. Este script extrai o contorno dessa
 * máscara e emite o `path` SVG que os componentes consomem.
 *
 * Pipeline (todo ele determinístico — inteiro, sem `Math.random`, sem ordem de
 * iteração dependente de hash):
 *
 *   1. `active` → matriz binária 46×50.
 *   2. **Abertura morfológica** (erosão 3×3 seguida de dilatação 3×3). É o
 *      passo que resolve a única decisão de desenho deste arquivo: a máscara
 *      tem apêndices de 1 a 2 células de largura — a cauda diagonal que desce
 *      para a direita (linhas 34–45) e a franja da borda esquerda. A cauda é
 *      4-conexa ao lobo principal, então "pegar o maior componente" NÃO a
 *      remove. E ela é ruim em ícone por dois motivos medidos, não por gosto:
 *      · a 18 px, 1 célula vale 18/50 = 0,36 px — some, e o que sobra é ruído
 *        de antialiasing;
 *      · ela estica a caixa de 26×42 células para 38×50, o que encolhe o lobo
 *        em 32% dentro do mesmo viewBox. O ícone perde o que se reconhece
 *        para desenhar o que não se vê.
 *      A abertura mata tudo que é mais estreito que 3 células e devolve o lobo
 *      praticamente intacto — é a operação que descreve "tire os fiapos" sem
 *      precisar de uma lista de células escritas à mão.
 *   3. Maior componente 4-conexo do resultado.
 *   4. Contorno externo por encadeamento de arestas de célula.
 *   5. Simplificação Ramer–Douglas–Peucker até poucas dezenas de pontos.
 *   6. Normalização para o viewBox e emissão.
 *
 * Saídas:
 *   · `src/lib/mark-silhouette.ts`  — módulo gerado, consumido pelo `<Mark>`.
 *   · `src/app/icon.svg`            — favicon servido pelo Next (mesma silhueta).
 *
 * Uso:
 *   node scripts/gerar-marca.mjs                 escreve as duas saídas
 *   node scripts/gerar-marca.mjs --check         não escreve; sai 1 se divergir
 *   node scripts/gerar-marca.mjs --ascii         imprime as máscaras (depuração)
 *   node scripts/gerar-marca.mjs --json          imprime o resultado em JSON
 *   node scripts/gerar-marca.mjs --preview <p>   escreve um HTML de conferência
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { interpolateTurbo } from "d3-scale-chromatic";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GRID_PATH = resolve(ROOT, "src/lib/reservoir-grids/volve.json");
const CSS_PATH = resolve(ROOT, "src/app/globals.css");
const TS_OUT = resolve(ROOT, "src/lib/mark-silhouette.ts");
const ICON_OUT = resolve(ROOT, "src/app/icon.svg");

/* ── Parâmetros do desenho ───────────────────────────────────────────────
   Estão aqui, nomeados, porque cada um deles muda o ícone. Mexer em qualquer
   um quebra o teste que fixa a contagem de pontos e os vértices — de
   propósito: a marca não pode mudar sozinha porque alguém achou um número
   bonito. Quem mudar, atualiza o teste no mesmo commit e olha o preview. */

/** Raio da abertura morfológica, em células. 1 → elemento estruturante 3×3. */
const OPEN_RADIUS = 1;

/** Tolerância do RDP, em células. Escolhida rasterizando o polígono de volta
 *  sobre a grade e comparando com o lobo, não no olhômetro:
 *    ε=0,5 → 48 pontos, ainda com degraus de célula inteiros no ombro;
 *    ε=0,7 → 38 pontos, degraus quase todos absorvidos;
 *    ε=0,9 → 21 pontos, mantém os três traços que fazem a silhueta ser ESTE
 *            campo — o ombro escalonado que sobe para a direita, a barriga
 *            larga e o bico afilado embaixo à direita;
 *    ε=1,2 → 12 pontos, o bico embaixo à direita achata e o ombro vira reta.
 *  A 18 px, menos vértices lêem melhor: cada degrau extra vira serrilha. */
const RDP_EPSILON = 0.9;

/** Lado do viewBox do ícone. */
const VIEW = 24;

/** Margem lateral dentro do viewBox, em unidades de viewBox. */
const PAD_X = 1.5;

/** Deslocamento vertical entre camadas da extrusão, em unidades de viewBox.
 *  A 18 px, 2,4 unidades valem 1,8 px — o mínimo que ainda lê como degrau em
 *  vez de borrão. As duas camadas de baixo consomem 2×DEPTH da altura útil. */
const DEPTH = 2.4;

/** Opacidade da camada de sombra (a mais profunda). A lateral vai opaca; a
 *  sombra a 45% para que as três camadas leiam como uma queda de luz e não
 *  como três chapas empilhadas. Mesmo valor no componente e no favicon. */
const SHADOW_OPACITY = 0.45;

/** Casas decimais das coordenadas do `path`. Duas bastam: a 200 px, 0,01
 *  unidade de viewBox vale 0,08 px. Mais casas só engordam o arquivo. */
const PRECISION = 2;

/** Faixa do Turbo usada no degradê do topo — do mais raso (t baixo) ao mais
 *  profundo (t alto), a mesma direção que `volve-geometry.ts` dá ao herói.
 *  Não é o Turbo inteiro: abaixo de ~0,30 ele é quase preto (rgb(48,18,59) em
 *  t=0) e desapareceria no fundo AMOLED; acima de ~0,88 ele fecha em vermelho
 *  escuro, que confunde com estado de erro. O recorte mantém a leitura de
 *  mapa de profundidade sem virar arco-íris nem sumir. */
const TURBO_FROM = 0.32;
const TURBO_TO = 0.86;

/** Paradas do degradê. Nove é o mesmo número que `hud-layer.tsx` usa na
 *  legenda; abaixo de seis o Turbo se banda visivelmente. */
const GRADIENT_STOPS = 9;

/* ── 1. Máscara ──────────────────────────────────────────────────────────── */

/** @returns {{ mask: number[][], rows: number, cols: number, activeCells: number }} */
function lerMascara() {
  const grid = JSON.parse(readFileSync(GRID_PATH, "utf8"));
  const active = grid.active;
  const rows = active.length;
  const cols = active[0].length;
  let activeCells = 0;
  const mask = [];
  for (let r = 0; r < rows; r += 1) {
    const row = new Array(cols);
    for (let c = 0; c < cols; c += 1) {
      const v = active[r][c] ? 1 : 0;
      row[c] = v;
      activeCells += v;
    }
    mask.push(row);
  }
  return { mask, rows, cols, activeCells, name: grid.name, credit: grid.credit };
}

/** Lê um token do `:root` de `globals.css`. O favicon vai para o cromo do
 *  navegador, que NÃO resolve `var(--...)`: ali a cor precisa ser literal. Ler
 *  o literal daqui, em vez de digitá-lo, mantém `globals.css` como fonte única
 *  — se o teal do produto mudar, `--check` acusa o favicon fora de dia. */
function token(nome) {
  const css = readFileSync(CSS_PATH, "utf8");
  const m = new RegExp(`--${nome}\\s*:\\s*([^;]+);`).exec(css);
  if (!m) throw new Error(`token --${nome} não encontrado em globals.css`);
  return m[1].trim();
}

/* ── 2. Abertura morfológica ─────────────────────────────────────────────── */

/** Erosão/dilatação com elemento estruturante quadrado (2r+1)². Fora da grade
 *  conta como vazio, que é o correto: a borda da grade não é rocha. */
function morfologia(mask, rows, cols, radius, modo) {
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    const row = new Array(cols).fill(0);
    for (let c = 0; c < cols; c += 1) {
      let todos = 1;
      let algum = 0;
      for (let dr = -radius; dr <= radius; dr += 1) {
        for (let dc = -radius; dc <= radius; dc += 1) {
          const rr = r + dr;
          const cc = c + dc;
          const v = rr >= 0 && rr < rows && cc >= 0 && cc < cols ? mask[rr][cc] : 0;
          if (v) algum = 1;
          else todos = 0;
        }
      }
      row[c] = modo === "erode" ? todos : algum;
    }
    out.push(row);
  }
  return out;
}

const abrir = (mask, rows, cols, radius) =>
  morfologia(morfologia(mask, rows, cols, radius, "erode"), rows, cols, radius, "dilate");

/* ── 3. Maior componente 4-conexo ────────────────────────────────────────── */

function maiorComponente(mask, rows, cols) {
  const label = Array.from({ length: rows }, () => new Array(cols).fill(-1));
  let melhor = { id: -1, tamanho: 0 };
  let id = 0;
  for (let r0 = 0; r0 < rows; r0 += 1) {
    for (let c0 = 0; c0 < cols; c0 += 1) {
      if (!mask[r0][c0] || label[r0][c0] !== -1) continue;
      /* Fila explícita, não recursão: 931 células cabem na pilha, mas uma
         máscara maior não caberia, e o script não deveria depender disso. */
      const fila = [[r0, c0]];
      label[r0][c0] = id;
      let tamanho = 0;
      for (let i = 0; i < fila.length; i += 1) {
        const [r, c] = fila[i];
        tamanho += 1;
        const viz = [
          [r - 1, c],
          [r + 1, c],
          [r, c - 1],
          [r, c + 1],
        ];
        for (const [rr, cc] of viz) {
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
          if (!mask[rr][cc] || label[rr][cc] !== -1) continue;
          label[rr][cc] = id;
          fila.push([rr, cc]);
        }
      }
      if (tamanho > melhor.tamanho) melhor = { id, tamanho };
      id += 1;
    }
  }
  const out = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let r = 0; r < rows; r += 1)
    for (let c = 0; c < cols; c += 1) if (label[r][c] === melhor.id) out[r][c] = 1;
  return { mask: out, tamanho: melhor.tamanho };
}

/* ── 4. Contorno ─────────────────────────────────────────────────────────── */

/**
 * Contorno por encadeamento das arestas de célula que separam cheio de vazio.
 *
 * Orientação: cada célula cheia contribui topo (→), direita (↓), base (←) e
 * esquerda (↑). Nessa convenção, com y para baixo, o interior fica sempre à
 * DIREITA do sentido de caminhada.
 *
 * Num vértice de "beliscão" diagonal (duas células que se tocam só pela quina)
 * chegam duas arestas e saem duas. Escolher a curva à ESQUERDA continua por
 * fora das duas células e devolve UM contorno; escolher à direita fecharia o
 * contorno de cada célula em separado — que é tratar como desconexo o que a
 * conectividade-4 já disse que é conexo. Daí a ordem de preferência.
 */
function contornar(mask, rows, cols) {
  /** @type {Map<string, Array<[number, number]>>} */
  const saidas = new Map();
  const chave = (x, y) => `${x},${y}`;
  const addAresta = (x0, y0, x1, y1) => {
    const k = chave(x0, y0);
    const lista = saidas.get(k);
    if (lista) lista.push([x1, y1]);
    else saidas.set(k, [[x1, y1]]);
  };

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (!mask[r][c]) continue;
      const cheio = (rr, cc) =>
        rr >= 0 && rr < rows && cc >= 0 && cc < cols ? mask[rr][cc] : 0;
      if (!cheio(r - 1, c)) addAresta(c, r, c + 1, r); // topo  →
      if (!cheio(r, c + 1)) addAresta(c + 1, r, c + 1, r + 1); // direita ↓
      if (!cheio(r + 1, c)) addAresta(c + 1, r + 1, c, r + 1); // base  ←
      if (!cheio(r, c - 1)) addAresta(c, r + 1, c, r); // esquerda ↑
    }
  }

  const usadas = new Set();
  const arestaKey = (x0, y0, x1, y1) => `${x0},${y0}>${x1},${y1}`;
  const loops = [];

  /* Percorre as origens em ordem determinística: a de menor y, depois menor x.
     Ordenar aqui é o que impede a saída de depender da ordem de inserção do
     `Map` quando a máscara mudar. */
  const origens = [...saidas.keys()]
    .map((k) => k.split(",").map(Number))
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);

  for (const [sx, sy] of origens) {
    for (const destino of saidas.get(chave(sx, sy)) ?? []) {
      if (usadas.has(arestaKey(sx, sy, destino[0], destino[1]))) continue;
      const loop = [[sx, sy]];
      let x = sx;
      let y = sy;
      let prox = destino;
      while (true) {
        usadas.add(arestaKey(x, y, prox[0], prox[1]));
        const dx = prox[0] - x;
        const dy = prox[1] - y;
        x = prox[0];
        y = prox[1];
        if (x === sx && y === sy) break;
        loop.push([x, y]);
        const candidatas = (saidas.get(chave(x, y)) ?? []).filter(
          (d) => !usadas.has(arestaKey(x, y, d[0], d[1])),
        );
        if (candidatas.length === 0) break;
        /* Esquerda, reto, direita, ré — com y para baixo, a curva à esquerda
           de (dx,dy) é (dy,-dx). */
        const ordem = [
          [dy, -dx],
          [dx, dy],
          [-dy, dx],
          [-dx, -dy],
        ];
        let escolhida = candidatas[0];
        for (const [px, py] of ordem) {
          const achada = candidatas.find(
            (d) => d[0] - x === px && d[1] - y === py,
          );
          if (achada) {
            escolhida = achada;
            break;
          }
        }
        prox = escolhida;
      }
      if (loop.length >= 4) loops.push(loop);
    }
  }

  /* O contorno externo é o de maior área absoluta; os demais são vazios
     internos, que o ícone não desenha. */
  let melhor = null;
  let melhorArea = -1;
  for (const loop of loops) {
    const a = Math.abs(areaAssinada(loop));
    if (a > melhorArea) {
      melhorArea = a;
      melhor = loop;
    }
  }
  return { loop: melhor ?? [], loops: loops.length, area: melhorArea };
}

function areaAssinada(pontos) {
  let s = 0;
  for (let i = 0; i < pontos.length; i += 1) {
    const [x0, y0] = pontos[i];
    const [x1, y1] = pontos[(i + 1) % pontos.length];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

/** Colapsa os vértices colineares que o encadeamento produz em cada degrau. */
function limparColineares(pontos) {
  const out = [];
  const n = pontos.length;
  for (let i = 0; i < n; i += 1) {
    const a = pontos[(i - 1 + n) % n];
    const b = pontos[i];
    const c = pontos[(i + 1) % n];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (cross !== 0) out.push(b);
  }
  return out;
}

/* ── 5. Ramer–Douglas–Peucker ────────────────────────────────────────────── */

function distanciaPerpendicular(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const num = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]);
  return num / Math.sqrt(len2);
}

function rdp(pontos, eps) {
  if (pontos.length < 3) return pontos.slice();
  let pior = 0;
  let idx = 0;
  for (let i = 1; i < pontos.length - 1; i += 1) {
    const d = distanciaPerpendicular(pontos[i], pontos[0], pontos[pontos.length - 1]);
    if (d > pior) {
      pior = d;
      idx = i;
    }
  }
  if (pior <= eps) return [pontos[0], pontos[pontos.length - 1]];
  const esq = rdp(pontos.slice(0, idx + 1), eps);
  const dir = rdp(pontos.slice(idx), eps);
  return esq.slice(0, -1).concat(dir);
}

/** RDP num polígono FECHADO. Um RDP direto sobre a lista aberta ancoraria os
 *  dois extremos no mesmo ponto arbitrário onde o encadeamento começou, e o
 *  resultado dependeria de onde a varredura entrou no contorno. Ancorar nos
 *  dois pontos mais distantes entre si torna a saída independente disso. */
function rdpFechado(pontos, eps) {
  const n = pontos.length;
  if (n < 4) return pontos.slice();
  let a = 0;
  let b = 0;
  let maior = -1;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const d = (pontos[i][0] - pontos[j][0]) ** 2 + (pontos[i][1] - pontos[j][1]) ** 2;
      if (d > maior) {
        maior = d;
        a = i;
        b = j;
      }
    }
  }
  const cadeia1 = [];
  for (let i = a; i !== b; i = (i + 1) % n) cadeia1.push(pontos[i]);
  cadeia1.push(pontos[b]);
  const cadeia2 = [];
  for (let i = b; i !== a; i = (i + 1) % n) cadeia2.push(pontos[i]);
  cadeia2.push(pontos[a]);
  return rdp(cadeia1, eps).slice(0, -1).concat(rdp(cadeia2, eps).slice(0, -1));
}

/* ── 6. Normalização e emissão ───────────────────────────────────────────── */

function normalizar(pontos) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pontos) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const larguraCelulas = maxX - minX;
  const alturaCelulas = maxY - minY;

  /* Altura útil = viewBox menos as duas camadas da extrusão. A escala é a
     mesma nos dois eixos: uma silhueta de dado esticada deixa de ser o dado. */
  const utilX = VIEW - 2 * PAD_X;
  const utilY = VIEW - 2 * DEPTH - 2 * PAD_X;
  const escala = Math.min(utilX / larguraCelulas, utilY / alturaCelulas);
  const larguraFinal = larguraCelulas * escala;
  const alturaFinal = alturaCelulas * escala;
  const offX = (VIEW - larguraFinal) / 2;
  /* Centra o BLOCO inteiro (topo + 2 camadas), não só a face de cima. */
  const offY = (VIEW - (alturaFinal + 2 * DEPTH)) / 2;

  return {
    pontos: pontos.map(([x, y]) => [
      Number(((x - minX) * escala + offX).toFixed(PRECISION)),
      Number(((y - minY) * escala + offY).toFixed(PRECISION)),
    ]),
    caixa: {
      celulas: { x: minX, y: minY, largura: larguraCelulas, altura: alturaCelulas },
      viewBox: { x: offX, y: offY, largura: larguraFinal, altura: alturaFinal },
    },
  };
}

const paraPath = (pontos) =>
  `M${pontos.map(([x, y]) => `${x} ${y}`).join("L")}Z`;

/** Paradas do degradê, geradas do MESMO `interpolateTurbo` que pinta o campo.
 *  Nunca um gradiente escrito à mão: um gradiente inventado mentiria sobre o
 *  mapeamento (DESIGN.md §4). */
function paradasTurbo() {
  return Array.from({ length: GRADIENT_STOPS }, (_, i) => {
    const u = i / (GRADIENT_STOPS - 1);
    const t = TURBO_FROM + u * (TURBO_TO - TURBO_FROM);
    return { offset: Number(u.toFixed(4)), color: interpolateTurbo(t), t };
  });
}

/* ── Execução ────────────────────────────────────────────────────────────── */

function gerar() {
  const { mask, rows, cols, activeCells, name, credit } = lerMascara();
  const aberta = abrir(mask, rows, cols, OPEN_RADIUS);
  const { mask: lobo, tamanho } = maiorComponente(aberta, rows, cols);
  const { loop } = contornar(lobo, rows, cols);
  const limpo = limparColineares(loop);
  const simplificado = rdpFechado(limpo, RDP_EPSILON);
  const { pontos, caixa } = normalizar(simplificado);
  return {
    grade: { name, credit, rows, cols, activeCells, activeFraction: activeCells / (rows * cols) },
    mascaras: { original: mask, aberta, lobo },
    loboCelulas: tamanho,
    contornoBruto: limpo.length,
    pontos,
    caixa,
    d: paraPath(pontos),
    paradas: paradasTurbo(),
    cores: { base: token("bg-base"), lateral: token("accent-pressed") },
  };
}

/** Percentual em PT-BR: vírgula decimal. */
const pct = (x) => `${(x * 100).toFixed(1).replace(".", ",")}%`;

function moduloTs(r) {
  const pts = r.pontos.map(([x, y]) => `  [${x}, ${y}],`).join("\n");
  return `/* GERADO por scripts/gerar-marca.mjs — não editar à mão.
 *
 * A marca do Poro3D é a silhueta real do campo de ${r.grade.name}: o contorno do
 * lobo principal da máscara de células ativas de
 * \`src/lib/reservoir-grids/volve.json\` (${r.grade.rows}×${r.grade.cols}, ${r.grade.activeCells} células ativas =
 * ${pct(r.grade.activeFraction)} — os mesmos ${pct(r.grade.activeFraction)} que o herói mostra em tela).
 *
 * Crédito do dado: ${r.grade.credit}
 *
 * O gerador aplica abertura morfológica de raio ${OPEN_RADIUS} (mata apêndices de até
 * ${OPEN_RADIUS * 2} células, que a 18 px não existem), pega o maior componente 4-conexo
 * (${r.loboCelulas} células), traça o contorno externo (${r.contornoBruto} vértices) e simplifica por
 * Ramer–Douglas–Peucker com ε = ${String(RDP_EPSILON).replace(".", ",")} célula.
 *
 * Regerar: \`node scripts/gerar-marca.mjs\`. Conferir: \`--check\`.
 */

/** Lado do viewBox quadrado em que a silhueta foi normalizada. */
export const MARK_VIEW = ${VIEW};

/** Deslocamento vertical entre as camadas da extrusão, em unidades de viewBox. */
export const MARK_DEPTH = ${DEPTH};

/** Vértices da silhueta, já em coordenadas de viewBox. */
export const MARK_POINTS: ReadonlyArray<readonly [number, number]> = [
${pts}
];

/** \`d\` do \`<path>\` da face de topo. As outras camadas são este mesmo \`d\`
 *  transladado — uma extrusão, não três desenhos diferentes. */
export const MARK_PATH = ${JSON.stringify(r.d)};

/** Caixa ocupada pela face de topo dentro do viewBox. As camadas de baixo
 *  descem \`MARK_DEPTH\` e \`2 × MARK_DEPTH\`, então o bloco inteiro vai de
 *  \`y\` a \`y + height + 2 × MARK_DEPTH\`. */
export const MARK_BOUNDS = {
  x: ${Number(r.caixa.viewBox.x.toFixed(PRECISION))},
  y: ${Number(r.caixa.viewBox.y.toFixed(PRECISION))},
  width: ${Number(r.caixa.viewBox.largura.toFixed(PRECISION))},
  height: ${Number(r.caixa.viewBox.altura.toFixed(PRECISION))},
} as const;

/** Opacidade da camada de sombra (a mais profunda). A lateral vai opaca. */
export const MARK_SHADOW_OPACITY = ${SHADOW_OPACITY};

/** Faixa do Turbo do degradê do topo: raso → profundo, a mesma direção que
 *  \`components/hero/volve-geometry.ts\` dá à profundidade do herói. O
 *  componente gera as paradas com \`interpolateTurbo\` sobre esta faixa —
 *  nenhuma cor de dado é escrita à mão. */
export const MARK_TURBO_RANGE = { from: ${TURBO_FROM}, to: ${TURBO_TO} } as const;

/** Número de paradas do degradê (mesmo valor da legenda do HUD). */
export const MARK_GRADIENT_STOPS = ${GRADIENT_STOPS};

/** Procedência, para quem for auditar o desenho. */
export const MARK_SOURCE = {
  field: ${JSON.stringify(r.grade.name)},
  credit: ${JSON.stringify(r.grade.credit)},
  rows: ${r.grade.rows},
  cols: ${r.grade.cols},
  activeCells: ${r.grade.activeCells},
  activeFraction: ${r.grade.activeFraction.toFixed(4)},
  lobeCells: ${r.loboCelulas},
} as const;
`;
}

/** Favicon: mesma silhueta, mesmas camadas, mesmos deslocamentos.
 *
 *  Duas diferenças em relação ao `<Mark>` do app, as duas por causa do destino:
 *  · as cores são literais, porque o cromo do navegador não resolve
 *    `var(--...)` — mas saem de `globals.css` e de `interpolateTurbo`, não da
 *    cabeça de ninguém;
 *  · há uma placa preta arredondada por baixo. No app o fundo já é AMOLED; na
 *    aba do navegador o ícone cai sobre cinza claro ou escuro conforme o tema
 *    do sistema, e sem a placa o teal escuro da lateral some no claro. */
function iconSvg(r) {
  const stops = r.paradas
    .map((s) => `      <stop offset="${s.offset}" stop-color="${s.color}" />`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- GERADO por scripts/gerar-marca.mjs — não editar à mão.
     Silhueta real do campo de ${r.grade.name} (${r.grade.credit}).
     Cores de cromo lidas de src/app/globals.css; cores de dado, de interpolateTurbo. -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}" width="${VIEW}" height="${VIEW}">
  <defs>
    <linearGradient id="poro3d-topo" x1="0" y1="0" x2="0" y2="1">
${stops}
    </linearGradient>
  </defs>
  <rect width="${VIEW}" height="${VIEW}" rx="5" fill="${r.cores.base}" />
  <g>
    <path d="${r.d}" transform="translate(0 ${(DEPTH * 2).toFixed(2)})" fill="${r.cores.lateral}" opacity="${SHADOW_OPACITY}" />
    <path d="${r.d}" transform="translate(0 ${DEPTH.toFixed(2)})" fill="${r.cores.lateral}" />
    <path d="${r.d}" fill="url(#poro3d-topo)" />
  </g>
</svg>
`;
}

function previewHtml(r) {
  const stops = r.paradas
    .map((s) => `<stop offset="${s.offset}" stop-color="${s.color}" />`)
    .join("");
  const camadas = (px) => `
    <svg width="${px}" height="${px}" viewBox="0 0 ${VIEW} ${VIEW}" aria-hidden="true">
      <defs><linearGradient id="g${px}" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient></defs>
      <path d="${r.d}" transform="translate(0 ${(DEPTH * 2).toFixed(2)})" fill="${r.cores.lateral}" opacity="${SHADOW_OPACITY}" />
      <path d="${r.d}" transform="translate(0 ${DEPTH.toFixed(2)})" fill="${r.cores.lateral}" />
      <path d="${r.d}" fill="url(#g${px})" />
    </svg>`;
  const ascii = (m) => m.map((row) => row.map((c) => (c ? "#" : ".")).join("")).join("\n");
  return `<!doctype html><meta charset="utf-8"><title>Marca Poro3D — conferência</title>
<style>
 body{background:#000;color:#b0b0c0;font:13px/1.5 ui-monospace,monospace;margin:0;padding:32px}
 h2{color:#f0f0f2;font-size:14px;letter-spacing:.08em;text-transform:uppercase;margin:32px 0 12px}
 .fila{display:flex;align-items:flex-end;gap:28px;flex-wrap:wrap}
 .item{display:flex;flex-direction:column;align-items:center;gap:8px}
 .cap{color:#8a8aa3;font-size:11px}
 pre{color:#2dd4bf;font-size:9px;line-height:1.05;letter-spacing:.5px}
 .lado{display:flex;gap:40px;flex-wrap:wrap}
</style>
<h2>Tamanhos reais</h2>
<div class="fila">
  ${[18, 24, 32, 48, 120, 200]
    .map((px) => `<div class="item">${camadas(px)}<span class="cap">${px}px</span></div>`)
    .join("")}
</div>
<h2>Máscara: original · aberta · lobo escolhido</h2>
<div class="lado">
  <div><div class="cap">original (${r.grade.activeCells} células)</div><pre>${ascii(r.mascaras.original)}</pre></div>
  <div><div class="cap">após abertura r=${OPEN_RADIUS}</div><pre>${ascii(r.mascaras.aberta)}</pre></div>
  <div><div class="cap">maior componente (${r.loboCelulas} células)</div><pre>${ascii(r.mascaras.lobo)}</pre></div>
</div>
<h2>Números</h2>
<pre style="color:#b0b0c0;font-size:12px">contorno bruto: ${r.contornoBruto} vértices
após RDP (ε=${RDP_EPSILON}): ${r.pontos.length} vértices
caixa da face de topo: x=${r.caixa.viewBox.x.toFixed(2)} y=${r.caixa.viewBox.y.toFixed(2)} l=${r.caixa.viewBox.largura.toFixed(2)} a=${r.caixa.viewBox.altura.toFixed(2)}
d = ${r.d}</pre>
`;
}

const args = process.argv.slice(2);
const resultado = gerar();

if (args.includes("--ascii")) {
  const ascii = (m) => m.map((row) => row.map((c) => (c ? "#" : ".")).join("")).join("\n");
  console.log("── original ──\n" + ascii(resultado.mascaras.original));
  console.log("\n── aberta ──\n" + ascii(resultado.mascaras.aberta));
  console.log("\n── lobo ──\n" + ascii(resultado.mascaras.lobo));
  console.log(
    `\ncontorno bruto ${resultado.contornoBruto} → RDP ${resultado.pontos.length} pontos`,
  );
}

if (args.includes("--json")) {
  console.log(
    JSON.stringify(
      {
        pontos: resultado.pontos,
        d: resultado.d,
        caixa: resultado.caixa,
        loboCelulas: resultado.loboCelulas,
        contornoBruto: resultado.contornoBruto,
        grade: resultado.grade,
      },
      null,
      2,
    ),
  );
}

const iPreview = args.indexOf("--preview");
if (iPreview !== -1 && args[iPreview + 1]) {
  writeFileSync(args[iPreview + 1], previewHtml(resultado), "utf8");
  console.log(`preview → ${args[iPreview + 1]}`);
}

const ts = moduloTs(resultado);
const svg = iconSvg(resultado);

if (args.includes("--check")) {
  /* Normaliza a quebra de linha antes de comparar. Com `core.autocrlf=true`
     (o padrão no Windows) o checkout entrega CRLF e o gerador escreve LF: sem
     esta normalização o `--check` acusaria divergência em toda máquina
     Windows recém-clonada, o que treinaria todo mundo a ignorá-lo. */
  const norm = (s) => s.replace(/\r\n/g, "\n");
  const iguais =
    norm(readFileSync(TS_OUT, "utf8")) === norm(ts) &&
    norm(readFileSync(ICON_OUT, "utf8")) === norm(svg);
  if (!iguais) {
    console.error("divergência: as saídas no disco não batem com o gerador");
    process.exit(1);
  }
  console.log("ok: saídas em dia");
} else if (!args.includes("--ascii") && !args.includes("--json")) {
  writeFileSync(TS_OUT, ts, "utf8");
  writeFileSync(ICON_OUT, svg, "utf8");
  console.log(`${TS_OUT}\n${ICON_OUT}\n${resultado.pontos.length} pontos`);
}
