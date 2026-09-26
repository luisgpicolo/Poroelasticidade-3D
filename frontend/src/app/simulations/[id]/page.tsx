'use client';
import { useFramePlayback } from '@/hooks/use-frame-playback';
import { meshFieldRange, prefetchAnalyticalFrames, type AnalyticalFrames } from '@/lib/analytical-frames';

import { useState, useEffect, useCallback, useMemo, useRef, Component, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { interpolateTurbo } from 'd3-scale-chromatic';
import { AlertTriangle, Grid3X3, Lock, MoveHorizontal, MoveVertical, Droplets, Ban, Timer, Ruler, Hash, Eye, Target } from 'lucide-react';
import { useSimulation } from '@/hooks/use-simulation';
import { apiClient } from '@/lib/api-client';
import { readMeshFromCache, readRecipe, canReplay, MESH_CACHE_SCHEMA } from '@/lib/mesh-store';
import { isReferenceExampleId } from '@/lib/reference-examples';
import { frameAvailability, frameGapNotice, frameSummaryLabel, type FrameGapReason } from '@/lib/frame-budget';
import { ErrorBoundary } from '@/components/error-boundary';
import { Spinner } from '@/components/ui/loading';
import { useStageIntent } from '@/hooks/use-stage-intent';
import { useStageStore, type StageField } from '@/lib/stores/stage';
import { GlassPanel, MicroLabel } from '@/components/ui/hud';
import { OfflineInstrument } from '@/components/ui/offline-instrument';
import * as Tabs from '@radix-ui/react-tabs';
import { StageWindow } from '@/components/stage/stage-window';
import { GuidedTour } from '@/components/onboarding/guided-tour';
import { ProbeTimeHistories } from '@/components/analysis/probe-time-histories';
import { ProbeWorkbench } from '@/components/analysis/probe-workbench';
import { cn } from '@/lib/utils';
import { readAppSettings } from '@/lib/app-settings';
import type { Simulation, SimulationStatus } from '@/types/simulation';

/* ------------------------------------------------------------------ */
/*  FEM Element type presets (must match _store.ts IDs)                */
/* ------------------------------------------------------------------ */

const ELEMENT_SUFFIXES = [
  { suffix: 'tet4',  label: 'Tet4',   fullName: 'Linear Tetrahedron (4 nodes)',        nodes: 4,  order: 'Linear' },
  { suffix: 'tet10', label: 'Tet10',  fullName: 'Quadratic Tetrahedron (10 nodes)',   nodes: 10, order: 'Quadratic' },
  { suffix: 'hex8',  label: 'Hex8',   fullName: 'Trilinear Hexahedron (8 nodes)',      nodes: 8,  order: 'Linear' },
  { suffix: 'hex27', label: 'Hex27',  fullName: 'Lagrangian Hexahedron (27 nodes)',   nodes: 27, order: 'Quadratic' },
];

/** Derive element variant IDs from the current simulation ID */
function getVariantIds(currentId: string | undefined) {
  if (!currentId) return null;
  // Check if the ID ends with an element suffix
  for (const elem of ELEMENT_SUFFIXES) {
    if (currentId.endsWith(`-${elem.suffix}`)) {
      const baseId = currentId.slice(0, -(elem.suffix.length + 1));
      return {
        baseId,
        currentSuffix: elem.suffix,
        variants: ELEMENT_SUFFIXES.map(e => ({
          ...e,
          id: `${baseId}-${e.suffix}`,
          isActive: e.suffix === elem.suffix,
        })),
      };
    }
  }
  return null;
}

/** Traduz o campo local (chaves do backend) para o enum global do palco. */
const STAGE_FIELD_MAP: Record<string, StageField> = {
  displacement: 'displacement',
  pressure: 'pressure',
  von_mises: 'vonMises',
};

const SETTINGS_FIELD_MAP: Record<"displacement" | "pressure" | "von_mises", StageField> = {
  displacement: "displacement",
  pressure: "pressure",
  von_mises: "vonMises",
};

const STATUS_LABELS: Record<SimulationStatus, string> = {
  completed: 'Completed',
  running: 'Running',
  pending: 'Pending',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const STATUS_DOT_CLASS: Record<SimulationStatus, string> = {
  completed: 'bg-success',
  running: 'bg-running',
  pending: 'bg-pending',
  failed: 'bg-error',
  cancelled: 'bg-queued',
};

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface MeshData {
  vertices: number[];
  cells: number[];
  element_type?: string;
  elements?: number[][];
  analytical_frames?: AnalyticalFrames;
  time_steps: number[];
  fields: { [fieldName: string]: number[][] };
}

interface ProbeLineData {
  id: string;
  label: string;
  positions: number[];
  timesteps: {
    time: number;
    step: number;
    displacement_z: number[];
    pressure: number[];
    von_mises: number[];
  }[];
}

/* ------------------------------------------------------------------ */
/*  Dynamic imports (heavy components, client-only)                    */
/* ------------------------------------------------------------------ */

/* Static imports for lightweight UI panels */
import SimulationTree from '@/components/simulation-tree';
import PropertiesPanel from '@/components/properties-panel';
import TimelineScrubber from '@/components/timeline-scrubber';
import LogPanel from '@/components/log-panel';

/* ------------------------------------------------------------------ */
/*  Error boundary                                                     */
/* ------------------------------------------------------------------ */

class SafeBoundary extends Component<{ name: string; children: ReactNode }, { hasError: boolean; msg: string }> {
  constructor(props: { name: string; children: ReactNode }) {
    super(props);
    this.state = { hasError: false, msg: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, msg: error.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full items-center justify-center p-4">
          <div className="text-center">
            <p className="text-[length:var(--text-sm)] font-medium text-warning">{this.props.name} unavailable</p>
            <p className="mt-1 text-[length:var(--text-xs)] text-tertiary">{this.state.msg}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

/** A finite count or duration in English formatting; `—` when absent (never "undefined" or "NaN"). */
function formatCount(value: number | undefined | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
}

/**
 * One end of the colour scale. A value below 1e-12 of the scale span is
 * floating-point residue of an exact zero (the fixed top of a displacement
 * field comes out as -1.17e-17 m next to a 2.09e-2 m maximum) and reads as 0.
 */
function formatScaleEnd(value: number, other: number): string {
  if (!Number.isFinite(value)) return '—';
  const span = Math.max(Math.abs(value), Math.abs(other));
  return (Math.abs(value) <= span * 1e-12 ? 0 : value).toExponential(2);
}

function formatTolerance(value: number | undefined | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toExponential(0) : '—';
}

function fieldMinMax(data: number[]): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  for (const v of data) { if (v < min) min = v; if (v > max) max = v; }
  return { min, max };
}

/* ------------------------------------------------------------------ */
/*  Main page                                                          */
/* ------------------------------------------------------------------ */

export default function SimulationViewerPage() {
  useStageIntent({ specimen: 'current', hud: 'full', surface: 'transparent' });

  const params = useParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : params.id?.[0];
  const router = useRouter();
  const { data: simulation, isPending, error } = useSimulation(id);

  /* ---- Store do palco: uma simulação, um passo — única fonte de verdade ---- */
  const setSimulationStore = useStageStore((s) => s.setSimulation);
  const setTotalStepsStore = useStageStore((s) => s.setTotalSteps);
  const setFieldStore = useStageStore((s) => s.setField);
  const timestep = useStageStore((s) => s.timestep);
  const setTimestepStore = useStageStore((s) => s.setTimestep);

  /* ---- Field / playback state ---- */
  const stageField = useStageStore(s => s.field);
  const activeField = stageField === 'vonMises' ? 'von_mises' : stageField;
  const setActiveField = useCallback((field: string) => setFieldStore(STAGE_FIELD_MAP[field] ?? 'displacement'), [setFieldStore]);
  const wireframe = useStageStore(s => s.wireframe);
  const setWireframe = useStageStore(s => s.setWireframe);
  const fitCamera = useStageStore(s => s.fitCamera);
  const zExaggeration = useStageStore(s => s.zExaggeration);
  const [analysisOpen, setAnalysisOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [logCollapsed, setLogCollapsed] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  // Carregar não é ausente. A malha vem de um efeito próprio que começa
  // limpando `meshData`; sem este estado, a janela de 1 a 2 s da regeneração
  // ficava indistinguível de "a malha não chegou" (DESIGN.md §5.6).
  const [meshLoading, setMeshLoading] = useState(true);
  const [probeData, setProbeData] = useState<ProbeLineData[] | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [fitNotice, setFitNotice] = useState<string | null>(null);
  const fitNoticeTimer = useRef<number | null>(null);


  /* ---- Reset all visualization state when simulation ID changes ---- */
  useEffect(() => {
    // Clear stale data immediately so the UI shows loading state
    setMeshData(null);
    setMeshLoading(true);
    setProbeData(null);

    setIsPlaying(false);
    const display = readAppSettings();
    setFieldStore(SETTINGS_FIELD_MAP[display.defaultField]);
    setWireframe(display.wireframeDefault);
    setSimulationStore(id ?? null);
    return () => {
      if (fitNoticeTimer.current !== null) window.clearTimeout(fitNoticeTimer.current);
    };
  }, [id, setSimulationStore, setFieldStore, setWireframe]);

  const handleFitCamera = useCallback(() => {
    fitCamera();
    setFitNotice("Camera fitted to the full model.");
    if (fitNoticeTimer.current !== null) window.clearTimeout(fitNoticeTimer.current);
    fitNoticeTimer.current = window.setTimeout(() => setFitNotice(null), 1800);
  }, [fitCamera]);

  /* ---- Load mesh + probe data (sequential: seed server → fetch mesh → fetch probes) ---- */
  useEffect(() => {
    // Simulação que não existe não tem malha nem sondas para buscar. Sem esta
    // guarda, um id inexistente disparava POST/GET de malha e de sondas (seis
    // 404 e quatro console.error), e o palco global desenhava o painel
    // "MESH · UNAVAILABLE" por baixo do painel de simulação não encontrada —
    // dois erros empilhados para um único fato.
    //
    // FE-C-10/FE-A-16: `error` só fica preenchido DEPOIS de a consulta
    // terminar. Enquanto ela estava pendente, este efeito já saía buscando
    // malha e sondas de um id inexistente — e era daí que vinham os 3× GET 404
    // com `console.error` que sobreviveram à rodada anterior. Enquanto a
    // consulta não responde não há o que buscar (e a tela segue em estado de
    // carregamento, que é a verdade); quando ela responde sem registro,
    // também não há.
    if (!id) {
      setMeshLoading(false);
      return;
    }
    if (isPending) return;
    if (error || !simulation) {
      setMeshLoading(false);
      return;
    }
    let cancelled = false;

    const applyMesh = (md: MeshData) => {
      if (cancelled) return;
      setMeshData(md);
      const f = Object.keys(md.fields ?? {});
      const selected = useStageStore.getState().field;
      const key = selected === 'vonMises' ? 'von_mises' : selected;
      if (f.length > 0 && !f.includes(key)) setFieldStore(STAGE_FIELD_MAP[f[0]] ?? 'displacement');
      setTimestepStore(0);
    };

    // Mesma validação estrutural do resolvedor de malha: conferir só
    // `vertices` deixava passar payload truncado até o `<Canvas>`.
    const loadMeshFromLocalStorage = (): boolean => {
      const md = readMeshFromCache(id);
      if (md) { applyMesh(md as MeshData); return true; }
      return false;
    };

    const loadProbesFromLocalStorage = (): boolean => {
      try {
        const raw = localStorage.getItem(`poro3d_probes_${id}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (canReplay(readRecipe(id)) && parsed._schema !== MESH_CACHE_SCHEMA) return false;
          const probes = parsed.probe_lines ?? (Array.isArray(parsed) ? parsed : []);
          if (probes.length > 0) {
            setProbeData(probes);


            return true;
          }
        }
      } catch { /* ignore */ }
      return false;
    };

    (async () => {
      // Step 1: Seed the server with simulation params so mesh/probes
      // endpoints use the user's actual material_properties, not hardcoded defaults.
      // This is critical on Vercel where each serverless instance has an empty store.
      //
      // NEW-1: exemplo de referência NÃO se semeia. O servidor recusa
      // sobrescrever um id semeado (409, `_visitor-runs.ts`) — e com razão —,
      // então cada visita a /simulations/demo-* gastava um POST para receber um
      // conflito previsível e escrever "Failed to load resource: 409" no
      // console. O servidor já tem esse registro: não há o que enviar.
      if (!isReferenceExampleId(id)) {
        try {
          await fetch(`/api/v1/simulations/${id}/mesh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ simulation }),
          });
        } catch { /* ignore — GET will use fallback */ }
      }
      if (cancelled) return;

      // Step 2: Fetch mesh data (server now has correct params)
      try {
        const data = await apiClient.getSimulationMesh(id);
        applyMesh(data as MeshData);
      } catch (err) {
        console.error('[MeshData] API failed, checking localStorage:', err);
        if (!cancelled) {
          if (!loadMeshFromLocalStorage()) setMeshData(null);
        }
      } finally {
        // Terminou a busca — com malha ou sem. Só a partir daqui a ausência
        // é uma medição, e não uma espera.
        if (!cancelled) setMeshLoading(false);
      }
      if (cancelled) return;

      // Step 3: Fetch probe data (server still has correct params from step 1)
      setProbeError(null);
      try {
        const data: unknown = await apiClient.getSimulationProbes(id);
        if (cancelled) return;
        const raw = data as { probe_lines?: ProbeLineData[] };
        const lines = raw.probe_lines ?? (Array.isArray(data) ? data as ProbeLineData[] : []);
        setProbeData(lines);

      } catch (err) {
        if (cancelled) return;
        console.error('[ProbeData] API failed, checking localStorage:', err);
        if (!loadProbesFromLocalStorage()) {
          setProbeError(err instanceof Error ? err.message : 'Failed to load probe data');
          setProbeData(null);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [id, simulation, error, isPending, setTimestepStore, setFieldStore]);

  /* ---- Simulação inexistente: o palco global não pode ficar tentando ---- */
  useEffect(() => {
    // `setSimulationStore(id)` roda antes da resposta chegar; quando ela vem
    // 404, o palco precisa voltar a ficar ocioso, senão ele insiste na malha
    // de uma execução que não existe e reporta a própria falha por cima do
    // painel desta rota.
    if (error) setSimulationStore(null);
  }, [error, setSimulationStore]);

  const globalFieldRange = useMemo(() => meshFieldRange(meshData, activeField), [meshData, activeField]);

  /* ---- Derived ---- */
  const timeSteps = meshData?.time_steps ?? [];
  const totalSteps = timeSteps.length;
  const maxStepIndex = Math.max(0, totalSteps - 1);
  const currentStepIndex = Math.min(timestep, maxStepIndex);

  const avisoDeQuadros = useMemo(() => {
    if (!simulation) return null;
    const reason: FrameGapReason =
      simulation.status === 'completed'
        ? 'desconhecida'
        : simulation.status === 'failed'
          ? 'execucao-interrompida'
          : 'execucao-em-andamento';
    return frameGapNotice({
      requestedSteps: simulation.solver_settings?.time_steps,
      availableFrames: timeSteps.length,
      reason,
      nodeCount: meshShownStats(meshData)?.nodes,
      meshLoading,
    });
  }, [simulation, timeSteps.length, meshData, meshLoading]);

  useEffect(() => {
    setTotalStepsStore(maxStepIndex);
  }, [maxStepIndex, setTotalStepsStore]);

  /* Requested steps against frames that exist, always shown in the header. */
  const frameSummary = frameSummaryLabel(
    frameAvailability(simulation?.solver_settings?.time_steps, timeSteps.length),
  );

  /* Analytical frames are evaluated on demand (one closed-form evaluation per
     node). Evaluate the next frames in idle time so playback and stepping find
     them ready; the stage's copy of this run shares the same frame cache. */
  useEffect(() => {
    if (!meshData?.analytical_frames) return;
    const offsets = isPlaying ? [1, 2, 3] : [1, -1];
    const steps = offsets.map(d => currentStepIndex + d).filter(s => s >= 0 && s <= maxStepIndex);
    return prefetchAnalyticalFrames(meshData, steps);
  }, [meshData, currentStepIndex, isPlaying, maxStepIndex]);

  /* Share of the final displacement already present at t = 0 (undrained
     response), measured from this run's own frames. Only computed while
     displacement is on screen; the first and last frames are the ones the
     colour range already evaluated. */
  const undrainedShare = useMemo(() => {
    if (activeField !== 'displacement' || !meshData || meshData.time_steps.length < 3 || meshData.time_steps[0] !== 0) return null;
    const steps = meshData.fields.displacement;
    if (!steps || steps.length !== meshData.time_steps.length) return null;
    const meanAbs = (values: number[] | undefined) => {
      if (!values?.length) return NaN;
      let sum = 0;
      for (const v of values) sum += Math.abs(v);
      return sum / values.length;
    };
    const first = meanAbs(steps[0]);
    const last = meanAbs(steps[steps.length - 1]);
    const share = first / last;
    return Number.isFinite(share) && last > 0 ? share : null;
  }, [activeField, meshData]);



  const { currentFieldMin, currentFieldMax } = useMemo(() => {
    if (!meshData) return { currentFieldMin: undefined, currentFieldMax: undefined };
    const fs = meshData.fields[activeField];
    if (!fs) return { currentFieldMin: undefined, currentFieldMax: undefined };
    const si = Math.min(currentStepIndex, fs.length - 1);
    const fd = fs[si];
    if (!fd) return { currentFieldMin: undefined, currentFieldMax: undefined };
    const { min, max } = fieldMinMax(fd);
    return { currentFieldMin: min, currentFieldMax: max };
  }, [meshData, activeField, currentStepIndex]);

  /* Max values per field (independent of active field selection) */
  const { maxDisplacement, maxPressure, maxVonMises } = useMemo(() => {
    if (!meshData) return { maxDisplacement: undefined, maxPressure: undefined, maxVonMises: undefined };
    const si = Math.min(currentStepIndex, (meshData.time_steps?.length ?? 1) - 1);
    const getMax = (fieldName: string): number | undefined => {
      const steps = meshData.fields[fieldName];
      if (!steps) return undefined;
      const data = steps[Math.min(si, steps.length - 1)];
      if (!data) return undefined;
      return fieldMinMax(data).max;
    };
    return {
      maxDisplacement: getMax('displacement'),
      maxPressure: getMax('pressure'),
      maxVonMises: getMax('von_mises'),
    };
  }, [meshData, currentStepIndex]);

  useFramePlayback(isPlaying, playbackSpeed, maxStepIndex, setIsPlaying);

  const handlePlayPause = useCallback(() => {
    if (!isPlaying && currentStepIndex >= maxStepIndex) setTimestepStore(0);
    setIsPlaying((p) => !p);
  }, [isPlaying, currentStepIndex, maxStepIndex, setTimestepStore]);
  const handleStepForward = useCallback(() => {
    setIsPlaying(false);
    setTimestepStore(Math.min(maxStepIndex, currentStepIndex + 1));
  }, [currentStepIndex, maxStepIndex, setTimestepStore]);
  const handleStepBackward = useCallback(() => {
    setIsPlaying(false);
    setTimestepStore(Math.max(0, currentStepIndex - 1));
  }, [currentStepIndex, setTimestepStore]);
  const handleStepChange = useCallback((i: number) => {
    setIsPlaying(false);
    setTimestepStore(i);
  }, [setTimestepStore]);
  const handleSpeedChange = useCallback((s: number) => setPlaybackSpeed(s), []);

  /* ---- Element variant bar (available during loading/error for navigation) ---- */
  const variantsForBar = getVariantIds(id);
  const activeElem = variantsForBar
    ? ELEMENT_SUFFIXES.find((e) => e.suffix === variantsForBar.currentSuffix)
    : undefined;

  /* ---- Loading state ---- */
  if (isPending) {
    return (
      <div className="relative h-full w-full">
        <ElementBarDock variantsForBar={variantsForBar} activeElem={activeElem} router={router} />
        {/* O invólucro não recebe ponteiro: ele cobre a tela inteira e, com
            `pointer-events-auto`, engolia os cliques do dock de elementos
            desenhado logo acima — o dock existe justamente para navegar
            enquanto isto carrega ou falha. Só o painel recupera o ponteiro. */}
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-6">
          <GlassPanel className="pointer-events-auto flex flex-col items-center gap-3 px-6 py-5">
            <Spinner size={40} />
            <span className="text-[length:var(--text-base)] text-tertiary">Loading simulation…</span>
          </GlassPanel>
        </div>
      </div>
    );
  }

  /* ---- Error state ---- */
  if (error || !simulation) {
    const debugInfo = {
      id,
      error: error ? { name: error.name, message: error.message, stack: error.stack?.split('\n').slice(0, 3).join('\n') } : null,
      simulationIsNull: !simulation,
      isPending,
      url: typeof window !== 'undefined' ? window.location.href : 'SSR',
      localStorage_keys: typeof window !== 'undefined'
        ? Object.keys(localStorage).filter(k => k.startsWith('poro3d_')).join(', ') || '(none)'
        : 'SSR',
      timestamp: new Date().toISOString(),
    };
    const debugText = JSON.stringify(debugInfo, null, 2);

    // Um id que ninguém conhece é 404, e o painel tem de dizer isso — antes
    // ele anunciava "CHANNEL UNAVAILABLE — 503" para um 404 e não oferecia
    // nenhuma saída. Só uma falha de transporte/servidor mantém o rótulo de
    // canal indisponível.
    const notFound = !error || /not found/i.test(error.message);

    return (
      <div className="relative h-full w-full">
        <ElementBarDock variantsForBar={variantsForBar} activeElem={activeElem} router={router} />
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-6">
          <GlassPanel className="pointer-events-auto max-w-[560px] p-5">
            <OfflineInstrument
              resource={notFound ? 'Simulation not found' : 'Simulation'}
              label={notFound ? 'Simulation not found — 404' : 'Channel unavailable'}
              message={notFound
                ? `No simulation with id "${id}" exists on the server or in this browser. Check the link, or open Simulations to see the runs saved here.`
                : error?.message ?? 'Simulation could not be loaded.'}
            />
            <Link
              href="/simulations"
              className="focus-ring mt-3 inline-block rounded-sm text-[length:var(--text-sm)] text-link no-underline hover:underline"
            >
              Back to simulations
            </Link>
            <details className="group mt-3">
              <summary className="cursor-pointer text-[length:var(--text-xs)] text-tertiary select-none">
                Debug information (copy and paste)
              </summary>
              <pre
                onClick={(e) => {
                  const el = e.currentTarget;
                  if (typeof window !== 'undefined') {
                    navigator.clipboard.writeText(el.textContent ?? '').then(() => {
                      el.classList.add('border-success');
                      setTimeout(() => el.classList.remove('border-success'), 1500);
                    });
                  }
                }}
                className="mt-2 max-h-[200px] cursor-pointer overflow-auto rounded-md border border-subtle bg-base/40 p-3 font-mono text-[length:var(--text-2xs)] break-all whitespace-pre-wrap text-secondary transition-colors"
                title="Click to copy"
              >
                {debugText}
              </pre>
            </details>
          </GlassPanel>
        </div>
      </div>
    );
  }

  const statusDetail = simulation.status === 'running' && simulation.progress != null
    ? `${simulation.progress}%`
    : simulation.status === 'completed' && simulation.completed_at
      ? `Completed on ${new Date(simulation.completed_at).toLocaleDateString('en-US')}`
      : undefined;



  return (
    <ErrorBoundary name="Simulation Viewer">
      <div className={cn("simulation-workspace", !inspectorOpen && "inspector-hidden", !analysisOpen && "analysis-hidden")}>
        <div className="simulation-toolbar pointer-events-auto flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div data-tour="result-summary" className="min-w-0"><h1 className="break-words text-[length:var(--text-base)] font-semibold text-primary">{simulation.name}</h1><p className="mt-1 text-[length:var(--text-xs)] text-secondary">{STATUS_LABELS[simulation.status]} · {meshLoading ? "loading frames…" : frameSummary}{simulation.solver_settings?.solver_type === "analytical_terzaghi" ? " · Analytical Terzaghi 1D learning result" : ""}</p></div>
          <div data-tour="result-fields" data-guide="simulation-field" className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="3D field" className="flex flex-wrap items-center gap-1">
              {[{ value: "displacement", label: "Displacement" }, { value: "pressure", label: "Pressure" }, { value: "von_mises", label: "Von Mises" }].map((field) => (
                <button key={field.value} type="button" className="preview-control px-3" aria-pressed={activeField === field.value} onClick={() => setActiveField(field.value)}>{field.label}</button>
              ))}
            </div>
            <button data-guide="simulation-fit" type="button" className="preview-control px-3" aria-label="Fit model" title="Reset the camera to show the full model" onClick={handleFitCamera}>{fitNotice ? "View reset" : "Fit model"}</button>
            <button data-guide="simulation-mesh" type="button" className="preview-control px-3" aria-pressed={wireframe} onClick={() => setWireframe(!wireframe)}>Mesh edges</button>
            <button data-guide="simulation-inspector" type="button" className="preview-control px-3" aria-pressed={inspectorOpen} aria-expanded={inspectorOpen} onClick={() => setInspectorOpen(v => !v)}>Details & profiles</button>
            <button type="button" className="preview-control px-3" aria-pressed={analysisOpen} aria-expanded={analysisOpen} onClick={() => setAnalysisOpen(v => !v)}>Time histories</button>
            <span aria-live="polite" className="sr-only">{fitNotice}</span>
          </div>
          {variantsForBar && <div className="w-full"><ElementBarDock variantsForBar={variantsForBar} activeElem={activeElem} router={router} /></div>}
          <div aria-label="3D color scale" className="flex w-full min-w-0 flex-wrap items-center gap-3 font-mono text-[length:var(--text-2xs)] text-secondary">
            <span>{currentFieldMin === undefined || !Number.isFinite(globalFieldRange.min) ? '—' : formatScaleEnd(globalFieldRange.min, globalFieldRange.max)}</span>
            <svg width="160" height="8" aria-hidden="true" className="max-w-full rounded-full"><defs><linearGradient id="simulation-color-scale">{Array.from({length:17},(_,i)=><stop key={i} offset={`${i/16*100}%`} stopColor={interpolateTurbo(i/16)}/>)}</linearGradient></defs><rect width="160" height="8" fill="url(#simulation-color-scale)"/></svg>
            <span>{currentFieldMax === undefined || !Number.isFinite(globalFieldRange.max) ? '—' : formatScaleEnd(globalFieldRange.max, globalFieldRange.min)} {activeField === 'displacement' ? 'm' : 'Pa'}</span>
            <span className="text-tertiary">{meshData?.element_type?.toUpperCase() ?? simulation.solver_settings?.element_type?.toUpperCase() ?? 'Surface mesh'} · {meshLoading ? 'loading display mesh…' : `${meshData?.elements?.length.toLocaleString('en-US') ?? '—'} display elements`} · Vertical ×{zExaggeration.toFixed(1)} (visual) · drag to orbit</span>
          </div>
          {undrainedShare !== null && undrainedShare >= 0.8 && (
            <p data-testid="undrained-hint" className="w-full text-[length:var(--text-2xs)] leading-relaxed text-tertiary">
              {`${Math.round(undrainedShare * 100)}% of the final displacement is already present at t = 0 (undrained response to loading). Pore pressure shows the consolidation over time. `}
              <button type="button" className="focus-ring rounded-sm text-link hover:underline" onClick={() => setActiveField('pressure')}>Show pressure</button>
            </p>
          )}
        </div>
        <StageWindow />
        {inspectorOpen && <GlassPanel as="aside" data-guide="simulation-profiles" aria-label="Simulation inspector" className="simulation-inspector pointer-events-auto min-w-0 overflow-auto rounded-lg">
          <Tabs.Root defaultValue="analysis">
            <Tabs.List aria-label="Inspector views" className="sticky top-0 z-10 flex flex-wrap gap-1 border-b border-subtle bg-base p-2">
              <Tabs.Trigger value="analysis" className="workbench-tab">Profiles</Tabs.Trigger>
              <Tabs.Trigger value="overview" className="workbench-tab">Details</Tabs.Trigger><Tabs.Trigger value="log" className="workbench-tab">Log</Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content value="analysis"><SafeBoundary name="Analysis"><ProbeWorkbench compact frameTimes={timeSteps} probes={probeData} time={timeSteps[currentStepIndex] ?? 0} loading={meshLoading || (probeData === null && !probeError)} error={probeError} onTimeChange={time => {
          let closest=0;
          timeSteps.forEach((t,i) => { if(Math.abs(t-time)<Math.abs(timeSteps[closest]-time)) closest=i; });
          handleStepChange(closest);
        }}/></SafeBoundary></Tabs.Content>
            <Tabs.Content value="overview" className="p-4">
              <div className="text-[length:var(--text-xs)] text-secondary">
                {STATUS_LABELS[simulation.status]}
                {statusDetail ? ` · ${statusDetail}` : ''}
                {simulation.error_message && (
                  <span className="text-error"> — {simulation.error_message}</span>
                )}
              </div>

              {simulation.description && (
                <p className="mt-1.5 text-[length:var(--text-xs)] leading-relaxed whitespace-pre-line text-secondary">
                  {simulation.description}
                </p>
              )}

              <BoundaryConditionsSummary simulation={simulation} />

              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[length:var(--text-2xs)] text-primary">
                <span className="inline-flex items-center gap-1"><Timer size={11} /> {formatCount(simulation.solver_settings?.total_time)} s</span>
                <span className="inline-flex items-center gap-1"><Ruler size={11} /> {formatCount(simulation.solver_settings?.time_steps)} steps</span>
                <span
                  className="inline-flex items-center gap-1"
                  title="Target finite element mesh (FEniCSx), derived from the configured element size. This is the mesh the FEM solver would solve, which differs from the displayed mesh."
                >
                  <Hash size={11} /> {simulation.solver_settings?.mesh_elements?.toLocaleString() ?? '—'} elements (FEM target)
                </span>
                <span
                  className="inline-flex items-center gap-1"
                  title="Display mesh for the analytical solver. It represents the geometry and differs from the target FEM mesh."
                >
                  <Eye size={11} /> {meshShownStats(meshData)?.nodes.toLocaleString('en-US') ?? '—'} nodes · {meshShownStats(meshData)?.faces.toLocaleString('en-US') ?? '—'} faces (shown)
                </span>
                <span className="inline-flex items-center gap-1"><Target size={11} /> tol={formatTolerance(simulation.solver_settings?.convergence_tolerance)}</span>
              </div>

              {/* Quadros que faltam, ditos por extenso — o trilho só tem espaço
                  para a razão, e a razão sozinha não explica nada. */}
              {avisoDeQuadros && (
                <p
                  data-testid="frame-gap-notice"
                  className="mt-2 flex items-start gap-1.5 rounded-sm border border-warning bg-accent-warm-subtle px-2 py-1.5 text-[length:var(--text-2xs)] leading-relaxed text-secondary"
                >
                  <AlertTriangle size={11} className="mt-0.5 shrink-0 text-warning" />
                  <span>{avisoDeQuadros}</span>
                </p>
              )}

            <details className="mt-3"><summary className="preview-control w-full">Material & results</summary><SafeBoundary name="Properties"><PropertiesPanel simulation={simulation} fieldMin={currentFieldMin} fieldMax={currentFieldMax} activeField={activeField} maxDisplacement={maxDisplacement} maxPressure={maxPressure} maxVonMises={maxVonMises}/></SafeBoundary></details>
            <details className="mt-3"><summary className="preview-control w-full">Model tree</summary><SafeBoundary name="SimulationTree"><SimulationTree simulation={simulation} activeField={activeField} onFieldSelect={setActiveField}/></SafeBoundary></details>

            </Tabs.Content>
            {/* O chevron recebia `() => {}`: clicar nele não fazia nada e o
                rótulo continuava "Collapse log panel". Ou há estado de
                verdade, ou não há botão. */}
            <Tabs.Content value="log"><LogPanel simulation={simulation} isCollapsed={logCollapsed} onToggleCollapse={() => setLogCollapsed(v => !v)}/></Tabs.Content>
          </Tabs.Root>
        </GlassPanel>}
        <div data-tour="result-timeline" className="simulation-timeline pointer-events-auto min-w-0 overflow-hidden rounded-lg border border-subtle">
          <TimelineScrubber timeSteps={timeSteps} currentStepIndex={currentStepIndex} isPlaying={isPlaying} playbackSpeed={playbackSpeed} solverSteps={simulation.solver_settings?.time_steps} samplingNotice={avisoDeQuadros} totalTime={simulation.solver_settings?.total_time} onStepChange={handleStepChange} onPlayPause={handlePlayPause} onStepForward={handleStepForward} onStepBackward={handleStepBackward} onSpeedChange={handleSpeedChange}/>
        </div>
        {analysisOpen && <GlassPanel as="aside" aria-label="Time histories" className="simulation-history pointer-events-auto rounded-lg"><SafeBoundary name="Time histories"><ProbeTimeHistories probes={probeData} loading={meshLoading || (probeData === null && !probeError)} time={timeSteps[currentStepIndex] ?? 0}/></SafeBoundary></GlassPanel>}
        <GuidedTour mode="results" resultId={id} resultReady={!meshLoading && !!meshData && timeSteps.length > 0} />
      </div>
    </ErrorBoundary>
  );
}

/* ------------------------------------------------------------------ */
/*  Sub-componentes (mesmo arquivo — não fazem parte do contrato de     */
/*  arquivos compartilhados)                                           */
/* ------------------------------------------------------------------ */

/**
 * Nós e faces da malha em cena, ou `null` quando não há malha.
 *
 * Devolvia `{ nodes: 0, faces: 0 }`, e a etiqueta desenhava "0 nós · 0 faces"
 * durante todo o carregamento — um `0` com cara de medição onde não houve
 * medição nenhuma (DESIGN.md §5.2).
 */
function meshShownStats(meshData: MeshData | null): { nodes: number; faces: number } | null {
  if (!meshData) return null;
  const nodes = Math.floor((meshData.vertices?.length ?? 0) / 3);
  const cells = meshData.cells ?? [];
  let faces = 0;
  let ptr = 0;
  while (ptr < cells.length) {
    faces++;
    ptr += (cells[ptr] ?? 0) + 1;
  }
  return { nodes, faces };
}

type Variants = NonNullable<ReturnType<typeof getVariantIds>>;

/** Dock do seletor de elemento FEM — visível em todos os estados (carregando,
 *  erro, carregado) para permitir navegar entre variantes sem esperar a carga. */
function ElementBarDock({
  variantsForBar,
  activeElem,
  router,
}: {
  variantsForBar: Variants | null;
  activeElem: (typeof ELEMENT_SUFFIXES)[number] | undefined;
  router: ReturnType<typeof useRouter>;
}) {
  if (!variantsForBar) return null;
  return (
    // `max-w` + `flex-wrap`: rede de segurança estrutural — mesmo que a soma
    // de ícone/rótulo/botões extrapole o orçamento de largura num viewport
    // muito estreito, o conteúdo quebra linha dentro do dock em vez de
    // empurrar o piso de 560px do palco. A descrição verbosa (`activeElem`)
    // só aparece a partir de `xl` (1280px, onde o cap solta): abaixo disso
    // ela sozinha passava de ~270px e era a maior fatia do estouro medido
    // no fix round 1.
    <GlassPanel className="pointer-events-auto flex max-w-[380px] flex-wrap items-center gap-2 px-3 py-2 xl:max-w-none">
      <Grid3X3 size={14} className="shrink-0 text-tertiary" />
      <MicroLabel className="shrink-0">FEM element</MicroLabel>
      <div className="flex flex-wrap gap-1">
        {variantsForBar.variants.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => { if (!v.isActive) router.push(`/simulations/${v.id}`); }}
            title={`${v.fullName} — ${v.order}, ${v.nodes} nodes/element`}
            className={cn(
              'min-h-9 rounded-sm border px-2.5 py-1 font-mono text-[length:var(--text-xs)] whitespace-nowrap transition-colors',
              v.isActive
                ? 'cursor-default border-accent bg-accent font-semibold text-[color:var(--bg-base)]'
                : 'cursor-pointer border-subtle bg-elevated font-normal text-secondary hover:bg-hover',
            )}
          >
            {v.label}
          </button>
        ))}
      </div>
      {activeElem && (
        <span className="hidden font-mono text-[length:var(--text-2xs)] whitespace-nowrap text-tertiary xl:inline">
          {activeElem.fullName} · {activeElem.nodes} nodes/element · {activeElem.order}
        </span>
      )}
    </GlassPanel>
  );
}

/** Resumo estruturado das condições de contorno — extraído do overlay antigo,
 *  agora dentro da etiqueta de instrumento (canto inferior esquerdo). */
function BoundaryConditionsSummary({ simulation }: { simulation: Simulation }) {
  const bcs = simulation.boundary_conditions;
  if (!bcs) return null;

  const badgeClass = (toneClass: string) =>
    cn(
      'inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 font-mono text-[length:var(--text-2xs)]',
      toneClass,
    );
  const FIXED = badgeClass('border-error bg-error/10 text-error');
  const DRAINED = badgeClass('border-success bg-success/10 text-success');
  const ROLLER = badgeClass('border-accent bg-accent/10 text-accent');
  const COMPRESSION = badgeClass('border-accent-warm bg-accent-warm-subtle text-accent-warm');

  // Extract traction BCs (loading)
  const tractionBcs = bcs.displacement?.filter(bc => bc.type === 'traction') ?? [];
  // Extract displacement BCs (fixed / roller)
  const dispBcs = bcs.displacement?.filter(bc => bc.type !== 'traction') ?? [];
  // Group displacement faces
  const fixedFaces = dispBcs.filter(bc => bc.type === 'displacement');
  const rollerFaces = dispBcs.filter(bc => (bc.type as string) === 'roller');
  const freeFaces: string[] = [];
  const constrainedFaceSet = new Set([
    ...fixedFaces.map(bc => bc.face),
    ...rollerFaces.map(bc => bc.face),
  ]);
  for (const t of tractionBcs) {
    if (!constrainedFaceSet.has(t.face)) freeFaces.push(t.face);
  }

  // Group pressure BCs
  const drainedFaces = bcs.pressure?.filter(bc => bc.type === 'pressure' && bc.value === 0) ?? [];
  const sealedFaces = bcs.pressure?.filter(bc => bc.type === 'flux' && bc.value === 0) ?? [];

  // Collapse lateral faces into a single label
  const lateralSet = new Set(['left', 'right', 'front', 'back']);
  const collapseLaterals = (faces: string[]): string[] => {
    const laterals = faces.filter(f => lateralSet.has(f));
    const others = faces.filter(f => !lateralSet.has(f));
    if (laterals.length === 4) return [...others, 'laterals'];
    return [...others, ...laterals];
  };

  return (
    <>
      {tractionBcs.length > 0 && (
        <>
          <MicroLabel className="mt-2 block">Loading</MicroLabel>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {tractionBcs.map((bc, i) => {
              const val = typeof bc.value === 'number' ? bc.value : 0;
              const label = val < 0 ? 'compression' : 'traction';
              return (
                <span key={`t${i}`} className={COMPRESSION}>
                  {`σ_zz = ${val.toExponential(2)} Pa (${label} on ${bc.face})`}
                </span>
              );
            })}
          </div>
        </>
      )}

      {dispBcs.length > 0 && (
        <>
          <MicroLabel className="mt-2 block">Displacement BCs</MicroLabel>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {fixedFaces.length > 0 && collapseLaterals(fixedFaces.map(b => b.face)).map((face, i) => (
              <span key={`fix${i}`} className={FIXED}>
                <Lock size={10} /> {face}: fixed (clamped)
              </span>
            ))}
            {rollerFaces.length > 0 && collapseLaterals(rollerFaces.map(b => b.face)).map((face, i) => (
              <span key={`rol${i}`} className={ROLLER}>
                <MoveHorizontal size={10} /> {face}: roller (confinement)
              </span>
            ))}
            {freeFaces.length > 0 && collapseLaterals(freeFaces).map((face, i) => (
              <span key={`free${i}`} className={COMPRESSION}>
                <MoveVertical size={10} /> {face}: free (settlement)
              </span>
            ))}
          </div>
        </>
      )}

      {(drainedFaces.length > 0 || sealedFaces.length > 0) && (
        <>
          <MicroLabel className="mt-2 block">Fluid boundary conditions</MicroLabel>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {drainedFaces.length > 0 && collapseLaterals(drainedFaces.map(b => b.face)).map((face, i) => (
              <span key={`dr${i}`} className={DRAINED}>
                <Droplets size={10} /> {face}: drained (p = 0)
              </span>
            ))}
            {sealedFaces.length > 0 && collapseLaterals(sealedFaces.map(b => b.face)).map((face, i) => (
              <span key={`sl${i}`} className={FIXED}>
                <Ban size={10} /> {face}: sealed
              </span>
            ))}
          </div>
        </>
      )}
    </>
  );
}
