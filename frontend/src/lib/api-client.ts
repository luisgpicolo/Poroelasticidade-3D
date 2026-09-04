import axios, { type AxiosInstance, type AxiosError } from "axios";
import type {
  Simulation,
  SimulationCreate,
  SimulationUpdate,
} from "@/types/simulation";
import type { SurrogateModel, SensitivityResult } from "@/types/analytics";

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "";
const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "";

/* ── localStorage persistence layer ─────────────────────────────────────
 * On Vercel serverless each API route runs in an isolated process, so the
 * in-memory Map store written by POST is NOT available to GET.  We persist
 * simulation objects in localStorage (client-side) as a reliable fallback.
 * Keys are prefixed with `poro3d_` and entries expire after 24 h.
 * ────────────────────────────────────────────────────────────────────── */

const LS_PREFIX = "poro3d_sim_";
const LS_LIST_KEY = "poro3d_sim_ids";
const LS_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface LsEntry<T> {
  data: T;
  ts: number; // Date.now() when saved
}

/** Mesh payload shape returned by getSimulationMesh / the mesh API route. */
interface MeshPayload {
  vertices: number[];
  cells: number[];
  edges?: number[];
  time_steps: number[];
  fields: Record<string, number[][]>;
}

function lsAvailable(): boolean {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    return false;
  }
}

/** Save a simulation to localStorage */
function lsSaveSimulation(sim: Simulation): void {
  if (!lsAvailable()) return;
  try {
    const entry: LsEntry<Simulation> = { data: sim, ts: Date.now() };
    localStorage.setItem(LS_PREFIX + sim.id, JSON.stringify(entry));
    // Track ID in the list
    const ids: string[] = JSON.parse(localStorage.getItem(LS_LIST_KEY) ?? "[]");
    if (!ids.includes(sim.id)) {
      ids.push(sim.id);
      localStorage.setItem(LS_LIST_KEY, JSON.stringify(ids));
    }
  } catch {
    // quota exceeded or other — silently ignore
  }
}

/** Load a simulation from localStorage (returns null if missing/expired) */
function lsLoadSimulation(id: string): Simulation | null {
  if (!lsAvailable()) return null;
  try {
    const raw = localStorage.getItem(LS_PREFIX + id);
    if (!raw) return null;
    const parsed = JSON.parse(raw);

    // Support both formats:
    // 1. Wrapped: { data: Simulation, ts: number }  (saved by lsSaveSimulation)
    // 2. Direct:  { id, name, ..., _savedAt }        (saved by solver page)
    let sim: Simulation;
    let savedAt: number;

    if (parsed.data && parsed.ts) {
      // Wrapped format
      sim = parsed.data;
      savedAt = parsed.ts;
    } else if (parsed.id) {
      // Direct format (from solver)
      savedAt = parsed._savedAt ?? 0;
      sim = parsed;
    } else {
      return null;
    }

    if (Date.now() - savedAt > LS_TTL_MS) {
      localStorage.removeItem(LS_PREFIX + id);
      return null;
    }
    return sim;
  } catch {
    return null;
  }
}

/** Load all non-expired simulations from localStorage */
function lsLoadAllSimulations(): Simulation[] {
  if (!lsAvailable()) return [];
  try {
    const ids: string[] = JSON.parse(localStorage.getItem(LS_LIST_KEY) ?? "[]");
    const result: Simulation[] = [];
    const validIds: string[] = [];
    for (const id of ids) {
      const sim = lsLoadSimulation(id);
      if (sim) {
        result.push(sim);
        validIds.push(id);
      }
    }
    // Prune expired IDs
    if (validIds.length !== ids.length) {
      localStorage.setItem(LS_LIST_KEY, JSON.stringify(validIds));
    }
    return result;
  } catch {
    return [];
  }
}

/** Remove a simulation from localStorage */
function lsRemoveSimulation(id: string): void {
  if (!lsAvailable()) return;
  try {
    localStorage.removeItem(LS_PREFIX + id);
    const ids: string[] = JSON.parse(localStorage.getItem(LS_LIST_KEY) ?? "[]");
    const filtered = ids.filter((i) => i !== id);
    localStorage.setItem(LS_LIST_KEY, JSON.stringify(filtered));
  } catch {
    // ignore
  }
}

