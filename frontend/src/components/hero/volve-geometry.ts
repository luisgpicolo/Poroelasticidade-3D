/**
 * Geometria do reservatório de Volve a partir do dado real.
 *
 * `frontend/src/lib/reservoir-grids/volve.json` traz o topo, a espessura e a
 * máscara de células ativas do campo de Volve (Mar do Norte, Equinor Open Data
 * Licence, via Volve2OPM). Este módulo transforma essa grade em triângulos —
 * nada de geometria inventada: a silhueta lascada do objeto é exatamente o
 * contorno da máscara `active`.
 *
 * Núcleo puro e testável: `buildVolveMesh` não toca em React nem em WebGL.
 * `createVolveGeometry` é o único ponto que fala com o three, e só usa
 * `BufferGeometry`/`BufferAttribute`.
 */

import { BufferAttribute, BufferGeometry } from "three";

/* ═══════════════════════════════════════════════════════════════════════════
   Contratos
   ═══════════════════════════════════════════════════════════════════════════ */

export interface VolveGrid {
  /** Profundidade do topo, em metros. `[nv][nu]` — um valor por canto. */
  top: number[][];
  /** Espessura, em metros. Mesma forma de `top`. */
  thickness: number[][];
  /** Máscara de célula ativa. `[nv - 1][nu - 1]` — um valor por célula. */
  active: number[][];
  /** Extensão real ao longo das colunas (eixo x), em metros. */
  length_m: number;
  /** Extensão real ao longo das linhas (eixo z), em metros. */
  width_m: number;
  /** Relevo do topo, em metros. */
  relief_m: number;
}

export interface VolveMeshData {
  /** Posições não indexadas — 9 floats por triângulo (flat shading). */
  positions: Float32Array;
  /** Coordenadas baricêntricas — 3 floats por vértice, para o wireframe. */
  barycentric: Float32Array;
  /** Profundidade normalizada em `[0, 1]` — 1 float por vértice. */
  depth: Float32Array;
  triangleCount: number;
  /**
   * Células da máscara `active` efetivamente emitidas como sólido. É a
   * contagem da malha que vai para a tela — não o campo `active_fraction` do
   * JSON, que foi calculado sobre a grade 3D original e diverge desta.
   */
  activeCells: number;
  /** Total de células da máscara `active` (linhas × colunas). */
  totalCells: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
}

export interface BuildVolveMeshOptions {
  /** Exagero vertical aplicado depois da normalização. Padrão `1`. */
  zExaggeration?: number;
}

/** Maior dimensão horizontal do modelo depois de normalizado. */
export const NORMALIZED_SPAN = 2;

/* ═══════════════════════════════════════════════════════════════════════════
   Construção
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Conta as células da máscara `active`. É a mesma varredura que decide o que
 * vira geometria, então a fração mostrada na tela e o sólido desenhado não
 * podem divergir. Barato o bastante (2300 células em Volve) para o HUD chamar
 * sem construir a malha inteira.
 */
export function countActiveCells(grid: Pick<VolveGrid, "active">): {
  activeCells: number;
  totalCells: number;
} {
  let activeCells = 0;
  let totalCells = 0;
  for (const row of grid.active) {
    for (const cell of row) {
      totalCells += 1;
      if (cell !== 0) activeCells += 1;
    }
  }
  return { activeCells, totalCells };
}

function emptyMesh(activeCells = 0, totalCells = 0): VolveMeshData {
  return {
    positions: new Float32Array(0),
    barycentric: new Float32Array(0),
    depth: new Float32Array(0),
    triangleCount: 0,
    activeCells,
    totalCells,
    bounds: { min: [0, 0, 0], max: [0, 0, 0] },
  };
}

/**
 * Um canto de célula, já resolvido: índice na grade (`j`, `i`) e a
 * profundidade em metros nesse ponto (topo ou base).
 */
interface Corner {
  j: number;
  i: number;
  /** Profundidade em metros — `top` para o topo, `top + thickness` para a base. */
  meters: number;
}

