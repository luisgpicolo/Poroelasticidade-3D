import { beforeAll, describe, expect, it } from "vitest";
import type { SolverResults } from "@/types/solver";
import {
  ANALYTICAL_SOLVER_TYPE,
  computeTerzaghiAnalytical,
  type TerzaghiConfig,
} from "@/lib/terzaghi-solver";

// ── Physics helpers ───────────────────────────────────────────────────
// Confined (uniaxial-strain) Biot constants, derived with the SAME closed-form
// expressions the solver uses, so the assertions test physics — not literals.
function deriveConstants(config: TerzaghiConfig) {
  const mat = config.material ?? {};
  const E = mat.young_modulus ?? 14.4e9;
  const nu = mat.poisson_ratio ?? 0.2;
  const k = mat.permeability ?? 190e-15;
  const alpha = mat.biot_coefficient ?? 0.79;
  const phi = mat.porosity ?? 0.21;
  const mu_f = mat.fluid_viscosity ?? 1e-3;
  const P0 = config.load_magnitude ?? 1e6;

  const G = E / (2.0 * (1.0 + nu));
  const lambda = (E * nu) / ((1.0 + nu) * (1.0 - 2.0 * nu));
  const K_v = lambda + 2.0 * G; // constrained (oedometric) modulus
  const K_f = 2.2e9; // fluid bulk modulus (water)
  const K_s = 36.0e9; // solid grain bulk modulus (quartz)
  const M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s);
  const storage = (alpha * alpha) / K_v + 1.0 / M_biot;
  const cv = k / (mu_f * storage);
  const gamma = (alpha * M_biot) / (K_v + alpha * alpha * M_biot);
  return { P0, K_v, cv, gamma, p0: gamma * P0 };
}

/** Indices of mesh nodes sitting (exactly) at a given z coordinate. */
function nodesAtZ(mesh: SolverResults["mesh"], z: number): number[] {
  const out: number[] = [];
  for (let i = 0; i * 3 + 2 < mesh.vertices.length; i++) {
    if (mesh.vertices[i * 3 + 2] === z) out.push(i);
  }
  return out;
}

// ── Flat unit box, default sandstone-like material ────────────────────
// cv ≈ 1.26 m²/s and H = 1 m, so total_time = 10 s means a final
// dimensionless time T ≈ 12.6 — consolidation is numerically complete.
const BOX_CONFIG: TerzaghiConfig = {
  geometry: { length: 1.0, width: 1.0, height: 1.0 },
  solver: { total_time: 10.0, time_steps: 20 },
  load_magnitude: 1e6,
  element_type: "tet4",
};