/**
 * Uma entrada de cache de malha só é aproveitável se trouxer TUDO que o viewer
 * vai indexar — não só `vertices`.
 *
 * O que está no `localStorage` é JSON de origem desconhecida: pode ter sido
 * escrito por uma versão anterior do solver, ou truncado por uma escrita que
 * estourou a cota (as gravações engolem o erro em silêncio). Uma entrada com
 * `vertices` mas sem `fields` passava na validação antiga, chegava até
 * `SimulationMesh` e lançava `TypeError` ao indexar `fields[activeField]`
 * dentro do `<Canvas>` do layout raiz — derrubando o app inteiro.
 *
 * A checagem aqui é estrutural, sobre `unknown`: é a fronteira de
 * desserialização. A checagem equivalente sobre um `MeshData` já tipado vive
 * em `isRenderableMesh` (`@/hooks/use-stage-mesh`), que guarda a fronteira do
 * palco — a malha também chega pela rota de API, que não passa por aqui.
 */
function isUsableMeshPayload(md: unknown): boolean {
  if (!md || typeof md !== "object") return false;
  const m = md as Record<string, unknown>;
  if (!Array.isArray(m.vertices) || m.vertices.length === 0) return false;
  if (!Array.isArray(m.cells) || m.cells.length === 0) return false;
  if (!m.fields || typeof m.fields !== "object" || Array.isArray(m.fields)) return false;
  // Pelo menos um campo com pelo menos um passo de tempo: é o que o viewer
  // indexa para colorir a superfície.
  return Object.values(m.fields as Record<string, unknown>).some(
    (steps) => Array.isArray(steps) && steps.length > 0 && Array.isArray(steps[0]),
  );
}

