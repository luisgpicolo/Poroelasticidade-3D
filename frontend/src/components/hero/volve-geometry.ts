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
  /**
   * Divisões lineares de cada aresta de triângulo. `2` preserva a superfície
   * interpolada e troca cada triângulo por quatro; o padrão `1` mantém a API e
   * a contagem histórica da malha científica.
   */
  edgeSubdivisions?: number;
}

/** Maior dimensão horizontal do modelo depois de normalizado. */
export const NORMALIZED_SPAN = 2;

/**
 * Tratamento estritamente visual da abertura. A máscara, a pegada horizontal,
 * os valores de profundidade e as leituras científicas continuam intactos.
 */
export const HERO_VOLVE_MESH_OPTIONS = {
  zExaggeration: 1.8,
  edgeSubdivisions: 2,
} as const satisfies BuildVolveMeshOptions;

interface TessellatedAttributes {
  positions: Float32Array;
  depth: Float32Array;
  barycentric: Float32Array;
}

/**
 * Refina triângulos no próprio plano por interpolação baricêntrica. Como só
 * cria pontos sobre a superfície existente, não altera contorno, componentes
 * desconectados, volume aparente nem a escala de cores.
 */
function tessellateTriangles(
  positions: Float32Array,
  depth: Float32Array,
  edgeSubdivisions: number,
): TessellatedAttributes {
  if (edgeSubdivisions === 1 || positions.length === 0) {
    const barycentric = new Float32Array(positions.length);
    for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
      barycentric[vertex * 3 + (vertex % 3)] = 1;
    }
    return { positions, depth, barycentric };
  }

  const inputTriangles = positions.length / 9;
  const outputTriangles = inputTriangles * edgeSubdivisions * edgeSubdivisions;
  const refinedPositions = new Float32Array(outputTriangles * 9);
  const refinedDepth = new Float32Array(outputTriangles * 3);
  const barycentric = new Float32Array(outputTriangles * 9);
  let outputVertex = 0;

  for (let triangle = 0; triangle < inputTriangles; triangle += 1) {
    const positionBase = triangle * 9;
    const depthBase = triangle * 3;

    const sample = (i: number, j: number): [number, number, number, number] => {
      const wb = i / edgeSubdivisions;
      const wc = j / edgeSubdivisions;
      const wa = 1 - wb - wc;
      return [
        positions[positionBase] * wa + positions[positionBase + 3] * wb + positions[positionBase + 6] * wc,
        positions[positionBase + 1] * wa + positions[positionBase + 4] * wb + positions[positionBase + 7] * wc,
        positions[positionBase + 2] * wa + positions[positionBase + 5] * wb + positions[positionBase + 8] * wc,
        depth[depthBase] * wa + depth[depthBase + 1] * wb + depth[depthBase + 2] * wc,
      ];
    };

    const emit = (
      a: [number, number, number, number],
      b: [number, number, number, number],
      c: [number, number, number, number],
    ): void => {
      for (const point of [a, b, c]) {
        const positionOffset = outputVertex * 3;
        refinedPositions[positionOffset] = point[0];
        refinedPositions[positionOffset + 1] = point[1];
        refinedPositions[positionOffset + 2] = point[2];
        refinedDepth[outputVertex] = point[3];
        barycentric[positionOffset + (outputVertex % 3)] = 1;
        outputVertex += 1;
      }
    };

    for (let j = 0; j < edgeSubdivisions; j += 1) {
      for (let i = 0; i < edgeSubdivisions - j; i += 1) {
        const a = sample(i, j);
        const b = sample(i + 1, j);
        const c = sample(i, j + 1);
        emit(a, b, c);

        if (i + j < edgeSubdivisions - 1) {
          emit(b, sample(i + 1, j + 1), c);
        }
      }
    }
  }

  return { positions: refinedPositions, depth: refinedDepth, barycentric };
}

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
  const edgeSubdivisions = opts.edgeSubdivisions ?? 1;
  if (!Number.isInteger(edgeSubdivisions) || edgeSubdivisions < 1) {
    throw new Error("volve-geometry: 'edgeSubdivisions' must be a positive integer.");
  }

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
    // Baked maps store elevation (positive up), not positive-down depth.
    positions.push(c.i * dx, c.meters, c.j * dz);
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
    meters: grid.top[j][i] - grid.thickness[j][i],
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

  for (let v = 0; v < vertexCount; v += 1) {
    out[v * 3] = (positions[v * 3] - cx) * scale;
    out[v * 3 + 1] = (positions[v * 3 + 1] - cy) * yScale;
    out[v * 3 + 2] = (positions[v * 3 + 2] - cz) * scale;

    depth[v] = (depthMeters[v] - minDepth) * invDepthRange;

  }

  const tessellated = tessellateTriangles(out, depth, edgeSubdivisions);
  const triangleCount = tessellated.positions.length / 9;

  return {
    positions: tessellated.positions,
    barycentric: tessellated.barycentric,
    depth: tessellated.depth,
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
/**
 * Semente determinística por triângulo, derivada do centroide quantizado. Os
 * três vértices recebem o mesmo valor para que o fragment shader possa variar
 * facetas sem introduzir gradiente dentro delas.
 */
export function createFacetSeeds(positions: Float32Array): Float32Array {
  if (positions.length % 9 !== 0) {
    throw new Error("volve-geometry: facet seeds require non-indexed triangles.");
  }

  const seeds = new Float32Array(positions.length / 3);
  const quantize = (value: number): number => Math.round(value * 1_000_000);

  for (let triangle = 0; triangle < positions.length / 9; triangle += 1) {
    const base = triangle * 9;
    const cx = quantize((positions[base] + positions[base + 3] + positions[base + 6]) / 3);
    const cy = quantize((positions[base + 1] + positions[base + 4] + positions[base + 7]) / 3);
    const cz = quantize((positions[base + 2] + positions[base + 5] + positions[base + 8]) / 3);
    let hash = 0x811c9dc5;
    hash = Math.imul(hash ^ cx, 0x01000193);
    hash = Math.imul(hash ^ cy, 0x01000193);
    hash = Math.imul(hash ^ cz, 0x01000193);
    hash ^= hash >>> 16;
    const seed = (hash >>> 0) / 0xffffffff;
    const vertex = triangle * 3;
    seeds[vertex] = seed;
    seeds[vertex + 1] = seed;
    seeds[vertex + 2] = seed;
  }

  return seeds;
}

export function createVolveGeometry(data: VolveMeshData): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
  geometry.setAttribute("aBarycentric", new BufferAttribute(data.barycentric, 3));
  geometry.setAttribute("aDepth", new BufferAttribute(data.depth, 1));
  geometry.setAttribute("aFacetSeed", new BufferAttribute(createFacetSeeds(data.positions), 1));
  // Não indexada: cada triângulo tem os três vértices só dele, então as normais
  // saem planas por face — o visual discretizado depende disso.
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
