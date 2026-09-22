"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useDeploymentMode } from "@/components/deployment-mode";
import { ErrorBoundary } from "@/components/error-boundary";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { useSimulationProgress } from "@/hooks/use-simulation-progress";
import { ROCK_TYPES } from "@/lib/rocks-database";
import { FLUID_TYPES } from "@/lib/fluids-database";
import { solverClient } from "@/lib/api-client";
import { runHostedAnalytical } from "@/lib/hosted-analytical-client";
import type { TerzaghiProgress } from "@/lib/terzaghi-solver";
import type { ProgressPayload } from "@/types/websocket";
import type { SimConfig, SimStatus, StatusResponse, SolverResults } from "@/types/solver";
import { ReservoirPreview } from "@/components/ui/reservoir-preview";
import { GuidedTour, GuidedTourReplay } from "@/components/onboarding/guided-tour";
import { clearResultTour, createTutorialConfig, requestResultTour } from "@/lib/tutorial-simulation";
import { readAppSettings } from '@/lib/app-settings';
import { assertValidSimConfig } from '@/lib/simulation-validation';
import { ConfigPanel, ReservoirSelection } from "./config-panel";
import { BcPanel } from "./bc-panel";
import { StatusReadout, formatSolverType } from "./status-readout";
import { ResultsSection } from "./results-section";
import {
  RunControls,
  buildApiConfig,
  persistResultsToLocalStorage,
  type PersistOutcome,
} from "./run-controls";

/**
 * Modo "Nova simulação" da Sala de Controle.
 *
 * A rota não desenha mais cromo próprio (fundo, cabeçalho, contêiner de
 * largura máxima): isso é do `ModeSurface`. Aqui fica o motor da execução —
 * disparo, WebSocket, polling e a rota analítica hospedada — enquanto os cinco
 * componentes irmãos deste diretório desenham configuração, contorno,
 * controles, status e resultados.
 */
/**
 * Linhas de log para o veredito da gravação.
 *
 * Quando tudo coube, não há nada a dizer. Quando não coube, o log diz o que
 * não foi guardado E o que isso significa para o painel — nunca um "[INFO]
 * persistido" genérico por cima de uma gravação que falhou.
 */
function persistenceLogLines(outcome: PersistOutcome): string[] {
  if (!outcome.warning) return [];
  return [`[WARNING] ${outcome.warning}`];
}

