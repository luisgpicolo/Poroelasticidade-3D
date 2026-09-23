import axios, { type AxiosInstance, type AxiosError } from "axios";
import type {
  Simulation,
  SimulationCreate,
  SimulationUpdate,
} from "@/types/simulation";
import type { SurrogateModel, SensitivityResult } from "@/types/analytics";
import { resolveMesh, readRecipe, canReplay, replayResult, meshCacheKey, MESH_CACHE_SCHEMA, type MeshPayload } from "@/lib/mesh-store";
import { ensureBoundaryConditions } from "@/lib/boundary-conditions";
import { normalizeBackendSimulation } from "@/lib/backend-simulation";
import { DEFAULT_GEOMETRY_TYPE } from "@/lib/geometry-type";
import { readAppSettings } from './app-settings';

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

function lsAvailable(): boolean {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    return false;
  }
}

/**
 * Grava uma simulação no `localStorage` e DIZ se conseguiu.
 *
 * Engolir o erro de cota aqui era o defeito mais grave desta camada: a
 * gravação falhava, a chamada parecia ter dado certo, e só muito depois — na
 * tela do visualizador — aparecia o sintoma. Uma falha de gravação silenciosa
 * é indistinguível de sucesso, e é exatamente disso que nasce "rodei a
 * simulação e apareceu um cubo".
 *
 * O veredito volta como retorno (para quem quiser mostrar na interface) e vai
 * ao console com a razão. Regra do projeto: nunca silêncio com cara de sucesso.
 */