export function buildVolveMesh(
  grid: VolveGrid,
  opts: BuildVolveMeshOptions = {},
): VolveMeshData {
  const zExaggeration = opts.zExaggeration ?? 1;

  const cellRows = grid.active.length;
  const cellCols = cellRows > 0 ? (grid.active[0]?.length ?? 0) : 0;
  const { activeCells, totalCells } = countActiveCells(grid);
  if (cellRows === 0 || cellCols === 0) return emptyMesh(activeCells, totalCells);

  // Um canto a mais que células em cada direção.
  if (grid.top.length < cellRows + 1 || (grid.top[0]?.length ?? 0) < cellCols + 1) {
    throw new Error(
      `volve-geometry: 'top' precisa de ${cellRows + 1}x${cellCols + 1} cantos ` +
        `para ${cellRows}x${cellCols} células.`,
    );
  }

  // Célula real em metros. `length_m` corre nas colunas (x), `width_m` nas
  // linhas (z) — em Volve isso dá 107,5 m × 108,2 m, células praticamente
  // quadradas, o que confirma o mapeamento.
  const dx = grid.length_m / cellCols;
  const dz = grid.width_m / cellRows;

  const isActive = (j: number, i: number): boolean =>
    j >= 0 && j < cellRows && i >= 0 && i < cellCols && grid.active[j][i] !== 0;

  const positions: number[] = [];
  /** Profundidade do TOPO no canto, em metros — a mesma para o vértice do topo
   *  e para o da base, para que a tinta Turbo leia como um mapa topográfico do
   *  topo do reservatório, e não como uma faixa vertical. */
  const depthMeters: number[] = [];

  const pushVertex = (c: Corner): void => {
    positions.push(c.i * dx, -c.meters, c.j * dz);
    depthMeters.push(grid.top[c.j][c.i]);
  };

  const pushTriangle = (a: Corner, b: Corner, c: Corner): void => {
    pushVertex(a);
    pushVertex(b);
    pushVertex(c);
  };

  const pushQuad = (a: Corner, b: Corner, c: Corner, d: Corner): void => {
    pushTriangle(a, b, c);
    pushTriangle(a, c, d);
  };

  const topCorner = (j: number, i: number): Corner => ({
    j,
    i,
    meters: grid.top[j][i],
  });

  const baseCorner = (j: number, i: number): Corner => ({
    j,
    i,
    meters: grid.top[j][i] + grid.thickness[j][i],
  });

  for (let j = 0; j < cellRows; j += 1) {
    for (let i = 0; i < cellCols; i += 1) {
      if (!isActive(j, i)) continue;

      // Cantos: A = (j, i), B = (j, i+1), C = (j+1, i), D = (j+1, i+1).
      const ta = topCorner(j, i);
      const tb = topCorner(j, i + 1);
      const tc = topCorner(j + 1, i);
      const td = topCorner(j + 1, i + 1);
      const ba = baseCorner(j, i);
      const bb = baseCorner(j, i + 1);
      const bc = baseCorner(j + 1, i);
      const bd = baseCorner(j + 1, i + 1);

      // Topo — normal para +y.
      pushTriangle(ta, td, tb);
      pushTriangle(ta, tc, td);

      // Base — mesma malha com a ordem invertida, normal para -y.
      pushTriangle(ba, bb, bd);
      pushTriangle(ba, bd, bc);

      // Paredes: só onde a célula ativa faz fronteira com inativa ou com a
      // borda da grade. É isso que fecha o sólido e cria as facetas laterais.
      if (!isActive(j, i - 1)) pushQuad(ta, ba, bc, tc); // oeste  (-x)
      if (!isActive(j, i + 1)) pushQuad(tb, td, bd, bb); // leste  (+x)
      if (!isActive(j - 1, i)) pushQuad(ta, tb, bb, ba); // norte  (-z)
      if (!isActive(j + 1, i)) pushQuad(tc, bc, bd, td); // sul    (+z)
    }
  }

  const vertexCount = depthMeters.length;
  if (vertexCount === 0) return emptyMesh(activeCells, totalCells);

  /* ── Centraliza na origem e normaliza a maior dimensão horizontal ── */

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let v = 0; v < vertexCount; v += 1) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const horizontalSpan = Math.max(maxX - minX, maxZ - minZ);
  const scale = horizontalSpan > 0 ? NORMALIZED_SPAN / horizontalSpan : 1;
  // O exagero vertical entra DEPOIS da normalização (spec §1).
  const yScale = scale * zExaggeration;

  /* ── Profundidade normalizada sobre o intervalo real do topo ──
     Usamos o intervalo dos cantos efetivamente emitidos: é o intervalo real do
     dado que está em cena, e garante que a rampa Turbo vá de ponta a ponta. */

  let minDepth = Infinity;
  let maxDepth = -Infinity;
  for (let v = 0; v < vertexCount; v += 1) {
    const d = depthMeters[v];
    if (d < minDepth) minDepth = d;
    if (d > maxDepth) maxDepth = d;
  }
  const depthRange = maxDepth - minDepth;
  const invDepthRange = depthRange > 0 ? 1 / depthRange : 0;

  const out = new Float32Array(vertexCount * 3);
  const depth = new Float32Array(vertexCount);
  const barycentric = new Float32Array(vertexCount * 3);

  for (let v = 0; v < vertexCount; v += 1) {
    out[v * 3] = (positions[v * 3] - cx) * scale;
    out[v * 3 + 1] = (positions[v * 3 + 1] - cy) * yScale;
    out[v * 3 + 2] = (positions[v * 3 + 2] - cz) * scale;

    depth[v] = (depthMeters[v] - minDepth) * invDepthRange;

    // Base canônica por triângulo: (1,0,0) · (0,1,0) · (0,0,1). É o que permite
    // desenhar as arestas no fragment shader, sem segunda passada de desenho.
    barycentric[v * 3 + (v % 3)] = 1;
  }

  const triangleCount = vertexCount / 3;

  return {
    positions: out,
    barycentric,
    depth,
    triangleCount,
    activeCells,
    totalCells,
    bounds: {
      min: [(minX - cx) * scale, (minY - cy) * yScale, (minZ - cz) * scale],
      max: [(maxX - cx) * scale, (maxY - cy) * yScale, (maxZ - cz) * scale],
    },
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   Ponte para o three
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Monta a `BufferGeometry` não indexada. Os nomes dos atributos customizados
 * (`aBarycentric`, `aDepth`) precisam bater exatamente com as declarações do
 * vertex shader em `ripple-material.ts` — divergência não quebra a compilação,
 * o atributo simplesmente chega zerado.
 */
export function createVolveGeometry(data: VolveMeshData): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
  geometry.setAttribute("aBarycentric", new BufferAttribute(data.barycentric, 3));
  geometry.setAttribute("aDepth", new BufferAttribute(data.depth, 1));
  // Não indexada: cada triângulo tem os três vértices só dele, então as normais
  // saem planas por face — o visual discretizado depende disso.
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
