import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  lsLoadSimulation,
  lsLoadAllSimulations,
  lsRemoveSimulation,
  lsSaveSimulations,
  getWsUrl,
} from "@/lib/api-client";

// ── localStorage helpers ──────────────────────────────────────────────

const makeSim = (id: string, name = "Test") =>
  ({
    id,
    name,
    status: "completed",
    geometry_type: "box",
    geometry_parameters: {},
    material_properties: {
      young_modulus: 14.4e9,
      poisson_ratio: 0.2,
      permeability: 1.9e-13,
      biot_coefficient: 0.79,
      porosity: 0.19,
      fluid_viscosity: 1e-3,
    },
    boundary_conditions: { displacement: [], pressure: [] },
    solver_settings: {
      time_steps: 24,
      total_time: 86400,
      convergence_tolerance: 1e-6,
    },
    created_at: "2024-01-01T00:00:00Z",
  }) as any;

describe("localStorage persistence layer", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe("lsSaveSimulations + lsLoadSimulation", () => {
    it("saves and loads a simulation by id", () => {
      const sim = makeSim("sim-1", "Alpha");
      lsSaveSimulations([sim]);

      const loaded = lsLoadSimulation("sim-1");
      expect(loaded).not.toBeNull();
      expect(loaded!.id).toBe("sim-1");
      expect(loaded!.name).toBe("Alpha");
    });

    it("returns null for a non-existent id", () => {
      expect(lsLoadSimulation("nope")).toBeNull();
    });

    it("does not duplicate IDs when saving the same sim twice", () => {
      const sim = makeSim("sim-dup");
      lsSaveSimulations([sim]);
      lsSaveSimulations([sim]);

      const ids = JSON.parse(localStorage.getItem("poro3d_sim_ids") ?? "[]");
      const count = ids.filter((i: string) => i === "sim-dup").length;
      expect(count).toBe(1);
    });
  });

  describe("lsLoadAllSimulations", () => {
    it("returns all saved simulations", () => {
      lsSaveSimulations([makeSim("a"), makeSim("b"), makeSim("c")]);
      const all = lsLoadAllSimulations();
      expect(all).toHaveLength(3);
      const ids = all.map((s) => s.id).sort();
      expect(ids).toEqual(["a", "b", "c"]);
    });

    it("returns empty array when nothing is saved", () => {
      expect(lsLoadAllSimulations()).toEqual([]);
    });

    it("prunes expired entries", () => {
      // Manually write an expired entry
      const expired = { data: makeSim("old"), ts: Date.now() - 25 * 60 * 60 * 1000 };
      localStorage.setItem("poro3d_sim_old", JSON.stringify(expired));
      localStorage.setItem("poro3d_sim_ids", JSON.stringify(["old"]));

      const all = lsLoadAllSimulations();
      expect(all).toHaveLength(0);

      // IDs list should be cleaned up
      const ids = JSON.parse(localStorage.getItem("poro3d_sim_ids") ?? "[]");
      expect(ids).toEqual([]);
    });
  });

  describe("lsRemoveSimulation", () => {
    it("removes a simulation by id", () => {
      lsSaveSimulations([makeSim("to-remove"), makeSim("to-keep")]);

      lsRemoveSimulation("to-remove");

      expect(lsLoadSimulation("to-remove")).toBeNull();
      expect(lsLoadSimulation("to-keep")).not.toBeNull();
    });

    it("cleans up the ID list", () => {
      lsSaveSimulations([makeSim("x")]);
      lsRemoveSimulation("x");

      const ids = JSON.parse(localStorage.getItem("poro3d_sim_ids") ?? "[]");
      expect(ids).not.toContain("x");
    });

    it("does not throw when removing a non-existent id", () => {
      expect(() => lsRemoveSimulation("ghost")).not.toThrow();
    });
  });
});

describe("getWsUrl", () => {
  it("returns null when no env vars are set", () => {
    // Default: both NEXT_PUBLIC_API_URL and NEXT_PUBLIC_WS_URL are empty strings
    const result = getWsUrl();
    expect(result).toBeNull();
  });
});

describe("apiClient surface", () => {
  it("exposes no method that points at a route the server does not publish", async () => {
    const { apiClient } = await import("@/lib/api-client");
    // `/simulations/{id}/results` nunca existiu no servidor Next: qualquer
    // chamada só podia responder 404. Resultados vêm de mesh/probes.
    expect(apiClient).not.toHaveProperty("getSimulationResults");
    expect(apiClient).toHaveProperty("getSimulationMesh");
    expect(apiClient).toHaveProperty("getSimulationProbes");
  });
});