describe("computeTerzaghiAnalytical — flat box", () => {
  const consts = deriveConstants(BOX_CONFIG);
  let results: SolverResults;

  beforeAll(async () => {
    results = await computeTerzaghiAnalytical(BOX_CONFIG, {
      simId: "test-box",
      yieldEvery: 1000,
    });
  });

  it("produces a consistent lattice mesh with one field frame per kept step", () => {
    const { mesh } = results;
    expect(results.solver_type).toBe(ANALYTICAL_SOLVER_TYPE);
    expect(results.status).toBe("completed");

    // Structured lattice: point count factors into distinct x/y/z levels.
    expect(mesh.vertices.length % 3).toBe(0);
    const numPoints = mesh.vertices.length / 3;
    const xs = new Set<number>();
    const ys = new Set<number>();
    const zs = new Set<number>();
    for (let i = 0; i < mesh.vertices.length; i += 3) {
      xs.add(mesh.vertices[i]);
      ys.add(mesh.vertices[i + 1]);
      zs.add(mesh.vertices[i + 2]);
    }
    expect(numPoints).toBe(xs.size * ys.size * zs.size);

    // Frames span t = 0 → total_time with strictly increasing times; the
    // exact frame count is an internal budget of the solver.
    expect(mesh.time_steps.length).toBeGreaterThanOrEqual(2);
    expect(mesh.time_steps[0]).toBe(0);
    expect(mesh.time_steps[mesh.time_steps.length - 1]).toBeCloseTo(10.0, 6);
    for (let i = 1; i < mesh.time_steps.length; i++) {
      expect(mesh.time_steps[i]).toBeGreaterThan(mesh.time_steps[i - 1]);
    }

    for (const field of [
      mesh.fields.displacement,
      mesh.fields.pressure,
      mesh.fields.von_mises,
    ]) {
      expect(field).toHaveLength(mesh.time_steps.length);
      for (const frame of field) expect(frame).toHaveLength(numPoints);
    }

    // Cell stream is [3, a, b, c, ...] with all indices in range.
    let badCells = 0;
    for (let ptr = 0; ptr < mesh.cells.length; ptr += 4) {
      if (mesh.cells[ptr] !== 3) badCells++;
      for (let k = 1; k <= 3; k++) {
        const v = mesh.cells[ptr + k];
        if (!Number.isInteger(v) || v < 0 || v >= numPoints) badCells++;
      }
    }
    expect(badCells).toBe(0);
    expect((mesh.edges ?? []).length).toBeGreaterThan(0);
    expect((mesh.edges ?? []).length % 2).toBe(0);
  });

  it("starts at the undrained response p ≈ γ·P0 in the column interior", () => {
    const probe = results.probes.probe_lines[0];
    const first = probe.timesteps[0];
    expect(first.time).toBe(0);
    expect(first.pressure).toHaveLength(50);
    // Interior of the column (zNorm in [0.2, 0.8]): the 20-term truncated
    // Fourier series ripples ~5% around γ·P0 there, so 12% is generous.
    for (let i = 10; i < 40; i++) {
      expect(Math.abs(first.pressure[i] - consts.p0)).toBeLessThan(
        0.12 * consts.p0,
      );
    }
  });

  it("dissipates the mean pore pressure monotonically in time", () => {
    const frames = results.mesh.fields.pressure;
    const means = frames.map(
      (frame) => frame.reduce((s, v) => s + v, 0) / frame.length,
    );
    expect(means[0]).toBeGreaterThan(0);
    for (let i = 1; i < means.length; i++) {
      expect(means[i]).toBeLessThanOrEqual(means[i - 1] + 1e-6 * means[0]);
    }
    expect(means[means.length - 1]).toBeLessThan(0.01 * means[0]);
  });

  it("keeps p = 0 on the drained base and ≈ 0 everywhere for large T", () => {
    const { mesh } = results;
    const baseNodes = nodesAtZ(mesh, 0);
    expect(baseNodes.length).toBeGreaterThan(0);
    for (const frame of mesh.fields.pressure) {
      for (const i of baseNodes) expect(frame[i]).toBeCloseTo(0, 6);
    }
    // T_final ≈ 12.6 ≫ 1 → the whole field has drained.
    const last = mesh.fields.pressure[mesh.fields.pressure.length - 1];
    expect(Math.max(...last)).toBeLessThan(1e-3 * consts.p0);
  });

  it("approaches the full consolidation settlement P0·H/K_v at the base", () => {
    const { mesh } = results;
    const H = BOX_CONFIG.geometry?.height ?? 1;
    const expected = (consts.P0 * H) / consts.K_v; // u_z(z=0, T→∞), exact
    const last =
      mesh.fields.displacement[mesh.fields.displacement.length - 1];
    // 3% covers the 20-term truncation plus the 1e-6 m payload rounding.
    for (const i of nodesAtZ(mesh, 0)) {
      expect(Math.abs(last[i] - expected)).toBeLessThan(0.03 * expected);
    }
    // Fixed top surface (u = 0 at z = H) stays put at all times.
    const topNodes = nodesAtZ(mesh, H);
    expect(topNodes.length).toBeGreaterThan(0);
    for (const frame of mesh.fields.displacement) {
      for (const i of topNodes) expect(Math.abs(frame[i])).toBeLessThan(1e-6);
    }
  });
});

