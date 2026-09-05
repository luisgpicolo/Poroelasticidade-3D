import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, lsSaveSimulations } from "@/lib/api-client";
import type { Simulation } from "@/types/simulation";

const http = vi.hoisted(() => ({
  get: vi.fn(),
  interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
}));
vi.mock("axios", () => ({ default: { create: () => http } }));

const simulation = {
  id: "fem-browser-run",
  name: "Completed browser run",
  status: "completed",
  solver_settings: { solver_type: "analytical_terzaghi" },
} as Simulation;
beforeEach(() => { localStorage.clear(); http.get.mockReset(); });

describe("opening a completed browser simulation", () => {
  it("opens the saved run without waiting for an unavailable server", async () => {
    lsSaveSimulations([simulation]);
    http.get.mockImplementation(() => new Promise(() => {}));
    const result = apiClient.getSimulation(simulation.id);
    expect(http.get).not.toHaveBeenCalled();
    expect(await result).toEqual(simulation);
  });
  it("still refreshes an unfinished server run", async () => {
    lsSaveSimulations([{ ...simulation, status: "running" }]);
    http.get.mockResolvedValue({ data: simulation });
    expect(await apiClient.getSimulation(simulation.id)).toEqual(simulation);
    expect(http.get).toHaveBeenCalledWith("/simulations/" + simulation.id);
  });
});

