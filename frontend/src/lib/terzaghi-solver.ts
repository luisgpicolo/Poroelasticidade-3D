import { confinedConstants, confinedPoint } from "./confined-consolidation";
import { buildElementTopology, resolveElementType } from "./element-topology";
import { sampleReservoirColumn } from "./reservoir-geometry";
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
    fluid_bulk_modulus?: number;
    grain_bulk_modulus?: number;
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
  const elementType = resolveElementType(config.element_type);

  if (![Lx,Ly,Lz,totalTime,P0].every(Number.isFinite) || Lx<=0 || Ly<=0 || Lz<=0 ||
      totalTime<=0 || P0<0 || !Number.isInteger(numSteps) || numSteps<1 || numSteps>10000)
    throw new Error("Invalid geometry, load or time settings (1–10000 integer steps)");
  if (config.element_type && !["tet4","tet10","hex8","hex27"].includes(config.element_type))
    throw new Error("Unsupported element type");
  const constants = confinedConstants({
    young_modulus:E, poisson_ratio:nu, permeability:k, biot_coefficient:alpha,
    porosity:phi, fluid_viscosity:mu_f, fluid_bulk_modulus:mat.fluid_bulk_modulus,
    grain_bulk_modulus:mat.grain_bulk_modulus,
  });
  const { cv } = constants;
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

  if (structure?.heightmap) {
    const hm=structure.heightmap, rows=hm.top?.length, cols=hm.top?.[0]?.length;
    const validGrid=(g:number[][]) => Array.isArray(g) && g.length===rows &&
      g.every(row => Array.isArray(row) && row.length===cols && row.every(Number.isFinite));
    if (!(rows>=2 && cols>=2) || !validGrid(hm.top) || !validGrid(hm.thickness))
      throw new Error("Invalid structural grid: top and thickness must be finite rectangular maps");
    if (hm.active && (hm.active.length!==rows-1 || hm.active.some(row =>
      row.length!==cols-1 || row.some(v=>v!==0 && v!==1))))
      throw new Error("Invalid reservoir active mask");
    for(let j=0;j<rows-1;j++) for(let i=0;i<cols-1;i++) {
      if(hm.active && !hm.active[j][i]) continue;
      if([hm.thickness[j][i],hm.thickness[j+1][i],hm.thickness[j][i+1],hm.thickness[j+1][i+1]].some(h=>h<=0))
        throw new Error("Active cells require positive measured thickness; no artificial thickness is inserted");
    }
  }

  // ── Grid resolution: divisions PER AXIS, proportional to the geometry, so
  //    the true aspect ratio is shown (a 1000x10000x10 slab is NOT a cube).
  //    Procedural structural grids need more lateral cells to show curvature.
  //    REAL baked heightmaps start at their NATIVE grid resolution (one element
  //    per measured cell) and are then SUBDIVIDED by an integer factor so the
  //    mesh is dense and smooth — every measured cell becomes F×F elements,
  //    bounded by a node budget so the per-step field arrays fit in memory.
  const isQuadratic = elementType === "hex27" || elementType === "tet10";
  const baseDiv = isQuadratic ? 5 : 8;
  const lateralCap = hasStructure ? (isQuadratic ? 6 : 22) : baseDiv;
  const lateralMin = hasStructure ? (isQuadratic ? 3 : 6) : 2;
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
    const NODE_BUDGET = isQuadratic ? 7_500 : 60_000; // total mesh-node ceiling for real geometry
    const fFit = Math.sqrt(NODE_BUDGET / ((baseNx + 1) * (baseNy + 1) * (nz + 1)));
    const F = Math.min(4, fFit < 1 ? fFit : Math.floor(fFit));
    nx = Math.max(2, Math.floor(baseNx * F));
    ny = Math.max(2, Math.floor(baseNy * F));
  } else {
    nx = latFor(Lx);
    ny = latFor(Ly);
  }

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
  let minBot = 0;
  if (hasStructure) {
    minBot = Infinity;
    // Keep the elevation datum independent of the selected display mesh.
    const source = structure?.heightmap;
    const datumNx = source ? source.top[0].length-1 : 40;
    const datumNy = source ? source.top.length-1 : 40;
    for(let j=0;j<=datumNy;j++) for(let i=0;i<=datumNx;i++) {
      const column=sampleReservoirColumn(structure,H,i/datumNx,j/datumNy);
      minBot=Math.min(minBot,column.top-column.thickness);
    }
    const tops = new Float64Array(nCols);
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        const c = iy * (nx + 1) + ix;
        const column = sampleReservoirColumn(structure, H, ix / nx, iy / ny);
        tops[c] = column.top;
        colH[c] = column.thickness;
      }
    }
    for (let c = 0; c < nCols; c++) colZBot[c] = tops[c] - colH[c] - minBot;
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

  // Build topology for the requested interpolation order, including shared
  // midside nodes (Tet10) and edge/face/interior nodes (Hex27).
  const hexes:number[][]=[];
  for(let iz=0;iz<nz;iz++) for(let iy=0;iy<ny;iy++) for(let ix=0;ix<nx;ix++) {
    if(cellActive(ix,iy)) hexes.push([
      idx(ix,iy,iz),idx(ix+1,iy,iz),idx(ix+1,iy+1,iz),idx(ix,iy+1,iz),
      idx(ix,iy,iz+1),idx(ix+1,iy,iz+1),idx(ix+1,iy+1,iz+1),idx(ix,iy+1,iz+1),
    ]);
  }
  // The same interpolation weights must position a node and its local
  // column boundaries. Bilinear XY sampling on a tetrahedral diagonal can
  // otherwise put a midside node outside its inferred column.
  const nodeH=Array.from({length:vertices.length/3},(_,i)=>colH[i%nCols]);
  const nodeBottom=Array.from({length:vertices.length/3},(_,i)=>colZBot[i%nCols]);
  if (!hexes.length) throw new Error("Reservoir has no active cells");
  // Exclude unused map nodes: they must not influence ranges or statistics.
  const used=[...new Set(hexes.flat())].sort((a,b)=>a-b);
  const remap=new Map(used.map((old,i)=>[old,i]));
  const compact=used.flatMap(old=>vertices.slice(old*3,old*3+3));
  const compactH=used.map(old=>nodeH[old]), compactBottom=used.map(old=>nodeBottom[old]);
  vertices.length=0; for(const v of compact) vertices.push(v);
  nodeH.length=0; nodeBottom.length=0;
  for(const h of compactH) nodeH.push(h);
  for(const b of compactBottom) nodeBottom.push(b);
  for(const hex of hexes) for(let i=0;i<hex.length;i++) hex[i]=remap.get(hex[i])!;
  // Surface connectivity has the same original node IDs.
  for(let c=0;c<cells.length;) { const n=cells[c++]; for(let j=0;j<n;j++,c++) cells[c]=remap.get(cells[c])!; }
  const topology=buildElementTopology(vertices,hexes,elementType,(index,corners)=>{
    nodeH[index]=corners.reduce((sum,i)=>sum+nodeH[i],0)/corners.length;
    nodeBottom[index]=corners.reduce((sum,i)=>sum+nodeBottom[i],0)/corners.length;
  });
  const numPoints=vertices.length/3;

  // ── Time stepping ─────────────────────────────────────────────────────
  const dt = totalTime / numSteps;
  const timeSteps: number[] = [];
  for (let i = 0; i <= numSteps; i++) {
    timeSteps.push(i === numSteps ? totalTime : i * dt);
  }

  // Frame budget: the per-node field arrays are computed only at a bounded
  // number of frames so a dense real-geometry mesh does not exhaust browser
  // memory / the localStorage quota (which, if overflowed, drops the persist
  // and falls back to the API route). 75k full-precision samples for cacheable
  // meshes, 700k for dense source grids regenerated from recipes. Dense meshes
  // trade animation frames for spatial density (floor of 6). Geometry and edges
  // are always kept in full — only the animation cadence is throttled.
  const vizFrames = Math.max(6, Math.min(60, Math.floor((hmActive ? 700_000 : 75_000) / (3 * Math.max(1, numPoints)))));
  const fStride = Math.max(1, Math.ceil((numSteps + 1) / vizFrames));
  const keepStep = (si: number) => si % fStride === 0 || si === numSteps;
  const vizTimeSteps: number[] = [];

  const displacementSteps: number[][] = [];
  const pressureSteps: number[][] = [];
  const vonMisesSteps: number[][] = [];

  // Probe data — vertical line through the central column (crest for
  // structural presets), spanning that column's local base→top. With an
  // active mask, snap to the active-cell centroid so the probe never sits
  // in a carved-out (inactive) part of the field.
  // Choose the monitoring point from source cells, independently of display FE.
  let probeX = 0.5, probeY = 0.5;
  if (hmActive) {
    const rows = hmActive.length, cols = hmActive[0].length;
    const active: [number, number][] = [];
    for (let y=0;y<rows;y++) for(let x=0;x<cols;x++)
      if(hmActive[y][x]) active.push([(x+0.5)/cols,(y+0.5)/rows]);
    if (!active.length) throw new Error("Reservoir has no active cells");
    const meanX=active.reduce((sum,p)=>sum+p[0],0)/active.length;
    const meanY=active.reduce((sum,p)=>sum+p[1],0)/active.length;
    [probeX,probeY]=active.reduce((best,p)=>
      (p[0]-meanX)**2+(p[1]-meanY)**2 < (best[0]-meanX)**2+(best[1]-meanY)**2 ? p : best);
  }
  const probeXm = probeX * Lx, probeYm = probeY * Ly;
  const probeColumn = sampleReservoirColumn(structure, H, probeX, probeY);
  const probeH = probeColumn.thickness;
  const probeZBot = probeColumn.top - probeH - minBot;
  const nProbe = 50;
  const zProbe: number[] = [];
  for (let i = 0; i < nProbe; i++) {
    zProbe.push(probeZBot + (i / (nProbe - 1)) * probeH);
  }
  const probeTimesteps: SolverResults["probes"]["probe_lines"][number]["timesteps"] = [];

  let stopped = false;
  for (let si = 0; si <= numSteps; si++) {
    // Cooperative cancellation
    if (shouldStop?.()) {
      stopped = true;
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


      for (let pi = 0; pi < numPoints; pi++) {
        const Hl = nodeH[pi];
        const zNorm = Hl > 0 ? (vertices[pi * 3 + 2] - nodeBottom[pi]) / Hl : 0.0;
        const r = confinedPoint(constants, P0, Hl, zNorm, t);
        disp.push(r.uz);
        pres.push(r.p);
        vm.push(r.vm);
      }

      displacementSteps.push(disp);
      pressureSteps.push(pres);
      vonMisesSteps.push(vm);

    }

    { // Retain full time history independently of the 3D frame budget.
      // Probe line through the depth (central column / crest)
      const probeDisp: number[] = [];
      const probePres: number[] = [];
      const probeVm: number[] = [];
      for (const z of zProbe) {
        const zN = probeH > 0 ? (z - probeZBot) / probeH : 0.0;
        const r = confinedPoint(constants, P0, probeH, zN, t);
        probeDisp.push(r.uz);
        probePres.push(r.p);
        probeVm.push(r.vm);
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
    status: stopped ? "stopped" : "completed",
    elapsed_seconds: elapsed,
    mesh: {
      vertices,
      cells,
      ...topology,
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
          label: `Probe (x=${probeXm.toFixed(2)}, y=${probeYm.toFixed(2)})`,
          positions: zProbe,
          x: probeXm, y: probeYm,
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
      K_f: constants.Kf,
      K_s: constants.Ks,
      P0,
      cv,
      H,
      total_time: totalTime,
      num_steps: numSteps,
    },
  };
}