describe("computeTerzaghiAnalytical — heightmap (real geometry) mode", () => {
  const L = 300;
  // 4×4 node grids → 3×3 heightmap cells; `active` punches out the centre.
  const top = [
    [100, 101, 102, 103],
    [100, 101, 102, 103],
    [100, 101, 102, 103],
    [100, 101, 102, 103],
  ];
  const thickness = top.map((row) => row.map(() => 20));
  const makeConfig = (active?: number[][]): TerzaghiConfig => ({
    geometry: { length: L, width: L, height: 20 },
    structure: { heightmap: { top, thickness, active } },
    solver: { total_time: 10.0, time_steps: 4 },
    load_magnitude: 1e6,
    element_type: "hex8",
  });

  it("carves inactive cells out of the emitted faces and wireframe", async () => {
    const full = await computeTerzaghiAnalytical(makeConfig(), {
      simId: "hm-full",
      yieldEvery: 1000,
    });
    const holed = await computeTerzaghiAnalytical(
      makeConfig([
        [1, 1, 1],
        [1, 0, 1],
        [1, 1, 1],
      ]),
      { simId: "hm-hole", yieldEvery: 1000 },
    );

    // Node lattice is mask-independent; the hole drops its cap faces but
    // emits side walls where neighbours are inactive, so total counts can
    // grow — the invariant is that the face set changes, not that it shrinks.
    // Unused inactive nodes are removed so scalar ranges only include the reservoir.
    expect(holed.mesh.vertices.length).toBeLessThan(full.mesh.vertices.length);
    const used=new Set(holed.mesh.elements!.flat());
    expect(used.size).toBe(holed.mesh.vertices.length/3);
    expect(holed.mesh.cells.length).not.toBe(full.mesh.cells.length);
    expect((holed.mesh.edges ?? []).length).not.toBe(
      (full.mesh.edges ?? []).length,
    );

    // No triangle centroid may fall strictly inside the inactive centre cell
    // footprint (L/3, 2L/3)² — its side walls sit ON that boundary, so a
    // small epsilon keeps them out of the check.
    const lo = L / 3;
    const hi = (2 * L) / 3;
    const eps = 1e-3;
    const verts = holed.mesh.vertices;
    let insideHole = 0;
    for (let ptr = 0; ptr < holed.mesh.cells.length; ptr += 4) {
      const a = holed.mesh.cells[ptr + 1];
      const b = holed.mesh.cells[ptr + 2];
      const c = holed.mesh.cells[ptr + 3];
      const cx = (verts[a * 3] + verts[b * 3] + verts[c * 3]) / 3;
      const cy = (verts[a * 3 + 1] + verts[b * 3 + 1] + verts[c * 3 + 1]) / 3;
      if (cx > lo + eps && cx < hi - eps && cy > lo + eps && cy < hi - eps) {
        insideHole++;
      }
    }
    expect(insideHole).toBe(0);
  });
});

describe("computeTerzaghiAnalytical — determinism", () => {
  it("returns identical mesh, probes and parameters for identical input", async () => {
    const config: TerzaghiConfig = {
      geometry: { length: 2.0, width: 1.0, height: 1.0 },
      solver: { total_time: 2.0, time_steps: 6 },
      load_magnitude: 5e5,
      element_type: "hex8",
    };
    const a = await computeTerzaghiAnalytical(config, {
      simId: "det",
      yieldEvery: 1000,
    });
    const b = await computeTerzaghiAnalytical(config, {
      simId: "det",
      yieldEvery: 1000,
    });
    // elapsed_seconds is wall-clock; everything physical must match exactly.
    expect(b.simulation_id).toBe(a.simulation_id);
    expect(b.mesh).toEqual(a.mesh);
    expect(b.probes).toEqual(a.probes);
    expect(b.parameters).toEqual(a.parameters);
  });
});