export default function SolverPage() {
  const router = useRouter();
  const { mode: deploymentMode, backendUrl, detecting, probingMode, setMode } = useDeploymentMode();
  // `specimen: "none"`: medido a 1440x900, o vidro desta rota cobre 84% da
  // tela em rgba(6,6,8,0.62) com blur(24px), sobrando tiras de 16 a 62px nas
  // bordas. Declarar espectro 3D aqui carregava uma malha inteira e a
  // renderizava a 60fps para produzir um borrao de borda. Esta rota e um
  // formulario de configuracao; o resultado 3D vive em /simulations/[id].
  useStageIntent({ specimen: "none", hud: "minimal", surface: "glass-full" });

  const [config, setConfig] = useState<SimConfig>({
    length: 1.0,
    width: 1.0,
    height: 10.0,
    rockId: "berea-sandstone",
    fluidId: "pure-water",
    elementType: "tet10",
    timeSteps: 50,
    totalTime: 100.0,
    tolerance: 1e-8,
    elementSize: 0.5,
    loadMagnitude: 1e6,
  });

  const [status, setStatus] = useState<SimStatus>("idle");
  useEffect(() => {
    const defaults = readAppSettings();
    setConfig(current => ({ ...current, timeSteps: defaults.defaultTimeSteps, tolerance: Number(defaults.defaultTolerance) }));
  }, []);
  const [progress, setProgress] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [currentStep, setCurrentStep] = useState(0);
  const [totalSteps, setTotalSteps] = useState(0);
  const [solverType, setSolverType] = useState("");
  const [simId, setSimId] = useState<string | null>(null);
  const [results, setResults] = useState<SolverResults | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Veredito da gravação do resultado no navegador. Uma gravação que falha em
  // silêncio produz exatamente o sintoma "rodei e apareceu um cubo": tudo
  // parece ter dado certo e o resultado está errado. Aqui a falha vira estado.
  const [persistence, setPersistence] = useState<PersistOutcome | null>(null);
  const [convergenceHistory, setConvergenceHistory] = useState<
    Array<{ step: number; residual: number }>
  >([]);
  const [logLines, setLogLines] = useState<string[]>([
    "# Poroelastic Solver v1.0",
    "# Waiting for configuration...",
  ]);

  // Modo analítico hospedado — NÃO é um fallback silencioso e NÃO roda no
  // navegador. Vale quando o modo de cálculo escolhido na barra de status é o
  // hospedado (`deploymentMode === "cloud"`): a rota Next
  // /api/v1/solver/analytical resolve a consolidação confinada 1-D de Terzaghi
  // no servidor de aplicação, e a execução é rotulada como analítica em todo
  // lugar que a exibe. Um serviço externo escolhido que não responde produz
  // recusa anunciada (ver deployment-mode.tsx), não substituição tácita.
  const [analyticalMode, setAnalyticalMode] = useState(false);
  const [tutorialPrepared, setTutorialPrepared] = useState(false);
  const analyticalStopRef = useRef(false);
  const hostedAbortRef = useRef<AbortController | null>(null);
  const analyticalActiveRef = useRef(false);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<number>(0);
  // Pin a run to the route selected at start, even if the header changes later.
  const runBackendRef = useRef("");
  const startingRef = useRef(false);
  const tutorialRunRef = useRef(false);
  // Ref para o config mais recente: callbacks de polling veem closures velhas.
  const configRef = useRef(config);
  configRef.current = config;

  const patchConfig = useCallback(
    (patch: Partial<SimConfig>) => setConfig((prev) => ({ ...prev, ...patch })),
    [],
  );
  const markAnalytical = useCallback(() => setAnalyticalMode(true), []);

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
      if (analyticalActiveRef.current) {
        analyticalStopRef.current = true;
        hostedAbortRef.current?.abort();
        if (tutorialRunRef.current) clearResultTour();
      }
    };
  }, []);

  // ── WebSocket-based progress (preferred over polling) ──
  const { connectionState: wsConnectionState, isPolling: wsIsPolling } = useSimulationProgress({
    simulationId: simId,
    enabled: status === "running" && !analyticalMode,
    onProgress: useCallback((data: ProgressPayload) => {
      // Update local state from WebSocket data — keeps UI in sync
      setProgress(data.progress);
      setCurrentStep(data.step);
      setTotalSteps(data.total_steps);
      setElapsed(data.elapsed);

      // Track convergence for live plot
      if (data.convergence_residual !== undefined && data.convergence_residual > 0) {
        setConvergenceHistory((prev) => {
          const next = [...prev, { step: data.step, residual: data.convergence_residual! }];
          return next.slice(-200); // Keep last 200 points
        });
      }

      // Add log line
      if (data.step > 0) {
        setLogLines((prev) => {
          const stepPrefix = `[STEP ${data.step}/${data.total_steps}]`;
          const lastLine = prev[prev.length - 1] || "";
          if (lastLine.startsWith(stepPrefix)) return prev;
          return [
            ...prev,
            `${stepPrefix} t=${(data.time ?? 0).toFixed(4)}s | progress=${(data.progress ?? 0).toFixed(1)}%${
              data.convergence_residual ? ` | residual=${data.convergence_residual.toExponential(2)}` : ""
            }`,
          ];
        });
      }
    }, []),
    onComplete: useCallback((data: ProgressPayload) => {
      // Stop polling if it was active
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
      setStatus("completed");
      setProgress(100);
      setLogLines((prev) => [
        ...prev,
        `[INFO] Simulation completed via WebSocket. Total time: ${(data.elapsed ?? 0).toFixed(1)}s`,
        "[INFO] Loading results...",
      ]);

      if (!simId) return;

      // Try to get results: first from status endpoint (includes _results inline),
      // then fall back to separate results endpoint
      solverClient.fetch(`${runBackendRef.current}/api/v1/solver/status/${simId}`)
        .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
        .then((statusData) => {
          const resultsData: SolverResults | null = statusData._results ?? null;
          if (resultsData) return resultsData;
          // Fallback to results endpoint
          return solverClient.fetch(`${runBackendRef.current}/api/v1/solver/results/${simId}`)
            .then((res) => (res.ok ? res.json() : Promise.reject(res.status)));
        })
        .then((resultsData: SolverResults) => {
          setResults(resultsData);
          setSolverType(resultsData.solver_type ?? "");
          const persisted = persistResultsToLocalStorage(simId, resultsData, config);
          setPersistence(persisted);
          setLogLines((prev) => [
            ...prev,
            `[INFO] Results loaded: ${resultsData.mesh?.time_steps?.length ?? 0} time steps`,
            ...persistenceLogLines(persisted),
            `[INFO] Redirecting to the visualization panel...`,
          ]);
          router.push(`/simulations/${simId}`);
        })
        .catch((err) => {
          setStatus("error");
          setErrorMsg("Computed results could not be retrieved");
          setLogLines((prev) => [
            ...prev,
            `[ERROR] Failed to fetch results: ${err}`,
          ]);
        });
    }, [simId, config, router]),
    onError: useCallback((message: string) => {
      setLogLines((prev) => [...prev, `[WS ERROR] ${message}`]);
    }, []),
  });

  /* ── Poll status ── */
  const startPolling = useCallback((id: string) => {
    if (pollingRef.current) clearInterval(pollingRef.current);

    pollingRef.current = setInterval(async () => {
      try {
        const res = await solverClient.fetch(`${runBackendRef.current}/api/v1/solver/status/${id}`);
        if (!res.ok) {
          // Um poll recusado (429 do limitador de taxa, 5xx do servidor)
          // apenas retornava: a barra de progresso congelava e NADA na tela
          // dizia por quê. O poll continua — o próximo tick pode ter sucesso —,
          // mas a recusa é dita uma vez, com o tempo de espera que o servidor
          // pediu quando ele manda `Retry-After`.
          const retryAfter = Number(res.headers.get("Retry-After"));
          const wait = Number.isFinite(retryAfter) && retryAfter > 0
            ? ` Retry in ${Math.ceil(retryAfter)} s.`
            : "";
          const reason = res.status === 429
            ? `[WARNING] Status polling was rate-limited (HTTP 429).${wait} Progress may lag; the run keeps going.`
            : `[WARNING] Status poll failed (HTTP ${res.status}). Progress may lag; the run keeps going.`;
          setLogLines((prev) => (prev[prev.length - 1] === reason ? prev : [...prev, reason]));
          return;
        }
        const data: StatusResponse = await res.json();

        setProgress(data.progress ?? 0);
        setCurrentStep(data.step ?? 0);
        setTotalSteps(data.total_steps ?? 0);
        if (data.elapsed) setElapsed(data.elapsed);
        if (data.solver_type && data.solver_type !== "unknown") {
          setSolverType(data.solver_type);
        }

        // Update log with step info
        if (data.step && data.step > 0) {
          const solverLabel = formatSolverType(data.solver_type || "").label;
          setLogLines((prev) => {
            const lastLine = prev[prev.length - 1] || "";
            const stepPrefix = `[STEP ${data.step}/${data.total_steps}]`;
            // Avoid duplicate step logs
            if (lastLine.startsWith(stepPrefix)) return prev;
            const newLines = [...prev];
            // First step: add solver type info
            if (data.step === 1 && !prev.some((l) => l.includes("Solver:"))) {
              newLines.push(`[INFO] Solver: ${solverLabel}`);
            }
            newLines.push(
              `${stepPrefix} t=${(data.time ?? 0).toFixed(4)}s | progress=${(data.progress ?? 0).toFixed(1)}%`
            );
            return newLines;
          });
        }

        // Check if completed
        if (data.status === "completed") {
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;
          setStatus("completed");
          setProgress(100);
          setLogLines((prev) => [
            ...prev,
            `[INFO] Simulation completed. Total time: ${(data.elapsed ?? 0).toFixed(1)}s`,
            "[INFO] Loading results...",
          ]);

          // Capture solver_type from status (always available, even if results are large)
          const confirmedSolverType = data.solver_type || solverType || "unknown";
          setSolverType(confirmedSolverType);

          // Fetch results from separate endpoint
          let resultsData: SolverResults | null = data._results ?? null;

          if (!resultsData) {
            try {
              setLogLines((prev) => [...prev, "[INFO] Downloading results from the server..."]);
              const resResults = await solverClient.fetch(`${runBackendRef.current}/api/v1/solver/results/${id}`);
              if (resResults.ok) {
                resultsData = await resResults.json();
              }
            } catch { /* fallback failed */ }
          }

          // Ensure solver_type from status is preserved in results
          if (resultsData && !resultsData.solver_type) {
            resultsData.solver_type = confirmedSolverType;
          }

          if (resultsData) {
            setResults(resultsData);
            setSolverType(resultsData.solver_type ?? confirmedSolverType);
            const persisted = persistResultsToLocalStorage(id, resultsData, configRef.current);
            setPersistence(persisted);
            setLogLines((prev) => [
              ...prev,
              `[INFO] Results loaded: ${resultsData!.mesh?.time_steps?.length ?? 0} time steps`,
              `[INFO] Solver: ${formatSolverType(resultsData!.solver_type ?? "").label}`,
              `[INFO] Vertices: ${Math.floor((resultsData!.mesh?.vertices?.length ?? 0) / 3)} | Cells: ${(resultsData!.mesh?.cells?.length ?? 0) > 0 ? "OK" : "N/A"}`,
              ...persistenceLogLines(persisted),
              `[INFO] Redirecting to the visualization panel...`,
            ]);
            router.push(`/simulations/${id}`);
          } else {
            setStatus("error");
            setErrorMsg("Computed results could not be retrieved. Please retry.");
            setLogLines((prev) => [
              ...prev,
              `[ERROR] Failed to fetch results`,
            ]);
          }
        } else if (data.status === "stopped") {
          // User stopped the simulation — stay on this page, reset to idle
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;
          setStatus("idle");
          setProgress(0);
          setSimId(null);
          setLogLines((prev) => [
            ...prev,
            `[INFO] Simulation STOPPED by user at step ${data.step ?? '?'}/${data.total_steps ?? '?'}`,
            `[INFO] Elapsed time: ${(data.elapsed ?? 0).toFixed(1)}s`,
            "[INFO] Ready for a new configuration.",
          ]);
        } else if (data.status === "error") {
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;
          setStatus("error");
          setErrorMsg(data.error || "Unknown error");
          setLogLines((prev) => [
            ...prev,
            `[ERROR] ${data.error || "Simulation error"}`,
          ]);
        }
      } catch {
        // Network error, keep polling
      }
    }, 1000);
  }, [solverType, router]);

  /* ── Hosted analytical calculation ── */
  const runHostedCalculation = useCallback(
    async (cfgToUse: SimConfig, id: string) => {
      analyticalActiveRef.current = true;
      setAnalyticalMode(true);
      analyticalStopRef.current = false;
      hostedAbortRef.current = new AbortController();
      setStatus("running");
      setSolverType("analytical_terzaghi");
      setLogLines((prev) => [
        ...prev,
        "",
        "[INFO] Hosted analytical mode: the application server solves Terzaghi 1D.",
        `[INFO] Solver: ${formatSolverType("analytical_terzaghi").label}`,
        "[INFO] Calculating...",
      ]);

      try {
        const resultsData = await runHostedAnalytical(buildApiConfig(cfgToUse), {
          simId: id,
          signal: hostedAbortRef.current.signal,
          onProgress: (p: TerzaghiProgress) => {
            setProgress(p.progress);
            setCurrentStep(p.step);
            setTotalSteps(p.total_steps);
            setElapsed(p.elapsed);
          },
        });

        // User aborted mid-run via the Stop button.
        if (analyticalStopRef.current) {
          analyticalActiveRef.current = false;
          if (tutorialRunRef.current) clearResultTour();
          tutorialRunRef.current = false;
          setStatus("idle");
          setProgress(0);
          setSimId(null);
          setErrorMsg("The simulation was stopped. Run it again when you are ready.");
          setLogLines((prev) => [
            ...prev,
            "[INFO] Analytical simulation aborted by user.",
            "[INFO] Ready for a new configuration.",
          ]);
          return;
        }

        setStatus("completed");
        setProgress(100);
        setSolverType(resultsData.solver_type);
        setResults(resultsData);
        const persisted = persistResultsToLocalStorage(id, resultsData, cfgToUse);
        setPersistence(persisted);
        setLogLines((prev) => [
          ...prev,
          `[INFO] Analytical simulation completed. Time: ${resultsData.elapsed_seconds.toFixed(2)}s`,
          `[INFO] Results: ${resultsData.mesh.time_steps.length} time steps | ${Math.floor(
            resultsData.mesh.vertices.length / 3,
          )} vertices`,
          ...persistenceLogLines(persisted),
          "[INFO] Redirecting to the visualization panel...",
        ]);
        analyticalActiveRef.current = false;
        router.push(`/simulations/${id}`);
      } catch (err) {
        analyticalActiveRef.current = false;
        if (tutorialRunRef.current) clearResultTour();
        tutorialRunRef.current = false;
        setStatus(analyticalStopRef.current ? "idle" : "error");
        if (analyticalStopRef.current) { setProgress(0); setSimId(null); }
        setErrorMsg(analyticalStopRef.current
          ? "The request was cancelled. You can start another run when ready."
          : err instanceof Error ? err.message : String(err));
        setLogLines((prev) => [...prev, analyticalStopRef.current
          ? '[INFO] Hosted request cancelled. Ready for another run.'
          : `[ERROR] Hosted solver failed: ${err}`]);
      }
    },
    [router],
  );

  /* ── Run single simulation ── */
  const startRun = useCallback(async (fromTutorial = false) => {
    if (startingRef.current || status === "running" || detecting || probingMode) return;
    startingRef.current = true;
    tutorialRunRef.current = fromTutorial;
    const cfgToUse = config;

    setStatus("running");
    setProgress(0);
    setElapsed(0);
    setCurrentStep(0);
    setTotalSteps(cfgToUse.timeSteps);
    setResults(null);
    setErrorMsg(null);
    setPersistence(null);
    setSolverType("");
    setSimId(null);
    setAnalyticalMode(deploymentMode === "cloud");
    setConvergenceHistory([]);
    startTimeRef.current = Date.now();

    try {
      assertValidSimConfig(cfgToUse, { enforceMeshBudget: deploymentMode !== 'cloud' });
      const apiConfig = buildApiConfig(cfgToUse);
      setLogLines([
        "# Poroelastic Solver v1.0",
        `[INFO] Mesh: ${cfgToUse.elementType} | element_size=${cfgToUse.elementSize}`,
        `[INFO] Rock: ${ROCK_TYPES.find((r) => r.id === cfgToUse.rockId)?.name ?? cfgToUse.rockId}`,
        `[INFO] Fluid: ${FLUID_TYPES.find((f) => f.id === cfgToUse.fluidId)?.name ?? cfgToUse.fluidId}`,
        `[INFO] Time steps: ${cfgToUse.timeSteps} | dt=${(cfgToUse.totalTime / cfgToUse.timeSteps).toFixed(4)}`,
        "[INFO] Sending to the solver...",
      ]);

      const base = backendUrl;
      runBackendRef.current = base;

      // The visible selection determines the solver, independently of saved URLs.
      if (deploymentMode === "cloud") {
        const id = `fem-${Date.now()}`;
        if (fromTutorial) requestResultTour(id);
        setSimId(id);
        await runHostedCalculation(cfgToUse, id);
        return;
      }

      if (!base) throw new Error("No FEM API is configured. Select Hosted analytical in Compute mode to run the 1D model.");
      const res = await solverClient.fetch(`${base}/api/v1/solver/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(apiConfig),
        signal: AbortSignal.timeout(10000),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.simulation_id)
        throw new Error(data?.detail ?? "FEM API returned HTTP " + res.status + ". Select Hosted analytical in Compute mode to use the 1D model.");

      setAnalyticalMode(false); // real FEniCSx backend is online
      const id = data.simulation_id;
      if (fromTutorial) requestResultTour(id);
      setSimId(id);
      setLogLines((prev) => [
        ...prev,
        `[INFO] Simulation started: ${id}`,
        "[INFO] Polling status every second...",
      ]);

      startPolling(id);
    } catch (err) {
      if (tutorialRunRef.current) clearResultTour();
      tutorialRunRef.current = false;
      const message = err instanceof Error ? err.message : String(err);
      setStatus("error");
      setErrorMsg(message);
      setLogLines(prev => [...prev, "[ERROR] " + message]);
    } finally {
      startingRef.current = false;
    }
  }, [config, status, deploymentMode, backendUrl, detecting, probingMode, startPolling, runHostedCalculation]);

  const handleRun = useCallback(() => {
    void startRun(false);
  }, [startRun]);

  const prepareTutorialExample = useCallback(() => {
    if (status === "running" || detecting || probingMode) return false;
    setConfig(createTutorialConfig());
    setTutorialPrepared(true);
    if (deploymentMode !== "cloud") setMode("cloud");
    return true;
  }, [status, detecting, probingMode, deploymentMode, setMode]);

  const runTutorialExample = useCallback(() => {
    if (!tutorialPrepared || deploymentMode !== "cloud" || detecting || probingMode || status === "running") return;
    void startRun(true);
  }, [tutorialPrepared, deploymentMode, detecting, probingMode, status, startRun]);

  /* ── Stop the running simulation ── */
  const handleStop = useCallback(async () => {
    // Cancel the hosted request and discard any late response.
    if (analyticalMode) {
      analyticalStopRef.current = true;
      hostedAbortRef.current?.abort();
      if (tutorialRunRef.current) clearResultTour();
      tutorialRunRef.current = false;
      setLogLines((prev) => [...prev, "[INFO] Stopping analytical solver..."]);
      return;
    }
    if (!simId) {
      setLogLines((prev) => [...prev, "[ERROR] No running simulation to stop."]);
      return;
    }
    try {
      // O identificador vai na QUERY STRING: é assim que o FastAPI expõe
      // `/api/v1/solver/stop` (`sim_id`). No corpo JSON ele voltava 400 e o
      // worker seguia rodando enquanto a tela dizia "parada".
      const res = await solverClient.stop(simId, runBackendRef.current);
      if (!res.ok) {
        // Falha de parada NÃO reseta a tela: o solver continua rodando, e
        // fingir "idle" aqui era o que escondia o defeito.
        const detail = await res
          .json()
          .then((body: { detail?: string } | null) => body?.detail)
          .catch(() => undefined);
        const message =
          `Could not stop the simulation (HTTP ${res.status}${detail ? `: ${detail}` : ""}). ` +
          `It may still be running on the solver.`;
        setErrorMsg(message);
        setLogLines((prev) => [...prev, `[ERROR] ${message}`]);
        return;
      }
      // Stop polling immediately
      if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null; }
      setLogLines((prev) => [...prev, "[INFO] Stop signal sent to solver...", "[INFO] Waiting for completion..."]);
      // O valor do ref é lido ANTES do timer: ele é zerado abaixo, e a
      // mensagem falava do tutorial em qualquer execução parada.
      const wasTutorial = tutorialRunRef.current;
      // Reset after a short delay to let the solver write the stop status
      setTimeout(() => {
        setStatus("idle");
        setProgress(0);
      setSimId(null);
      if (wasTutorial) clearResultTour();
      tutorialRunRef.current = false;
        setResults(null);
        setErrorMsg(
          wasTutorial
            ? "The tutorial simulation was stopped. Run it again when you are ready."
            : "The simulation was stopped. Adjust the setup and run again.",
        );
        setLogLines((prev) => [...prev, "[INFO] Simulation aborted. Ready for a new configuration."]);
      }, 2000);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setErrorMsg(`Could not reach the solver to stop it: ${reason}. It may still be running.`);
      setLogLines((prev) => [...prev, `[ERROR] Failed to send stop signal: ${reason}`]);
    }
  }, [analyticalMode, simId]);

  return (
    <ErrorBoundary name="Solver">
      <div className="flex min-w-0 flex-col gap-6">
      <div className="flex justify-end"><GuidedTourReplay /></div>
      <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <div data-tour="solver-reservoir"><ReservoirSelection config={config} onChange={patchConfig} /></div>
        <ReservoirPreview config={config} />
      </div>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5">
          <div data-tour="solver-materials"><ConfigPanel config={config} onChange={patchConfig} /></div>
          <div data-tour="solver-boundary"><BcPanel loadMagnitude={config.loadMagnitude} onChange={patchConfig} /></div>
          <div data-tour="solver-run"><RunControls
            config={config}
            status={status}
            simId={simId}
            analyticalMode={analyticalMode}
            onRun={handleRun}
            onStop={handleStop}
            onLog={setLogLines}
            onAnalyticalFallback={markAnalytical}
            errorMsg={errorMsg}
          /></div>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <div data-tour="solver-progress"><StatusReadout
            status={status}
            progress={progress}
            elapsed={elapsed}
            currentStep={currentStep}
            totalSteps={totalSteps}
            solverType={solverType}
            logLines={logLines}
            convergence={convergenceHistory}
            tolerance={config.tolerance}
            connectionState={wsConnectionState}
            isPolling={wsIsPolling}
            errorMsg={errorMsg}
          /></div>
          <ResultsSection
            status={status}
            results={results}
            simId={simId}
            config={config}
            persistence={persistence}
          />
        </div>
      </div>
      <GuidedTour
        mode="solver"
        solver={{
          canPrepare: status !== "running" && !detecting && !probingMode,
          canRun: tutorialPrepared && deploymentMode === "cloud" && status !== "running" && !detecting && !probingMode,
          running: status === "running",
          error: errorMsg,
          progress,
          prepare: prepareTutorialExample,
          run: runTutorialExample,
          stop: handleStop,
        }}
      />
      </div>
    </ErrorBoundary>
  );
}
