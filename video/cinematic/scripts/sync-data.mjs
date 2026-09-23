#!/usr/bin/env node
/**
 * sync-data.mjs — copia para src/data/ os JSONs de resultados/** e data/** usados pelas cenas.
 *
 * Idempotente: rodar de novo sobrescreve com o mesmo conteúdo. Cada agente de cena adiciona
 * as suas entradas em ENTRIES (cópia verbatim) ou em DERIVED (conversão de binário para JSON).
 *
 * Uso:  node scripts/sync-data.mjs        (a partir de video/cinematic)
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CINEMATIC = resolve(HERE, "..");
const REPO = resolve(CINEMATIC, "../.."); // D:/Desktop/Poro3D
const OUT = resolve(CINEMATIC, "src/data");

/** [origem relativa ao repo, destino em src/data] — cópia verbatim (JSON reformatado, mesmo conteúdo). */
const ENTRIES = [
  // S1 — gancho (curva de consolidação que se desenha)
  ["resultados/terzaghi/curves_settlement.json", "terzaghi_settlement.json"],
  // S4 — física validada
  ["resultados/terzaghi/summary.json", "terzaghi_summary.json"],
  ["resultados/terzaghi/curves_profiles.json", "terzaghi_profiles.json"],
  ["resultados/terzaghi/curves_convergence.json", "terzaghi_convergence.json"],
  ["resultados/mandel/summary.json", "mandel_summary.json"],
  ["resultados/mandel/curvas_perfis.json", "mandel_profiles.json"],
  ["resultados/cryer/summary.json", "cryer_summary.json"],
  ["resultados/cryer/curva_pressao_central.json", "cryer_center_pressure.json"],
  // S5 — dados
  ["data/training/fem/metadata.json", "fem_metadata.json"],
  // S6 — modelos
  ["resultados/ml/comparacao/comparacao_modelos.json", "comparacao_modelos.json"],
  ["resultados/ml/sobol/sobol_indices.json", "sobol_indices.json"],
];

/** Lê um .npy 2-D de float64 (little endian, C-order) — sem dependências. */
function readNpyF64(buf) {
  if (buf.slice(0, 6).toString("latin1") !== "\x93NUMPY") throw new Error("não é um .npy");
  const major = buf[6];
  const headerLen = major === 1 ? buf.readUInt16LE(8) : buf.readUInt32LE(8);
  const headerStart = major === 1 ? 10 : 12;
  const header = buf.slice(headerStart, headerStart + headerLen).toString("latin1");
  const shape = /'shape':\s*\((\d+),\s*(\d+)\)/.exec(header);
  const descr = /'descr':\s*'([^']+)'/.exec(header);
  const fortran = /'fortran_order':\s*(True|False)/.exec(header);
  if (!shape || !descr) throw new Error("cabeçalho .npy inesperado: " + header);
  if (descr[1] !== "<f8") throw new Error("esperado float64 little-endian, veio " + descr[1]);
  if (fortran && fortran[1] === "True") throw new Error("fortran_order não suportado");
  const [, sr, sc] = shape;
  const n = Number(sr);
  const m = Number(sc);
  const data = [];
  let off = headerStart + headerLen;
  for (let i = 0; i < n; i++) {
    const row = [];
    for (let j = 0; j < m; j++) {
      row.push(buf.readDoubleLE(off));
      off += 8;
    }
    data.push(row);
  }
  return { n, m, data };
}

