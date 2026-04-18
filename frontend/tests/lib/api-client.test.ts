import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock axios before importing the module
vi.mock("axios", () => {
  const mockAxiosInstance = {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
  };

  return {
    default: {
      create: vi.fn(() => mockAxiosInstance),
    },
    __mockInstance: mockAxiosInstance,
  };
});

// Import after mocking
import { apiClient } from "@/lib/api-client";
import axios from "axios";

// Get the mock instance
const mockHttp = (axios as any).__mockInstance;

describe("apiClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getHealth", () => {
    it("calls GET /health", async () => {
      const mockResponse = { data: { status: "ok", version: "0.1.0" } };
      mockHttp.get.mockResolvedValueOnce(mockResponse);

      const result = await apiClient.getHealth();
      expect(mockHttp.get).toHaveBeenCalledWith("/health");
      expect(result.status).toBe("ok");
    });
  });

  describe("getSimulations", () => {
    it("calls GET /simulations", async () => {
      const simulations = [
        { id: "1", name: "Sim 1", status: "completed" },
        { id: "2", name: "Sim 2", status: "running" },
      ];
      mockHttp.get.mockResolvedValueOnce({ data: simulations });

      const result = await apiClient.getSimulations();
      expect(mockHttp.get).toHaveBeenCalledWith("/simulations");
      expect(result).toHaveLength(2);
      expect(result[0].name).toBe("Sim 1");
    });
  });

  describe("getSimulation", () => {
    it("calls GET /simulations/:id", async () => {
      const sim = { id: "abc", name: "Test", status: "completed" };
      mockHttp.get.mockResolvedValueOnce({ data: sim });

      const result = await apiClient.getSimulation("abc");
      expect(mockHttp.get).toHaveBeenCalledWith("/simulations/abc");
      expect(result.id).toBe("abc");
    });
  });

  describe("createSimulation", () => {
    it("calls POST /simulations with payload", async () => {
      const payload = {
        name: "New Sim",
        geometry_type: "box",
        material_properties: {
          young_modulus: 14.4e9,
          poisson_ratio: 0.2,
          permeability: 1.9e-13,
          biot_coefficient: 0.79,
          porosity: 0.19,
          fluid_viscosity: 1e-3,
        },
        solver_settings: {
          time_steps: 24,
          total_time: 86400,
          convergence_tolerance: 1e-6,
        },
      };
      const response = { id: "new-id", ...payload, status: "pending" };
      mockHttp.post.mockResolvedValueOnce({ data: response });

      const result = await apiClient.createSimulation(payload as any);
      expect(mockHttp.post).toHaveBeenCalledWith("/simulations", payload);
      expect(result.id).toBe("new-id");
    });
  });

  describe("updateSimulation", () => {
    it("calls PATCH /simulations/:id with payload", async () => {
      const payload = { name: "Updated Sim" };
      const response = { id: "abc", name: "Updated Sim", status: "pending" };
      mockHttp.patch.mockResolvedValueOnce({ data: response });

      const result = await apiClient.updateSimulation("abc", payload as any);
      expect(mockHttp.patch).toHaveBeenCalledWith("/simulations/abc", payload);
      expect(result.name).toBe("Updated Sim");
    });
  });

  describe("deleteSimulation", () => {
    it("calls DELETE /simulations/:id", async () => {
      mockHttp.delete.mockResolvedValueOnce({ data: null });

      await apiClient.deleteSimulation("abc");
      expect(mockHttp.delete).toHaveBeenCalledWith("/simulations/abc");
    });
  });

  describe("runSimulation", () => {
    it("calls POST /simulations/:id/run", async () => {
      const response = { task_id: "task-123" };
      mockHttp.post.mockResolvedValueOnce({ data: response });

      const result = await apiClient.runSimulation("abc");
      expect(mockHttp.post).toHaveBeenCalledWith("/simulations/abc/run");
      expect(result.task_id).toBe("task-123");
    });
  });

  describe("getSimulationMesh", () => {
    it("calls GET /simulations/:id/mesh", async () => {
      const meshData = {
        vertices: [0, 0, 0, 1, 0, 0],
        cells: [3, 0, 1, 2],
        time_steps: [0],
        fields: { pressure: [[0, 0.5]] },
      };
      mockHttp.get.mockResolvedValueOnce({ data: meshData });

      const result = await apiClient.getSimulationMesh("abc");
      expect(mockHttp.get).toHaveBeenCalledWith("/simulations/abc/mesh");
      expect(result.vertices).toHaveLength(6);
    });
  });

  describe("getSimulationProbes", () => {
    it("calls GET /simulations/:id/probes", async () => {
      const probeData = { probe_lines: [] };
      mockHttp.get.mockResolvedValueOnce({ data: probeData });

      const result = await apiClient.getSimulationProbes("abc");
      expect(mockHttp.get).toHaveBeenCalledWith("/simulations/abc/probes");
    });
  });

  describe("getSimulationResults", () => {
    it("calls GET /simulations/:id/results", async () => {
      const results = { steps: [] };
      mockHttp.get.mockResolvedValueOnce({ data: results });

      const result = await apiClient.getSimulationResults("abc");
      expect(mockHttp.get).toHaveBeenCalledWith("/simulations/abc/results", {
        params: {},
      });
    });

    it("passes timestep parameter when provided", async () => {
      const results = { step: 5 };
      mockHttp.get.mockResolvedValueOnce({ data: results });

      await apiClient.getSimulationResults("abc", 5);
      expect(mockHttp.get).toHaveBeenCalledWith("/simulations/abc/results", {
        params: { timestep: 5 },
      });
    });
  });

  describe("getSurrogateModels", () => {
    it("calls GET /surrogate-models", async () => {
      mockHttp.get.mockResolvedValueOnce({ data: [] });

      const result = await apiClient.getSurrogateModels();
      expect(mockHttp.get).toHaveBeenCalledWith("/surrogate-models");
      expect(result).toEqual([]);
    });
  });

  describe("trainSurrogateModel", () => {
    it("calls POST /surrogate-models/train", async () => {
      const config = {
        model_type: "fno",
        training_data_source: "simulation-abc",
      };
      const response = { id: "model-1", name: "FNO Model" };
      mockHttp.post.mockResolvedValueOnce({ data: response });

      const result = await apiClient.trainSurrogateModel(config);
      expect(mockHttp.post).toHaveBeenCalledWith(
        "/surrogate-models/train",
        config
      );
      expect(result.id).toBe("model-1");
    });
  });

  describe("getSensitivityAnalysis", () => {
    it("calls GET /surrogate-models/:id/sensitivity", async () => {
      const sensitivity = { parameters: [], indices: [] };
      mockHttp.get.mockResolvedValueOnce({ data: sensitivity });

      const result = await apiClient.getSensitivityAnalysis("model-1");
      expect(mockHttp.get).toHaveBeenCalledWith(
        "/surrogate-models/model-1/sensitivity"
      );
    });
  });

  describe("error handling", () => {
    it("rejects with Error on network failure", async () => {
      mockHttp.get.mockRejectedValueOnce(new Error("Network Error"));

      await expect(apiClient.getHealth()).rejects.toThrow("Network Error");
    });
  });
});