/** Load the client-computed mesh saved by the solver page (or null). */
function lsLoadMesh(id: string): MeshPayload | null {
  if (!lsAvailable()) return null;
  try {
    const raw = localStorage.getItem(`poro3d_mesh_${id}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const md = (parsed.data ?? parsed) as MeshPayload & { _savedAt?: number };
    // Entrada malformada/truncada: cai fora do cache e deixa a rota de API
    // responder. Não apagamos nada aqui — deletar dado do usuário é outra
    // tarefa; devolver `null` já impede o app de quebrar.
    if (!isUsableMeshPayload(md)) return null;
    const savedAt = (parsed._savedAt ?? md._savedAt ?? 0) as number;
    if (savedAt && Date.now() - savedAt > LS_TTL_MS) {
      localStorage.removeItem(`poro3d_mesh_${id}`);
      return null;
    }
    return md;
  } catch {
    return null;
  }
}

/** Save multiple simulations at once */
export function lsSaveSimulations(sims: Simulation[]): void {
  for (const s of sims) lsSaveSimulation(s);
}

export { lsLoadSimulation, lsLoadAllSimulations, lsRemoveSimulation };

/**
 * Returns the WebSocket base URL, or null if no WS backend is configured.
 * If NEXT_PUBLIC_WS_URL is set, uses that directly.
 * Otherwise auto-derives from NEXT_PUBLIC_API_URL.
 * Returns null when no explicit WS/API URL is configured (e.g. on Vercel
 * with no backend), so callers can gracefully skip WebSocket connections.
 */
export function getWsUrl(): string | null {
  if (WS_URL) return WS_URL;

  // Derive from API URL — only if explicitly configured
  if (BASE_URL) {
    return BASE_URL.replace(/^http/, "ws");
  }

  // No explicit backend URL configured — return null so callers
  // fall back to HTTP polling or skip WebSocket entirely.
  return null;
}

function createAxiosClient(): AxiosInstance {
  const client = axios.create({
    baseURL: `${BASE_URL}/api/v1`,
    headers: { "Content-Type": "application/json" },
    timeout: 30_000,
  });

  // Request interceptor — attach auth token + route to backend in local mode
  client.interceptors.request.use((config) => {
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("auth_token");
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }

      // In local mode, route ONLY solver-related requests to the Docker backend.
      // Simulation/mesh/probes routes stay on the Next.js frontend API.
      const mode = localStorage.getItem("poro3d_deployment_mode");
      if (mode === "local" && config.url) {
        const solverPaths = ["/solver/", "/health"];
        const isSolverRoute = solverPaths.some((p) => config.url!.includes(p));
        if (isSolverRoute) {
          config.baseURL = "http://localhost:8000/api/v1";
        }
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
    try {
      const { data } = await http.get<
        Simulation[] | { items: Simulation[]; total: number }
      >("/simulations");
      // The backend returns a paginated wrapper { items, total, offset, limit }.
      // Unwrap it so the rest of the frontend receives a plain array.
      let sims: Simulation[] = [];
      if (Array.isArray(data)) sims = data;
      else if (data && typeof data === "object" && "items" in data) sims = data.items;

      // Merge with localStorage entries (in case serverless lost some)
      const lsSims = lsLoadAllSimulations();
      const apiIds = new Set(sims.map((s) => s.id));
      for (const ls of lsSims) {
        if (!apiIds.has(ls.id)) sims.push(ls);
      }

      // Persist API results to localStorage for future resilience
      for (const s of sims) lsSaveSimulation(s);

      return sims;
    } catch {
      // API completely unavailable — return localStorage data
      const lsSims = lsLoadAllSimulations();
      if (lsSims.length > 0) return lsSims;
      throw new Error("Failed to load simulations");
    }
  },

  getSimulation: async (id: string): Promise<Simulation> => {
    // Check localStorage first — avoids Vercel serverless cold-start 404s
    const cached = lsLoadSimulation(id);

    try {
      const { data } = await http.get<Simulation>(`/simulations/${id}`);
      // Persist to localStorage for future page refreshes
      lsSaveSimulation(data);
      return data;
    } catch (err) {
      // If API returned 404 or failed, fall back to localStorage
      if (cached) return cached;
      throw err;
    }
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
    lsRemoveSimulation(id);
  },

  runSimulation: async (id: string): Promise<{ task_id: string }> => {
    const { data } = await http.post<{ task_id: string }>(
      `/simulations/${id}/run`
    );
    return data;
  },

  // ── Mesh / Results ─────────────────────────────────────────────────
  getSimulationMesh: async (id: string): Promise<MeshPayload> => {
    // Prefer the client-computed mesh saved by the solver page: it has the
    // correct geometry, elements and edges. The Next.js route falls back to a
    // 1x1x1 cube when its in-memory store is empty (common on Vercel
    // serverless), so hitting it first would show the wrong geometry.
    const cached = lsLoadMesh(id);
    if (cached) return cached;
    const { data } = await http.get<MeshPayload>(`/simulations/${id}/mesh`);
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

/* ── Solver client (fetch-based, for solver/page.tsx) ──────────────────── */

export const solverClient = {
  /** Returns the base URL for solver API calls based on deployment mode */
  getBaseUrl(): string {
    if (typeof window === "undefined") return "";
    const mode = localStorage.getItem("poro3d_deployment_mode");
    if (mode === "local") return "http://localhost:8000";
    if (mode === "tunnel") return process.env.NEXT_PUBLIC_BACKEND_URL || "";
    return process.env.NEXT_PUBLIC_BACKEND_URL || "";
  },

  /** Fetch wrapper that adds ngrok-skip-browser-warning header and auth token */
  fetch(url: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    headers.set("ngrok-skip-browser-warning", "true");
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("auth_token");
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
    }
    return fetch(url, { ...init, headers });
  },

  /** Start a solver run */
  async run(config: Record<string, unknown>): Promise<Response> {
    return this.fetch(`${this.getBaseUrl()}/api/v1/solver/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(config),
    });
  },

  /** Get simulation status */
  async status(simId: string): Promise<Response> {
    return this.fetch(`${this.getBaseUrl()}/api/v1/solver/status/${simId}`);
  },

  /** Get simulation results */
  async results(simId: string): Promise<Response> {
    return this.fetch(`${this.getBaseUrl()}/api/v1/solver/results/${simId}`);
  },

  /** Stop the current solver run */
  async stop(): Promise<Response> {
    return this.fetch(`${this.getBaseUrl()}/api/v1/solver/stop`, {
      method: "POST",
    });
  },
};
