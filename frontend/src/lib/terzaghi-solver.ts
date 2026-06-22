/**
 * Terzaghi 1-D consolidation — analytical solver (TypeScript).
 *
 * Pure, framework-agnostic port of the Python `run_analytical_fallback`
 * (backend/solver/run_standalone.py). Has NO I/O, NO store and NO Node APIs,
 * so it runs anywhere — in the browser or in a serverless function. It returns
 * a fully-populated `SolverResults` object identical in shape to the FastAPI
 * solver response, so a caller can treat an analytical run exactly like a real
 * FEniCSx FEM run (same mesh/fields/probes contract).
 *
 * Consumers:
 *   - `app/solver/page.tsx` — runs this client-side when the Docker/FEniCSx
 *     API is offline, so the user still gets a result instead of a fetch error.
 *   - `app/api/v1/solver/_solver-store.ts` — the Next.js serverless fallback.
 *
 * Keep this the single source of truth for the analytical physics.
 */
import type { SolverResults } from "@/types/solver";

export const ANALYTICAL_SOLVER_TYPE = "analytical_terzaghi" as const;

/**
 * Real structural geometry sampled ("baked") from a published reservoir grid
 * (Eclipse corner-point COORD/ZCORN → per-column maps). Gives the mesh the
 * field's MEASURED top-surface relief, thickness and irregular outline.
 * Node-based grids are row-major: grid[j][i] with i→x (length), j→y (width).
 */
export interface ReservoirHeightmap {
  /** Top-surface structural elevation (m, higher = structurally shallower). */
  top: number[][];
  /** Local gross thickness (m), same node grid as `top`. */
  thickness: number[][];
  /** Cell-based active mask (1 = reservoir present) — the real field outline.
   *  Dimensions are (rows-1)×(cols-1) of `top`. Omit → fully active. */
  active?: number[][];
  /** Dataset attribution shown in the UI (name + license). */
  credit?: string;
}

/**
 * Structural-geometry parameters for real-reservoir presets. Instead of a flat
 * box, the mesh gets a geologically-shaped top surface and laterally-varying
 * thickness, like a Petrel/Eclipse structural grid. Two modes:
 *  - `heightmap`: REAL geometry baked from a published grid (preferred);
 *  - otherwise: deterministic procedural anticline (relief/undulation/thinning)
 *    used as a representative shape when no public grid exists for the field.
 */
export interface ReservoirStructure {
  /** Real baked geometry — when present, overrides the procedural shape. */
  heightmap?: ReservoirHeightmap;
  /** Structural relief of the top surface: crest height above the flanks (m). */
  relief_m?: number;
  /** Amplitude of secondary geological undulations on the surfaces (m). */
  undulation_m?: number;
  /** 0..1 — how much the reservoir thins towards the flanks (0 = uniform). */
  flank_thinning?: number;
  /** Seed for the deterministic undulation phases. */
  seed?: number;
}

export interface TerzaghiConfig {
  geometry?: {
    length?: number;
    width?: number;
    height?: number;
  };
  /** Optional structural geometry (real-reservoir presets). Omit → flat box. */
  structure?: ReservoirStructure;
  material?: {
    young_modulus?: number;
    poisson_ratio?: number;
    permeability?: number;
    biot_coefficient?: number;
    porosity?: number;
    fluid_viscosity?: number;
  };
  solver?: {
    total_time?: number;
    time_steps?: number;
  };
  load_magnitude?: number;
  element_type?: string;
}

export interface TerzaghiProgress {
  status: "running";
  step: number;
  total_steps: number;
  time: number;
  progress: number;
  elapsed: number;
  solver_type: typeof ANALYTICAL_SOLVER_TYPE;
  element_type: string;
}

export interface TerzaghiRunOptions {
  /** Stable id for the produced simulation. Auto-generated when omitted. */
  simId?: string;
  /** Invoked once per time step so callers can render live progress. */
  onProgress?: (progress: TerzaghiProgress) => void;
  /** Polled each step; return `true` to stop early (truncates the run). */
  shouldStop?: () => boolean;
  /** Number of steps between event-loop yields. Keeps the UI responsive. */
  yieldEvery?: number;
}