function lsSaveSimulation(sim: Simulation): boolean {
  if (!lsAvailable()) return false;
  try {
    const entry: LsEntry<Simulation> = { data: sim, ts: Date.now() };
    localStorage.setItem(LS_PREFIX + sim.id, JSON.stringify(entry));
    // Track ID in the list
    const ids: string[] = JSON.parse(localStorage.getItem(LS_LIST_KEY) ?? "[]");
    if (!ids.includes(sim.id)) {
      ids.push(sim.id);
      localStorage.setItem(LS_LIST_KEY, JSON.stringify(ids));
    }
    return true;
  } catch (err) {
    console.warn(
      `[api-client] Could not save simulation ${sim.id} in the browser ` +
        `(storage quota may be exhausted): ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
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
    return normalizeBackendSimulation(sim) ?? sim;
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
 * Save multiple simulations at once. Devolve os ids que NÃO couberam — quem
 * chamar decide se mostra; o que não pode acontecer é a falha desaparecer.
 */
export function lsSaveSimulations(sims: Simulation[]): string[] {
  const failed: string[] = [];
  for (const s of sims) if (!lsSaveSimulation(s)) failed.push(s.id);
  return failed;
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
  if (typeof window !== 'undefined') {
    let mode: string | null = null;
    try { mode = localStorage.getItem('poro3d_deployment_mode'); } catch { return null; }
    if (mode === 'cloud' || mode === null) return null;
    if (mode === 'local') {
      const settings = readAppSettings();
      return (settings.wsUrl || settings.apiUrl.replace(/^http/, 'ws')).replace(/\/+$/, '');
    }
    if (mode === 'tunnel') return WS_URL || (process.env.NEXT_PUBLIC_BACKEND_URL || '').replace(/^http/, 'ws') || null;
  }
  if (WS_URL) return WS_URL;

  // Derive from API URL — only if explicitly configured
  if (BASE_URL) {
    return BASE_URL.replace(/^http/, "ws");
  }

  // No explicit backend URL configured — return null so callers
  // fall back to HTTP polling or skip WebSocket entirely.
  return null;
}

/**
 * Erro de API com o status HTTP preservado.
 *
 * O interceptor normaliza a mensagem (usa `detail` do backend quando existe) e
 * esta forma mantém o que o chamador precisa para decidir.
 */
export type ApiError = Error & { status?: number };

function apiError(message: string, status?: number): ApiError {
  return Object.assign(new Error(message), { status });
}

/** Status HTTP de um erro, venha ele do axios cru ou do interceptor. */
function errorStatus(error: unknown): number | undefined {
  if (axios.isAxiosError(error)) return error.response?.status;
  const status = (error as ApiError | null)?.status;
  return typeof status === "number" ? status : undefined;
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
          config.baseURL = `${readAppSettings().apiUrl.replace(/\/+$/, '')}/api/v1`;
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

      // O CÓDIGO segue junto com a mensagem. Rejeitar com um `Error` nu apagava
      // a resposta inteira: `axios.isAxiosError` passava a ser falso para quem
      // chamasse, e quem decide pelo status (deleteSimulation distingue "o
      // servidor nunca teve isso" de "o servidor recusou") ficava sem nenhum
      // status para ler — uma recusa 409 era tratada como sucesso silencioso.
      return Promise.reject(apiError(message, error.response?.status));
    }
  );

  return client;
}

const http = createAxiosClient();

/**
 * O que o servidor sabe, sobre o que o navegador guardou.
 *
 * Desde que `GET /api/v1/simulations/{id}` passou a responder por execuções que
 * o backend FEniCSx possui, a resposta do servidor deixou de ser sempre a mais
 * rica: ela traz o estado e os parâmetros com que o worker resolveu, mas não a
 * forma estrutural do reservatório nem as condições de contorno que só a página
 * do solver montou. Substituir o registro do navegador pelo do servidor apagaria
 * isso. O servidor decide onde os dois falam da mesma coisa; o que só o
 * navegador tem continua ali.
 */
function mergeSimulation(cached: Simulation | null, fresh: Simulation): Simulation {
  if (!cached) return fresh;
  const merged: Simulation = { ...cached, ...fresh };
  const geometry = { ...cached.geometry_parameters, ...fresh.geometry_parameters };
  const material = { ...cached.material_properties, ...fresh.material_properties };
  const solver = { ...cached.solver_settings, ...fresh.solver_settings };
  if (Object.keys(geometry).length) merged.geometry_parameters = geometry;
  if (Object.keys(material).length) merged.material_properties = material;
  if (Object.keys(solver).length) merged.solver_settings = solver;
  merged.boundary_conditions = fresh.boundary_conditions ?? cached.boundary_conditions;
  merged.geometry_type = fresh.geometry_type ?? cached.geometry_type;
  return merged;
}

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
      let raw: unknown[] = [];
      if (Array.isArray(data)) raw = data;
      else if (data && typeof data === "object" && "items" in data) raw = data.items;

      // Normalize again on the client. The Next route already does it for what
      // it serves, but a record saved by an OLDER build is still in this
      // browser's `localStorage` for 24 h — and those are exactly the ones
      // without `geometry_type` or `solver_settings` that crashed the
      // dashboard and the result page.
      const sims: Simulation[] = [];
      for (const item of raw) {
        const simulation = normalizeBackendSimulation(item);
        if (simulation) sims.push(simulation);
      }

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
    const cached = lsLoadSimulation(id);
    // Browser runs are created and completed locally. Waiting for a server
    // that never owned them can leave the viewer loading for the full timeout.
    // `cached.solver_settings` is OPTIONAL: a run listed from the FEniCSx
    // backend carries none, and reading `.solver_type` through it threw
    // "Cannot read properties of undefined" — the crash that made
    // /simulations/<fem-id> fail on a direct URL, a reload or a new tab.
    if (cached?.status === "completed" && id.startsWith("fem-") &&
        cached.solver_settings?.solver_type === "analytical_terzaghi") return cached;

    try {
      const { data } = await http.get<Simulation>(`/simulations/${id}`);
      const simulation = mergeSimulation(cached, normalizeBackendSimulation(data) ?? data);
      // Persist to localStorage for future page refreshes
      lsSaveSimulation(simulation);
      return simulation;
    } catch (err) {
      // If API returned 404 or failed, fall back to localStorage
      if (cached) return cached;
      throw err;
    }
  },

  /**
   * NEW-2 — `boundary_conditions` deixou de ser opcional no contrato de
   * criação (`POST /api/v1/simulations/` do FastAPI passou a listá-la em
   * `loc: ["body","boundary_conditions"]` quando falta). Este é o único ponto
   * do frontend que cria uma simulação, então é aqui que a garantia mora: o
   * corpo sai SEMPRE com condições de contorno utilizáveis, mesmo que quem
   * chamou não as tenha montado. Não dependemos do padrão do servidor.
   */
  createSimulation: async (payload: SimulationCreate): Promise<Simulation> => {
    const body: SimulationCreate = {
      ...payload,
      geometry_type: payload.geometry_type || DEFAULT_GEOMETRY_TYPE,
      boundary_conditions: ensureBoundaryConditions(
        payload.boundary_conditions,
        (payload.solver_settings as { load_magnitude?: number } | undefined)?.load_magnitude,
      ),
    };
    const { data } = await http.post<Simulation>("/simulations", body);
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

  /**
   * Remove uma simulação do servidor E do navegador.
   *
   * Execuções `fem-*` nascem no navegador e nunca existiram no servidor: o
   * DELETE delas volta 404 (ou 422, porque a rota do backend valida UUID).
   * Tratar isso como falha era o defeito — a cópia do `localStorage` É a
   * execução, e apagá-la conclui a exclusão. Qualquer OUTRA falha é
   * propagada com motivo: linha que continua na lista sem explicação é
   * indistinguível de botão quebrado.
   */
  deleteSimulation: async (id: string): Promise<void> => {
    try {
      await http.delete(`/simulations/${id}`);
    } catch (err) {
      const status = errorStatus(err);
      // 404/422: o servidor não tem (ou não reconhece) este id.
      const serverDoesNotHaveIt = status === 404 || status === 422;
      // Sem resposta = API inalcançável. Para uma execução do navegador isso
      // não impede a exclusão; para uma do servidor, impede.
      const browserRun = id.startsWith("fem-");
      if (!serverDoesNotHaveIt && !(browserRun && status === undefined)) {
        // O interceptor já trocou a mensagem pelo `detail` do servidor quando
        // ele existe; o axios cru ainda o traz dentro da resposta.
        const detail = axios.isAxiosError(err)
          ? (err.response?.data as { detail?: string } | undefined)?.detail
          : err instanceof Error
            ? err.message
            : undefined;
        throw new Error(
          status === undefined
            ? "Could not reach the API to delete this simulation. Check the backend connection and try again."
            : `The API refused to delete this simulation (HTTP ${status}${detail ? `: ${detail}` : ""}).`,
        );
      }
    }
    lsRemoveSimulation(id);
    // A malha e as sondas desta execução pesam megabytes; deixá-las para trás
    // consome a cota do navegador por um resultado que não existe mais.
    try {
      localStorage.removeItem(meshCacheKey(id));
      localStorage.removeItem(`poro3d_probes_${id}`);
    } catch { /* Storage is optional. */ }
  },

  runSimulation: async (id: string): Promise<{ task_id: string }> => {
    const { data } = await http.post<{ task_id: string }>(
      `/simulations/${id}/run`
    );
    return data;
  },

  // ── Mesh / Results ─────────────────────────────────────────────────
  /**
   * Malha da simulação, pela ordem que preserva a geometria real:
   * cache do navegador → regeneração determinística → rota de API.
   *
   * A ordem e os critérios vivem em `@/lib/mesh-store` (`resolveMesh`), que
   * também recusa o bloco 1×1×1 que a rota fabrica quando o store dela está
   * vazio — o cubo no lugar do reservatório. Sem malha desta simulação, isto
   * REJEITA com o motivo; o palco já sabe desenhar essa falha (`FieldStage`).
   */
  getSimulationMesh: async (id: string): Promise<MeshPayload> => {
    const { mesh } = await resolveMesh(id, async (simId) => {
      const { data } = await http.get<MeshPayload>(`/simulations/${simId}/mesh`);
      return data;
    });
    return mesh;
  },

  getSimulationProbes: async (id: string) => {
    const recipe=readRecipe(id);
    if(recipe && canReplay(recipe)) {
      try {
        const cached=JSON.parse(localStorage.getItem("poro3d_probes_"+id) ?? "null");
        if(cached?._schema===MESH_CACHE_SCHEMA && cached.probe_lines?.length) return cached;
      } catch { /* A damaged cache cannot replace a calculated result. */ }
      return (await replayResult(recipe)).probes;
    }
    const { data } = await http.get(`/simulations/${id}/probes`);
    return data;
  },

  // `getSimulationResults` foi removido: chamava `/simulations/{id}/results`,
  // rota que o servidor Next não publica (404 garantido), e nenhum componente
  // a usava. Resultados chegam por `getSimulationMesh`/`getSimulationProbes`.

  // ── Surrogate Models ──────────────────────────────────────────────
  getSurrogateModels: async (): Promise<SurrogateModel[]> => {
    const { data } = await http.get<SurrogateModel[]>("/surrogate-models");
    return data;
  },

  trainSurrogateModel: async (config: {
    model_type: string;
    training_data_source: string;
  }): Promise<{ status?: string; message?: string; id?: string }> => {
    const { data } = await http.post<{ status?: string; message?: string; id?: string }>(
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
    let mode: string | null = null;
    try { mode = localStorage.getItem("poro3d_deployment_mode"); } catch { /* Storage is optional. */ }
    if (mode === "local") return readAppSettings().apiUrl.replace(/\/+$/, '');
    if (mode === "tunnel") return process.env.NEXT_PUBLIC_BACKEND_URL || "";
    // Cloud means the same-origin hosted analytical solver. An
    // environment URL may be stale or offline; it must never override this mode.
    return "";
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

  /**
   * Pede a parada de uma execução.
   *
   * O identificador vai na QUERY STRING porque é assim que o FastAPI expõe a
   * rota (`stop_solver(sim_id: str = "")`). Mandá-lo no corpo JSON fazia o
   * backend responder 400 e o worker seguir rodando.
   */
  async stop(simId: string, baseUrl?: string): Promise<Response> {
    const base = baseUrl ?? this.getBaseUrl();
    return this.fetch(
      `${base}/api/v1/solver/stop?sim_id=${encodeURIComponent(simId)}`,
      { method: "POST" },
    );
  },
};