/** Derivados: binários do dataset convertidos para JSON (mesmos valores, arredondados). */
const DERIVED = [
  {
    // S7 — a suíte de testes vive num .txt; extrai-se a linha de resumo do pytest
    out: "cobertura_testes.json",
    src: "resultados/arquitetura/cobertura-testes.txt",
    build: (abs) => {
      const txt = readFileSync(abs, "utf8").replace(/^﻿/, "");
      const m = /(\d+) passed, (\d+) skipped, (\d+) xfailed, (\d+) xpassed/.exec(txt);
      if (!m) throw new Error("linha de resumo do pytest não encontrada em cobertura-testes.txt");
      const coletados = /suíte completa\s*\.+\s*(\d+) testes coletados/.exec(txt);
      return {
        _fonte: "resultados/arquitetura/cobertura-testes.txt",
        linha: m[0],
        passed: Number(m[1]),
        skipped: Number(m[2]),
        xfailed: Number(m[3]),
        xpassed: Number(m[4]),
        coletados: coletados ? Number(coletados[1]) : null,
      };
    },
  },
  {
    out: "lhs_features.json",
    src: "data/training/fem/features.npy",
    build: (abs) => {
      const { n, m, data } = readNpyF64(readFileSync(abs));
      const meta = JSON.parse(readFileSync(resolve(REPO, "data/training/fem/metadata.json"), "utf8"));
      if (m !== meta.param_names.length) throw new Error("features.npy com número de colunas inesperado");
      // 7 dígitos significativos: o gráfico usa escala log; nenhum ponto muda de pixel.
      const sig = (v) => Number(v.toPrecision(7));
      return {
        _fonte: "data/training/fem/features.npy (+ metadata.json)",
        _nota:
          "hipercubo latino de " +
          n +
          " amostras em 5 parâmetros, seed " +
          meta.seed +
          " — backend/solver/generate_lhs_dataset.py",
        param_names: meta.param_names,
        param_bounds: meta.param_bounds,
        log_scale_params: meta.log_scale_params,
        n_samples: n,
        samples: data.map((row) => row.map(sig)),
      };
    },
  },
  {
    // ui/MeshBackdrop — malha 3D de pontos/arestas usada como fundo das cartelas (S2, S8…).
    out: "reservoir_mesh.json",
    src: "frontend/src/lib/reservoir-grids/volve.json",
    build: (abs) => {
      const g = JSON.parse(readFileSync(abs, "utf8"));
      const STEP = 2; // subamostragem: 51x47 nós -> 26x24
      // Exagero vertical: o relevo real (631,6 m em 5 375 m) somiria na malha normalizada, mas
      // acima de ~2x os saltos entre nós vizinhos passam do passo horizontal (0,04) e a malha
      // deixa de ler como superfície — vira emaranhado. 1,6 mantém a dobra visível e a leitura.
      const VEX = 1.6;
      const nu = g.nu;
      const nv = g.nv;
      const maxDim = Math.max(g.length_m, g.width_m);

      /** Nó é mantido se alguma célula vizinha estiver ativa — a silhueta é a do campo real. */
      const nodeActive = (u, v) => {
        for (let dv = -1; dv <= 0; dv++)
          for (let du = -1; du <= 0; du++) {
            const row = g.active[v + dv];
            if (row && row[u + du]) return true;
          }
        return false;
      };

      const us = [];
      for (let u = 0; u < nu; u += STEP) us.push(u);
      const vs = [];
      for (let v = 0; v < nv; v += STEP) vs.push(v);

      // Profundidade média do topo, só sobre os nós mantidos: centra o relevo em z = 0.
      let sum = 0;
      let cnt = 0;
      for (const v of vs) for (const u of us) if (nodeActive(u, v)) (sum += g.top[v][u]), cnt++;
      const topMean = sum / cnt;

      const index = new Map(); // "u,v" -> índice no array points
      const points = [];
      const r4 = (x) => Number(x.toFixed(4));
      for (const v of vs)
        for (const u of us) {
          if (!nodeActive(u, v)) continue;
          index.set(`${u},${v}`, points.length);
          points.push([
            r4((u / (nu - 1) - 0.5) * (g.length_m / maxDim)),
            r4((v / (nv - 1) - 0.5) * (g.width_m / maxDim)),
            r4((-(g.top[v][u] - topMean) / maxDim) * VEX),
          ]);
        }

      const edges = [];
      for (const v of vs)
        for (const u of us) {
          const a = index.get(`${u},${v}`);
          if (a === undefined) continue;
          const right = index.get(`${u + STEP},${v}`);
          if (right !== undefined) edges.push([a, right]);
          const down = index.get(`${u},${v + STEP}`);
          if (down !== undefined) edges.push([a, down]);
        }

      return {
        _fonte: "frontend/src/lib/reservoir-grids/volve.json",
        _nota:
          `topo do campo de ${g.name} (${g.grid_dims}), subamostrado ${STEP}x e restrito às células ativas: ` +
          `${points.length} nós, ${edges.length} arestas. x/y normalizados por ${maxDim} m; z = relevo do topo com exagero ${VEX}x.`,
        name: g.name,
        credit: g.credit,
        grid_dims: g.grid_dims,
        step: STEP,
        vertical_exaggeration: VEX,
        points,
        edges,
      };
    },
  },
];

mkdirSync(OUT, { recursive: true });
let ok = 0;
let skip = 0;

for (const [src, out] of ENTRIES) {
  const abs = resolve(REPO, src);
  if (!existsSync(abs)) {
    console.warn(`· ausente, mantido como está: ${src}`);
    skip++;
    continue;
  }
  const json = JSON.parse(readFileSync(abs, "utf8"));
  writeFileSync(resolve(OUT, out), JSON.stringify(json) + "\n", "utf8");
  console.log(`✓ ${out}  ←  ${src}`);
  ok++;
}

for (const d of DERIVED) {
  const abs = resolve(REPO, d.src);
  if (!existsSync(abs)) {
    console.warn(`· ausente, mantido como está: ${d.src} (src/data/${d.out} preservado)`);
    skip++;
    continue;
  }
  writeFileSync(resolve(OUT, d.out), JSON.stringify(d.build(abs)) + "\n", "utf8");
  console.log(`✓ ${d.out}  ←  ${d.src}`);
  ok++;
}

console.log(`\n${ok} arquivo(s) sincronizado(s)${skip ? `, ${skip} pulado(s)` : ""}.`);