/**
 * Runs the Terzaghi analytical consolidation solver and returns the full
 * result object. Yields to the event loop periodically so a UI driving this
 * directly stays responsive and `shouldStop` can take effect.
 */
export async function computeTerzaghiAnalytical(
  config: TerzaghiConfig,
  options: TerzaghiRunOptions = {},
): Promise<SolverResults> {
  const { onProgress, shouldStop, yieldEvery = 5 } = options;
  const simId = options.simId ?? `fem-${Date.now()}`;
  const tStart = Date.now();

  // ── Extract parameters ────────────────────────────────────────────────
  const geo = config.geometry ?? {};
  const Lx = geo.length ?? 1.0;
  const Ly = geo.width ?? 1.0;
  const Lz = geo.height ?? 1.0;

  const mat = config.material ?? {};
  const E = mat.young_modulus ?? 14.4e9;
  const nu = mat.poisson_ratio ?? 0.2;
  const k = mat.permeability ?? 190e-15;
  const alpha = mat.biot_coefficient ?? 0.79;
  const phi = mat.porosity ?? 0.21;
  const mu_f = mat.fluid_viscosity ?? 1e-3;

  const solverCfg = config.solver ?? {};
  const totalTime = solverCfg.total_time ?? 10.0;
  const numSteps = solverCfg.time_steps ?? 100;
  const P0 = config.load_magnitude ?? 1e6;
  const elementType = config.element_type ?? "tet4";

  // ── Derived poroelastic parameters — confined (uniaxial-strain) Biot ──
  // The FEM solves laterally-confined consolidation (roller + sealed sides),
  // so the response is EXACTLY 1-D in z. These are the exact constants for
  // that problem (cf. Cheng, "Poroelasticity"; Verruijt).
  const G = E / (2.0 * (1.0 + nu)); // shear modulus
  const lambda = (E * nu) / ((1.0 + nu) * (1.0 - 2.0 * nu)); // Lamé lambda
  const K_v = lambda + 2.0 * G; // constrained (oedometric) modulus = K_dr + 4G/3
  const K_f = 2.2e9; // fluid bulk modulus (water)
  const K_s = 36.0e9; // solid grain bulk modulus (quartz)
  const M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s); // Biot modulus
  // Uniaxial-strain storage + consolidation coefficient.
  const storage = (alpha * alpha) / K_v + 1.0 / M_biot;
  const cv = k / (mu_f * storage);
  // Loading efficiency: instantaneous (undrained) excess pore pressure = gamma*P0.
  const gamma = (alpha * M_biot) / (K_v + alpha * alpha * M_biot);
  const p0 = gamma * P0;
  const H = Lz;

  // ── Structural geometry (real-reservoir presets) ──────────────────────
  const structure = config.structure;
  const heightmap =
    structure?.heightmap &&
    Array.isArray(structure.heightmap.top) &&
    structure.heightmap.top.length >= 2 &&
    Array.isArray(structure.heightmap.thickness)
      ? structure.heightmap
      : undefined;
  const hasStructure =
    !!heightmap ||
    (!!structure &&
      ((structure.relief_m ?? 0) > 0 ||
        (structure.undulation_m ?? 0) > 0 ||
        (structure.flank_thinning ?? 0) > 0));

  // ── Grid resolution: divisions PER AXIS, proportional to the geometry, so
  //    the true aspect ratio is shown (a 1000x10000x10 slab is NOT a cube).
  //    Procedural structural grids need more lateral cells to show curvature.
  //    REAL baked heightmaps start at their NATIVE grid resolution (one element
  //    per measured cell) and are then SUBDIVIDED by an integer factor so the
  //    mesh is dense and smooth — every measured cell becomes F×F elements,
  //    bounded by a node budget so the per-step field arrays fit in memory.
  const isQuadratic = elementType === "hex27" || elementType === "tet10";
  const baseDiv = isQuadratic ? 5 : 8;
  const lateralCap = hasStructure ? (isQuadratic ? 16 : 22) : baseDiv;
  const lateralMin = hasStructure ? 6 : 2;
  const maxDim = Math.max(Lx, Ly, Lz, 1e-12);
  const latFor = (d: number) =>
    Math.max(lateralMin, Math.min(lateralCap, Math.round((lateralCap * d) / maxDim)));

  // Vertical (through-thickness) element layers. Real geometry gets several so
  // the side walls and the wireframe overlay show genuine 3-D structure.
  const nz = heightmap
    ? 4
    : Math.max(
        hasStructure ? 3 : 2,
        Math.min(baseDiv, Math.round((baseDiv * Lz) / maxDim)),
      );

  // Lateral divisions. For real geometry, top is grid[row][col] (col→x length,
  // row→y width): start from the native cell count and subdivide by F so the
  // bilinear-sampled surface is finer than the baked grid. Procedural / flat
  // presets keep the aspect-ratio-proportional rule.
  let nx: number;
  let ny: number;
  if (heightmap) {
    const baseNx = Math.max(2, heightmap.top[0].length - 1);
    const baseNy = Math.max(2, heightmap.top.length - 1);
    const NODE_BUDGET = 60_000; // total mesh-node ceiling for real geometry
    const fFit = Math.sqrt(NODE_BUDGET / ((baseNx + 1) * (baseNy + 1) * (nz + 1)));
    const F = Math.max(1, Math.min(4, Math.floor(fFit)));
    nx = baseNx * F;
    ny = baseNy * F;
  } else {
    nx = latFor(Lx);
    ny = latFor(Ly);
  }

  // ── Bilinear sampler over a node-based map grid (u,v in [0,1]) ─────────
  const sampleMap = (grid: number[][], u: number, v: number): number => {
    const rows = grid.length;
    const cols = grid[0].length;
    const x = u * (cols - 1);
    const y = v * (rows - 1);
    const i0 = Math.min(cols - 2, Math.max(0, Math.floor(x)));
    const j0 = Math.min(rows - 2, Math.max(0, Math.floor(y)));
    const fx = Math.min(1, Math.max(0, x - i0));
    const fy = Math.min(1, Math.max(0, y - j0));
    return (
      grid[j0][i0] * (1 - fx) * (1 - fy) +
      grid[j0][i0 + 1] * fx * (1 - fy) +
      grid[j0 + 1][i0] * (1 - fx) * fy +
      grid[j0 + 1][i0 + 1] * fx * fy
    );
  };

  // ── Active-cell mask (real field outline). Render cell (ix,iy) is active
  //    when the nearest cell of the heightmap's mask is active. Out-of-range
  //    or no mask → active (flat box / procedural presets are fully active).
  const hmActive = heightmap?.active;
  const cellActive = (ix: number, iy: number): boolean => {
    if (ix < 0 || iy < 0 || ix >= nx || iy >= ny) return false;
    if (!hmActive || hmActive.length === 0) return true;
    const rows = hmActive.length;
    const cols = hmActive[0].length;
    const i = Math.min(cols - 1, Math.floor(((ix + 0.5) / nx) * cols));
    const j = Math.min(rows - 1, Math.floor(((iy + 0.5) / ny) * rows));
    return hmActive[j][i] > 0;
  };

  // ── Per-column surfaces: top horizon + local thickness ─────────────────
  // dome(u,v): 4-way structural closure (anticline; naturally elongated when
  // Lx >> Ly). Seeded sine modes add geological undulations that fade towards
  // the flanks. Thickness thins from the crest (H) to the flanks (pinch-out).
  // For each (x,y) column: zTop = relief*dome + und*modes, zBot = zTop - Hloc.
  const nCols = (nx + 1) * (ny + 1);
  const colH = new Float64Array(nCols).fill(H);
  const colZBot = new Float64Array(nCols); // zeros for the flat box
  if (heightmap) {
    // REAL geometry: per-column top elevation + thickness sampled from the
    // baked grid of a published reservoir model (corner-point COORD/ZCORN).
    const minThick = Math.max(0.5, H * 0.02);
    let minBot = Infinity;
    const zTopArr = new Float64Array(nCols);
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        const c = iy * (nx + 1) + ix;
        const u = ix / nx;
        const v = iy / ny;
        const zTop = sampleMap(heightmap.top, u, v);
        const Hl = Math.max(minThick, sampleMap(heightmap.thickness, u, v));
        zTopArr[c] = zTop;
        colH[c] = Hl;
        if (zTop - Hl < minBot) minBot = zTop - Hl;
      }
    }
    // Shift so the deepest base sits at z = 0.
    for (let c = 0; c < nCols; c++) colZBot[c] = zTopArr[c] - colH[c] - minBot;
  } else if (hasStructure) {
    const relief = structure?.relief_m ?? 0;
    const und = structure?.undulation_m ?? 0;
    const thinning = Math.min(0.8, Math.max(0, structure?.flank_thinning ?? 0));
    const seed = structure?.seed ?? 1;
    // Deterministic pseudo-random phases from the seed (no Math.random).
    const phase = (n: number) => {
      const x = Math.sin(seed * 374761.393 + n * 668265.263) * 43758.5453;
      return x - Math.floor(x);
    };
    const p1 = phase(1), p2 = phase(2), p3 = phase(3), p4 = phase(4);

    const zTopArr = new Float64Array(nCols);
    let minBot = Infinity;
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        const c = iy * (nx + 1) + ix;
        const u = ix / nx;
        const v = iy / ny;
        const dome = Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
        const undul =
          0.6 * Math.sin(2 * Math.PI * (1.7 * u + p1)) * Math.cos(2 * Math.PI * (1.3 * v + p2)) +
          0.4 * Math.sin(2 * Math.PI * (2.9 * u + p3)) * Math.sin(2 * Math.PI * (2.3 * v + p4));
        const zTop = relief * dome + und * undul * (0.3 + 0.7 * dome);
        const Hl = Math.max(H * 0.15, H * (1 - thinning * (1 - dome)));
        zTopArr[c] = zTop;
        colH[c] = Hl;
        if (zTop - Hl < minBot) minBot = zTop - Hl;
      }
    }
    // Shift everything so the deepest base sits at z = 0.
    for (let c = 0; c < nCols; c++) colZBot[c] = zTopArr[c] - colH[c] - minBot;
  }

  // ── Generate vertices (per-column vertical interpolation base→top) ─────
  const vertices: number[] = [];
  for (let iz = 0; iz <= nz; iz++) {
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        const c = iy * (nx + 1) + ix;
        vertices.push(
          (ix / nx) * Lx,
          (iy / ny) * Ly,
          colZBot[c] + (iz / nz) * colH[c],
        );
      }
    }
  }
  const numPoints = (nx + 1) * (ny + 1) * (nz + 1);

  // ── Generate surface cells (triangles for visualisation) ──────────────
  const cells: number[] = [];
  const idx = (ix: number, iy: number, iz: number) =>
    iz * (ny + 1) * (nx + 1) + iy * (nx + 1) + ix;

  // Faces are emitted only for ACTIVE cells; side walls appear wherever the
  // lateral neighbour is inactive or out of bounds — so a heightmap's active
  // mask carves the field's real irregular outline out of the box.
  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        if (!cellActive(ix, iy)) continue;
        if (iz === 0) {
          cells.push(3, idx(ix, iy, 0), idx(ix + 1, iy, 0), idx(ix + 1, iy + 1, 0));
          cells.push(3, idx(ix, iy, 0), idx(ix + 1, iy + 1, 0), idx(ix, iy + 1, 0));
        }
        if (iz === nz - 1) {
          cells.push(3, idx(ix, iy, nz), idx(ix + 1, iy + 1, nz), idx(ix + 1, iy, nz));
          cells.push(3, idx(ix, iy, nz), idx(ix, iy + 1, nz), idx(ix + 1, iy + 1, nz));
        }
        if (!cellActive(ix, iy - 1)) {
          cells.push(3, idx(ix, iy, iz), idx(ix + 1, iy, iz), idx(ix + 1, iy, iz + 1));
          cells.push(3, idx(ix, iy, iz), idx(ix + 1, iy, iz + 1), idx(ix, iy, iz + 1));
        }
        if (!cellActive(ix, iy + 1)) {
          cells.push(3, idx(ix, iy + 1, iz), idx(ix + 1, iy + 1, iz + 1), idx(ix + 1, iy + 1, iz));
          cells.push(3, idx(ix, iy + 1, iz), idx(ix, iy + 1, iz + 1), idx(ix + 1, iy + 1, iz + 1));
        }
        if (!cellActive(ix - 1, iy)) {
          cells.push(3, idx(ix, iy, iz), idx(ix, iy + 1, iz + 1), idx(ix, iy + 1, iz));
          cells.push(3, idx(ix, iy, iz), idx(ix, iy, iz + 1), idx(ix, iy + 1, iz + 1));
        }
        if (!cellActive(ix + 1, iy)) {
          cells.push(3, idx(ix + 1, iy, iz), idx(ix + 1, iy + 1, iz), idx(ix + 1, iy + 1, iz + 1));
          cells.push(3, idx(ix + 1, iy, iz), idx(ix + 1, iy + 1, iz + 1), idx(ix + 1, iy, iz + 1));
        }
      }
    }
  }

  // ── Element edges for the wireframe overlay (VOLUMETRIC) ────────────────
  // Build genuine volumetric finite elements so the overlay reflects the
  // selected type and shows the real 3-D structure (the viewer fades the
  // surface to an x-ray while the overlay is on, so internal edges are seen):
  //   HEX (hex8/hex27) → the 12 edges of each hexahedral cell.
  //   TET (tet4/tet10) → split each cell into 6 tetrahedra (Freudenthal) and
  //                      take their edges (including face/body diagonals).
  const isTet = elementType.startsWith("tet");
  const edgeSet = new Set<string>();
  const addEdge = (i: number, j: number) =>
    edgeSet.add(i < j ? `${i}_${j}` : `${j}_${i}`);

  // Local hex corner order: 0:(0,0,0) 1:(1,0,0) 2:(1,1,0) 3:(0,1,0)
  //                         4:(0,0,1) 5:(1,0,1) 6:(1,1,1) 7:(0,1,1)
  const HEX_EDGES = [
    [0, 1], [1, 2], [2, 3], [3, 0], // bottom face
    [4, 5], [5, 6], [6, 7], [7, 4], // top face
    [0, 4], [1, 5], [2, 6], [3, 7], // verticals
  ];
  // 6-tetrahedra Freudenthal split of a hex (all share the 0-6 body diagonal).
  const TET_SPLIT = [
    [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6],
    [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6],
  ];
  const TET_EDGES = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];

  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        if (!cellActive(ix, iy)) continue;
        const corner = [
          idx(ix, iy, iz),
          idx(ix + 1, iy, iz),
          idx(ix + 1, iy + 1, iz),
          idx(ix, iy + 1, iz),
          idx(ix, iy, iz + 1),
          idx(ix + 1, iy, iz + 1),
          idx(ix + 1, iy + 1, iz + 1),
          idx(ix, iy + 1, iz + 1),
        ];
        if (isTet) {
          for (const tet of TET_SPLIT) {
            for (const [a, b] of TET_EDGES) addEdge(corner[tet[a]], corner[tet[b]]);
          }
        } else {
          for (const [a, b] of HEX_EDGES) addEdge(corner[a], corner[b]);
        }
      }
    }
  }

  const edges: number[] = [];
  for (const key of edgeSet) {
    const u = key.indexOf("_");
    edges.push(Number(key.slice(0, u)), Number(key.slice(u + 1)));
  }

  // ── Time stepping ─────────────────────────────────────────────────────
  const dt = totalTime / numSteps;
  const timeSteps: number[] = [];
  for (let i = 0; i <= numSteps; i++) {
    timeSteps.push(parseFloat((i * dt).toFixed(8)));
  }

  // Frame budget: the per-node field arrays are computed only at a bounded
  // number of frames so a dense real-geometry mesh does not exhaust browser
  // memory / the localStorage quota (which, if overflowed, drops the persist
  // and falls back to the API route). ~700k field samples total; dense meshes
  // trade animation frames for spatial density (floor of 6). Geometry and edges
  // are always kept in full — only the animation cadence is throttled.
  const vizFrames = Math.max(6, Math.min(60, Math.floor(700_000 / (3 * Math.max(1, numPoints)))));
  const fStride = Math.max(1, Math.ceil((numSteps + 1) / vizFrames));
  const keepStep = (si: number) => si % fStride === 0 || si === numSteps;
  const vizTimeSteps: number[] = [];

  // ── Fourier series terms ──────────────────────────────────────────────
  const nFourier = 20;
  const Ms: number[] = [];
  for (let nn = 0; nn < nFourier; nn++) {
    Ms.push(((2 * nn + 1) * Math.PI) / 2.0);
  }

  // Closed-form fields at a point of a column with local thickness Hcol
  // (depth zNorm = (z - zBot)/Hcol, dimensionless time T = cv t / Hcol²).
  //   p   = p0 * Σ (2/Mn) sin(Mn zN) e^{-Mn^2 T}                   (drained base)
  //   u_z = [ P0 Hcol (1 - zN) - α p0 Hcol Σ (2/Mn^2) cos(Mn zN) e^{-Mn^2 T} ] / K_v
  //   σvm = (2G/K_v) |α p - P0|   (von Mises of effective stress, uniaxial strain)
  // Flat box → every column identical (exactly the confined FEM problem).
  // Structural preset → 1-D consolidation PER COLUMN (industry-standard
  // compaction proxy): thin flanks drain faster than the thick crest, so the
  // lateral variation you see is physical, not cosmetic.
  const terzaghiPoint = (zNorm: number, T: number, Hcol: number) => {
    let pSeries = 0.0;
    let uSeries = 0.0;
    for (const M of Ms) {
      const expTerm = Math.exp(-(M * M) * T);
      pSeries += (2.0 / M) * Math.sin(M * zNorm) * expTerm;
      uSeries += (2.0 / (M * M)) * Math.cos(M * zNorm) * expTerm;
    }
    const p = Math.max(0, p0 * pSeries);
    const uz = (P0 * Hcol * (1.0 - zNorm) - alpha * p0 * Hcol * uSeries) / K_v;
    const vmv = ((2.0 * G) / K_v) * Math.abs(alpha * p - P0);
    return { p, uz, vmv };
  };

  const displacementSteps: number[][] = [];
  const pressureSteps: number[][] = [];
  const vonMisesSteps: number[][] = [];

  // Probe data — vertical line through the central column (crest for
  // structural presets), spanning that column's local base→top. With an
  // active mask, snap to the active-cell centroid so the probe never sits
  // in a carved-out (inactive) part of the field.
  let centreCol = Math.floor(ny / 2) * (nx + 1) + Math.floor(nx / 2);
  if (hmActive) {
    let sx = 0, sy = 0, na = 0;
    for (let iy = 0; iy < ny; iy++)
      for (let ix = 0; ix < nx; ix++)
        if (cellActive(ix, iy)) { sx += ix + 0.5; sy += iy + 0.5; na++; }
    if (na > 0) {
      const pcx = sx / na;
      const pcy = sy / na;
      let best = Infinity, bx = Math.floor(pcx), by = Math.floor(pcy);
      for (let iy = 0; iy < ny; iy++)
        for (let ix = 0; ix < nx; ix++)
          if (cellActive(ix, iy)) {
            const d = (ix + 0.5 - pcx) ** 2 + (iy + 0.5 - pcy) ** 2;
            if (d < best) { best = d; bx = ix; by = iy; }
          }
      centreCol = by * (nx + 1) + bx;
    }
  }
  const probeXm = ((centreCol % (nx + 1)) / nx) * Lx;
  const probeYm = (Math.floor(centreCol / (nx + 1)) / ny) * Ly;
  const probeH = colH[centreCol];
  const probeZBot = colZBot[centreCol];
  const nProbe = 50;
  const zProbe: number[] = [];
  for (let i = 0; i < nProbe; i++) {
    zProbe.push(probeZBot + (i / (nProbe - 1)) * probeH);
  }
  const probeTimesteps: SolverResults["probes"]["probe_lines"][number]["timesteps"] = [];

  for (let si = 0; si <= numSteps; si++) {
    // Cooperative cancellation
    if (shouldStop?.()) {
      break;
    }

    const t = timeSteps[si];

    // Compute the heavy per-node fields only on kept frames (memory budget).
    if (keepStep(si)) {
      vizTimeSteps.push(t);

      // Per-node fields — evaluated per column (flat box: all columns equal).
      const disp: number[] = [];
      const pres: number[] = [];
      const vm: number[] = [];
      const layerSize = (ny + 1) * (nx + 1);

      for (let pi = 0; pi < numPoints; pi++) {
        const c = pi % layerSize;
        const Hl = colH[c];
        const zNorm = Hl > 0 ? (vertices[pi * 3 + 2] - colZBot[c]) / Hl : 0.0;
        const Tl = Hl > 0 ? (cv * t) / (Hl * Hl) : 0.0;
        const r = terzaghiPoint(zNorm, Tl, Hl);
        // Reduced precision keeps the persisted payload small at high node
        // counts (disp ~µm, pressure/stress ~0.1 Pa — well below the noise).
        disp.push(parseFloat(r.uz.toFixed(6)));
        pres.push(parseFloat(r.p.toFixed(1)));
        vm.push(parseFloat(r.vmv.toFixed(1)));
      }

      displacementSteps.push(disp);
      pressureSteps.push(pres);
      vonMisesSteps.push(vm);

      // Probe line through the depth (central column / crest)
      const probeDisp: number[] = [];
      const probePres: number[] = [];
      const probeVm: number[] = [];
      const probeT = probeH > 0 ? (cv * t) / (probeH * probeH) : 0.0;
      for (const z of zProbe) {
        const zN = probeH > 0 ? (z - probeZBot) / probeH : 0.0;
        const r = terzaghiPoint(zN, probeT, probeH);
        probeDisp.push(parseFloat(r.uz.toFixed(10)));
        probePres.push(parseFloat(r.p.toFixed(4)));
        probeVm.push(parseFloat(r.vmv.toFixed(4)));
      }

      probeTimesteps.push({
        time: t,
        step: si,
        displacement_z: probeDisp,
        pressure: probePres,
        von_mises: probeVm,
      });
    }

    // Emit progress
    const elapsedNow = parseFloat(((Date.now() - tStart) / 1000).toFixed(2));
    onProgress?.({
      status: "running",
      step: si,
      total_steps: numSteps,
      time: t,
      progress: parseFloat(((si / numSteps) * 100).toFixed(1)),
      elapsed: elapsedNow,
      solver_type: ANALYTICAL_SOLVER_TYPE,
      element_type: elementType,
    });

    // Yield to the event loop so progress can paint / be polled
    if (si % yieldEvery === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // ── Final results ─────────────────────────────────────────────────────
  const elapsed = parseFloat(((Date.now() - tStart) / 1000).toFixed(2));

  return {
    simulation_id: simId,
    solver_type: ANALYTICAL_SOLVER_TYPE,
    element_type: elementType,
    status: "completed",
    elapsed_seconds: elapsed,
    mesh: {
      vertices,
      cells,
      edges,
      time_steps: vizTimeSteps,
      fields: {
        displacement: displacementSteps,
        pressure: pressureSteps,
        von_mises: vonMisesSteps,
      },
    },
    probes: {
      probe_lines: [
        {
          id: "center",
          label: `Centro (x=${probeXm.toFixed(0)}, y=${probeYm.toFixed(0)})`,
          positions: zProbe,
          timesteps: probeTimesteps,
        },
      ],
    },
    parameters: {
      E,
      nu,
      k,
      alpha,
      phi,
      mu_f,
      P0,
      cv,
      H,
      total_time: totalTime,
      num_steps: numSteps,
    },
  };
}
