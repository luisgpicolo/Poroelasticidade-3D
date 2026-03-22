import axios, { type AxiosInstance, type AxiosError } from "axios";
import type {
  Simulation,
  SimulationCreate,
  SimulationUpdate,
} from "@/types/simulation";
import type { SurrogateModel, SensitivityResult } from "@/types/analytics";

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "";
const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "";

/**
 * Returns the WebSocket base URL.
 * If NEXT_PUBLIC_WS_URL is set, uses that directly.
 * Otherwise auto-derives from NEXT_PUBLIC_API_URL or window.location.
 */
export function getWsUrl(): string {
  if (WS_URL) return WS_URL;

  // Derive from API URL
  if (BASE_URL) {
    return BASE_URL.replace(/^http/, "ws");
  }

  // Derive from current page location (client-side only)
  if (typeof window !== "undefined") {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}`;
  }

  return "ws://localhost:8000";
}

function createAxiosClient(): AxiosInstance {
  const client = axios.create({
    baseURL: `${BASE_URL}/api/v1`,
    headers: { "Content-Type": "application/json" },
    timeout: 30_000,
  });

  // Request interceptor — attach auth token if available
  client.interceptors.request.use((config) => {
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("auth_token");
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }
    return config;
  });

  // Response interceptor — normalize errors
  client.interceptors.response.use(
    (response) => response,
    (error: AxiosError<{ detail?: string }>) => {
      const message =
        error.response?.data?.detail ??
        error.message ??
        "An unexpected error occurred";

      // Handle 401 — clear token and redirect
      if (error.response?.status === 401 && typeof window !== "undefined") {
        localStorage.removeItem("auth_token");
      }

      return Promise.reject(new Error(message));
    }
  );

  return client;
}

const http = createAxiosClient();

/** Typed API client for the Poroelasticidade 3D backend */
export const apiClient = {
  // ── Health ──────────────────────────────────────────────────────────
  getHealth: async () => {
    const { data } = await http.get<{ status: string; version: string; uptime?: number }>(
      "/health"
    );
    return data;
  },

  // ── Simulations ────────────────────────────────────────────────────
  getSimulations: async (): Promise<Simulation[]> => {
    const { data } = await http.get<Simulation[]>("/simulations");
    return data;
  },

  getSimulation: async (id: string): Promise<Simulation> => {
    const { data } = await http.get<Simulation>(`/simulations/${id}`);
    return data;
  },

  createSimulation: async (payload: SimulationCreate): Promise<Simulation> => {
    const { data } = await http.post<Simulation>("/simulations", payload);
    return data;
  },

  updateSimulation: async (
    id: string,
    payload: SimulationUpdate
  ): Promise<Simulation> => {
    const { data } = await http.patch<Simulation>(
      `/simulations/${id}`,
      payload
    );
    return data;
  },

  deleteSimulation: async (id: string): Promise<void> => {
    await http.delete(`/simulations/${id}`);
  },

  runSimulation: async (id: string): Promise<{ task_id: string }> => {
    const { data } = await http.post<{ task_id: string }>(
      `/simulations/${id}/run`
    );
    return data;
  },

  // ── Mesh / Results ─────────────────────────────────────────────────
  getSimulationMesh: async (
    id: string
  ): Promise<{
    vertices: number[];
    cells: number[];
    time_steps: number[];
    fields: Record<string, number[][]>;
  }> => {
    const { data } = await http.get(`/simulations/${id}/mesh`);
    return data;
  },

  getSimulationProbes: async (id: string) => {
    const { data } = await http.get(`/simulations/${id}/probes`);
    return data;
  },

  getSimulationResults: async (
    id: string,
    timestep?: number
  ): Promise<Record<string, unknown>> => {
    const params = timestep !== undefined ? { timestep } : {};
    const { data } = await http.get(`/simulations/${id}/results`, { params });
    return data;
  },

  // ── Surrogate Models ──────────────────────────────────────────────
  getSurrogateModels: async (): Promise<SurrogateModel[]> => {
    const { data } = await http.get<SurrogateModel[]>("/surrogate-models");
    return data;
  },

  trainSurrogateModel: async (config: {
    model_type: string;
    training_data_source: string;
  }): Promise<SurrogateModel> => {
    const { data } = await http.post<SurrogateModel>(
      "/surrogate-models/train",
      config
    );
    return data;
  },

  getSensitivityAnalysis: async (
    modelId: string
  ): Promise<SensitivityResult> => {
    const { data } = await http.get<SensitivityResult>(
      `/surrogate-models/${modelId}/sensitivity`
    );
    return data;
  },
};
