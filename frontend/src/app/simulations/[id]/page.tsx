'use client';

import { useState, useEffect, useRef, useCallback, useMemo, Component, type ReactNode } from 'react';
import { useParams, useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { AlertTriangle, PanelLeft, PanelRight, BarChart3, ChevronDown, ChevronUp, Grid3X3, Lock, MoveHorizontal, MoveVertical, Droplets, Ban, Timer, Ruler, Hash, Eye, Target } from 'lucide-react';
import { useSimulation } from '@/hooks/use-simulation';
import { apiClient } from '@/lib/api-client';
import { readMeshFromCache } from '@/lib/mesh-store';
import { frameGapNotice, type FrameGapReason } from '@/lib/frame-budget';
import { ErrorBoundary } from '@/components/error-boundary';
import { Spinner } from '@/components/ui/loading';
import { useStageIntent } from '@/hooks/use-stage-intent';
import { useStageStore, type StageField } from '@/lib/stores/stage';
import { GlassPanel, MicroLabel } from '@/components/ui/hud';
import { OfflineInstrument } from '@/components/ui/offline-instrument';
import { cn } from '@/lib/utils';
import type { Simulation, SimulationStatus } from '@/types/simulation';

/* ------------------------------------------------------------------ */
/*  FEM Element type presets (must match _store.ts IDs)                */
/* ------------------------------------------------------------------ */

const ELEMENT_SUFFIXES = [
  { suffix: 'tet4',  label: 'Tet4',   fullName: 'Tetraedro Linear (4 nós)',        nodes: 4,  order: 'Linear' },
  { suffix: 'tet10', label: 'Tet10',  fullName: 'Tetraedro Quadrático (10 nós)',   nodes: 10, order: 'Quadrático' },
  { suffix: 'hex8',  label: 'Hex8',   fullName: 'Hexaedro Trilinear (8 nós)',      nodes: 8,  order: 'Linear' },
  { suffix: 'hex27', label: 'Hex27',  fullName: 'Hexaedro Lagrangiano (27 nós)',   nodes: 27, order: 'Quadrático' },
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

const STATUS_LABELS: Record<SimulationStatus, string> = {
  completed: 'Concluída',
  running: 'Executando',
  pending: 'Pendente',
  failed: 'Falhou',
};

const STATUS_DOT_CLASS: Record<SimulationStatus, string> = {
  completed: 'bg-success',
  running: 'bg-running',
  pending: 'bg-pending',
  failed: 'bg-error',
};

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface MeshData {
  vertices: number[];
  cells: number[];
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

const Fallback = () => (
  <div className="flex h-full items-center justify-center">
    <Spinner size={24} />
  </div>
);

/* Dynamic import (ssr: false) da chapa espaço-tempo — desenha com
 * `interpolateTurbo` e lê a store, então não roda no servidor. O viewer 3D
 * (`vtk-viewer.tsx`) NÃO é mais montado por esta rota — o palco persistente
 * (`FieldStage`, camada raiz) desenha o campo a partir da store. Nem por esta
 * nem por nenhuma outra: `/solver` também declara intenção de palco em vez de
 * montar viewer próprio. O que sobrevive de `vtk-viewer.tsx` é a `VtkScene`,
 * que o `FieldStage` monta dentro do `<Canvas>` único do layout raiz. */
const SpaceTimePlate = dynamic(
  () => import('@/components/analysis/space-time-plate').then(m => m.SpaceTimePlate),
  { ssr: false, loading: Fallback },
);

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
            <p className="text-[length:var(--text-sm)] font-medium text-warning">{this.props.name} indisponível</p>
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

function fieldMinMax(data: number[]): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  for (const v of data) { if (v < min) min = v; if (v > max) max = v; }
  return { min, max };
}

/** Largura mínima (px) do palco antes de recolher os painéis por padrão —
 *  abaixo disso, quem cede espaço são os painéis, nunca o campo (piso duro
 *  de 560px de largura útil a 1024px de viewport). */
const WIDE_STAGE_BREAKPOINT = 1280;

function useIsWideStage(breakpointPx: number): boolean {
  const [isWide, setIsWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${breakpointPx}px)`);
    const update = () => setIsWide(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [breakpointPx]);
  return isWide;
}

/** Botão de instrumento: alvo ≥ 36px, hover/focus só em CSS. */
function PanelToggle({
  onClick,
  title,
  children,
  active,
  className,
}: {
  onClick: () => void;
  title: string;
  children: ReactNode;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={cn(
        'flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-subtle bg-elevated text-secondary transition-colors hover:bg-hover hover:text-primary focus-visible:bg-hover',
        active && 'border-accent bg-accent text-[color:var(--bg-base)] hover:bg-accent-hover hover:text-[color:var(--bg-base)]',
        className,
      )}
    >
      {children}
    </button>
  );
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
  const [activeField, setActiveField] = useState('displacement');
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  // Carregar não é ausente. A malha vem de um efeito próprio que começa
  // limpando `meshData`; sem este estado, a janela de 1 a 2 s da regeneração
  // ficava indistinguível de "a malha não chegou" (DESIGN.md §5.6).
  const [meshLoading, setMeshLoading] = useState(true);
  const [probeData, setProbeData] = useState<ProbeLineData[] | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [activeProbeId, setActiveProbeId] = useState<string | null>(null);
  /* O campo da chapa vem da store (barra de telemetria); esta rota não guarda
   * mais um campo local só para a sonda. */
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /* ---- Painéis: recolhidos por padrão abaixo de 1280px — o campo nunca cede. ---- */
  const isWideStage = useIsWideStage(WIDE_STAGE_BREAKPOINT);
  const isWideStageRef = useRef(isWideStage);
  useEffect(() => { isWideStageRef.current = isWideStage; }, [isWideStage]);

  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [probesPanelOpen, setProbesPanelOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const narrowDefaultAppliedRef = useRef(false);
  // Aplicado uma única vez, no primeiro mount — lê `matchMedia` diretamente
  // (não a `isWideStage` do hook irmão) para não depender da ordem de
  // flush de dois efeitos: `isWideStage` só reflete o valor real DEPOIS de
  // um re-render, e por essa janela o guard de "aplicar uma vez" fechava os
  // painéis mesmo em telas largas. Ler `matchMedia` aqui resolve no mesmo
  // commit, sem essa corrida.
  useEffect(() => {
    if (narrowDefaultAppliedRef.current) return;
    narrowDefaultAppliedRef.current = true;
    const wide = window.matchMedia(`(min-width: ${WIDE_STAGE_BREAKPOINT}px)`).matches;
    if (!wide) {
      setLeftPanelOpen(false);
      setRightPanelOpen(false);
    }
  }, []);

  /* ---- Reset all visualization state when simulation ID changes ---- */
  useEffect(() => {
    // Clear stale data immediately so the UI shows loading state
    setMeshData(null);
    setMeshLoading(true);
    setProbeData(null);
    setActiveProbeId(null);
    setIsPlaying(false);
    setActiveField('displacement');
    setSimulationStore(id ?? null);
  }, [id, setSimulationStore]);

  /* ---- Load mesh + probe data (sequential: seed server → fetch mesh → fetch probes) ---- */
  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    const applyMesh = (md: MeshData) => {
      if (cancelled) return;
      setMeshData(md);
      const f = Object.keys(md.fields ?? {});
      if (f.length > 0) setActiveField(f[0]);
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
          const probes = parsed.probe_lines ?? (Array.isArray(parsed) ? parsed : []);
          if (probes.length > 0) {
            setProbeData(probes);
            setActiveProbeId(probes[0].id);
            if (isWideStageRef.current) setProbesPanelOpen(true);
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
      const simData = simulation ?? (() => {
        try {
          const raw = localStorage.getItem(`poro3d_sim_${id}`);
          if (raw) { const p = JSON.parse(raw); return p.data ?? p; }
        } catch { /* ignore */ }
        return null;
      })();

      if (simData) {
        try {
          await fetch(`/api/v1/simulations/${id}/mesh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ simulation: simData }),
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
        if (lines.length > 0) {
          setActiveProbeId(lines[0].id);
          if (isWideStageRef.current) setProbesPanelOpen(true);
        }
      } catch (err) {
        if (cancelled) return;
        console.error('[ProbeData] API failed, checking localStorage:', err);
        if (!loadProbesFromLocalStorage()) {
          setProbeError(err instanceof Error ? err.message : 'Falha ao carregar dados da sonda');
          setProbeData(null);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [id, simulation, setTimestepStore]);

  /* ---- Derived ---- */
  const timeSteps = meshData?.time_steps ?? [];
  const totalSteps = timeSteps.length;
  const maxStepIndex = Math.max(0, totalSteps - 1);
  const currentStepIndex = Math.min(timestep, maxStepIndex);

  /**
   * A lacuna entre os passos PEDIDOS e os quadros que existem.
   *
   * Rodar Volve com 50 passos abre com 7 quadros: o solver calcula os campos
   * por nó só num orçamento de amostras, e uma malha de 46.965 nós o esgota em
   * 7 instantes. A regeneração não desfaz isso (mesma função, mesma entrada),
   * então a única saída honesta é DIZER — aqui e no trilho de tempo.
   *
   * A causa é atribuída pelo estado da execução, nunca chutada: só uma
   * execução concluída pode culpar a densidade da malha.
   */
  const avisoDeQuadros = useMemo(() => {
    if (!simulation) return null;
    const reason: FrameGapReason =
      simulation.status === 'completed'
        ? 'densidade-da-malha'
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

  useEffect(() => {
    setFieldStore(STAGE_FIELD_MAP[activeField] ?? 'displacement');
  }, [activeField, setFieldStore]);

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

  /* ---- Playback — avança o passo da STORE (única fonte de verdade,
   *  compartilhada com o TimeRail global). Lê o estado fresco a cada tick via
   *  `getState()` para não recriar o intervalo a cada passo. ---- */
  useEffect(() => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    if (!isPlaying || totalSteps <= 1) return;
    const ms = 500 / playbackSpeed;
    intervalRef.current = setInterval(() => {
      const store = useStageStore.getState();
      const next = store.timestep + 1;
      if (next > maxStepIndex) { setIsPlaying(false); return; }
      store.setTimestep(next);
    }, ms);
    return () => { if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; } };
  }, [isPlaying, playbackSpeed, maxStepIndex, totalSteps]);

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
        <div className="pointer-events-auto absolute inset-0 z-20 flex items-center justify-center p-6">
          <GlassPanel className="flex flex-col items-center gap-3 px-6 py-5">
            <Spinner size={40} />
            <span className="text-[length:var(--text-base)] text-tertiary">Carregando simulação…</span>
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

    return (
      <div className="relative h-full w-full">
        <ElementBarDock variantsForBar={variantsForBar} activeElem={activeElem} router={router} />
        <div className="pointer-events-auto absolute inset-0 z-20 flex items-center justify-center p-6">
          <GlassPanel className="max-w-[560px] p-5">
            <OfflineInstrument
              resource="Simulação"
              message={error?.message ?? 'Simulação não encontrada ou falha ao carregar.'}
            />
            <details className="group mt-3">
              <summary className="cursor-pointer text-[length:var(--text-xs)] text-tertiary select-none">
                Informações de depuração (copie e cole)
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
                title="Clique para copiar"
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
      ? `Concluída em ${new Date(simulation.completed_at).toLocaleDateString('pt-BR')}`
      : undefined;

  const activeProbe = probeData?.find(p => p.id === activeProbeId) ?? probeData?.[0] ?? null;

  /* ================================================================ */
  /*  RENDER — o viewer 3D é o palco persistente (layout raiz); esta    */
  /*  rota só desenha os instrumentos flutuantes sobre ele.             */
  /* ================================================================ */

  return (
    <ErrorBoundary name="Simulation Viewer">
      <div className="relative h-full w-full">
        {/* ======== COLUNA ESQUERDA: elemento FEM + árvore ======== */}
        <div className="pointer-events-auto absolute top-4 left-4 z-20 flex max-h-[55%] flex-col items-start gap-3">
          <ElementBarDock variantsForBar={variantsForBar} activeElem={activeElem} router={router} />
          {leftPanelOpen ? (
            <GlassPanel className="flex min-h-0 w-[168px] flex-1 flex-col overflow-hidden xl:w-[220px]">
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-subtle px-2">
                <MicroLabel>Árvore</MicroLabel>
                <PanelToggle onClick={() => setLeftPanelOpen(false)} title="Recolher árvore da simulação" className="h-6 w-6">
                  <PanelLeft size={13} />
                </PanelToggle>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                <SafeBoundary name="SimulationTree">
                  <SimulationTree simulation={simulation} activeField={activeField} onFieldSelect={setActiveField} />
                </SafeBoundary>
              </div>
            </GlassPanel>
          ) : (
            <PanelToggle onClick={() => setLeftPanelOpen(true)} title="Expandir árvore da simulação">
              <PanelLeft size={14} />
            </PanelToggle>
          )}
        </div>

        {/* ======== COLUNA DIREITA: propriedades + sondas ======== */}
        <div className="pointer-events-auto absolute top-4 right-4 z-20 flex max-h-[70%] flex-col items-end gap-3">
          {rightPanelOpen ? (
            <GlassPanel className="flex min-h-0 w-[200px] flex-1 flex-col overflow-hidden xl:w-[260px]">
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-subtle px-2">
                <MicroLabel>Propriedades</MicroLabel>
                <PanelToggle onClick={() => setRightPanelOpen(false)} title="Recolher propriedades" className="h-6 w-6">
                  <PanelRight size={13} />
                </PanelToggle>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                <SafeBoundary name="Properties">
                  <PropertiesPanel
                    simulation={simulation}
                    fieldMin={currentFieldMin}
                    fieldMax={currentFieldMax}
                    activeField={activeField}
                    maxDisplacement={maxDisplacement}
                    maxPressure={maxPressure}
                    maxVonMises={maxVonMises}
                  />
                </SafeBoundary>
              </div>
            </GlassPanel>
          ) : (
            <PanelToggle onClick={() => setRightPanelOpen(true)} title="Expandir propriedades">
              <PanelRight size={14} />
            </PanelToggle>
          )}

          {probesPanelOpen && (
            <GlassPanel className="flex min-h-0 w-[240px] flex-1 flex-col overflow-hidden xl:w-[360px]">
              <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-subtle px-2">
                <MicroLabel className="shrink-0">Sondas</MicroLabel>
                {probeData && probeData.length > 0 && (
                  <select
                    value={activeProbeId ?? ''}
                    onChange={(e) => setActiveProbeId(e.target.value)}
                    aria-label="Sonda ativa"
                    className="min-w-0 flex-1 rounded-sm border border-subtle bg-elevated px-1.5 py-1 text-[length:var(--text-xs)] text-secondary"
                  >
                    {probeData.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                )}
              </div>
              <div className="min-h-[160px] flex-1 overflow-hidden">
                {probeError ? (
                  <div className="flex h-full items-center justify-center p-4 text-center font-mono text-[length:var(--text-xs)] text-error">
                    <div>
                      <div className="font-semibold">Erro ao carregar dados da sonda</div>
                      <div className="mt-1 text-tertiary">{probeError}</div>
                    </div>
                  </div>
                ) : (
                  <SafeBoundary name="Chapa espaço-tempo">
                    <SpaceTimePlate
                      probe={activeProbe ?? { positions: [], timesteps: [] }}
                    />
                  </SafeBoundary>
                )}
              </div>
            </GlassPanel>
          )}
        </div>

        {/* ======== ETIQUETA DE INSTRUMENTO: nome, status, BCs (canto inferior esquerdo) ======== */}
        <GlassPanel
          as="aside"
          className="pointer-events-auto absolute bottom-4 left-4 z-20 flex max-h-[42%] w-full max-w-[300px] flex-col overflow-hidden"
        >
          <details open className="group flex min-h-0 flex-col">
            <summary className="flex shrink-0 cursor-pointer list-none items-center gap-2 border-b border-subtle px-3 py-2">
              <span className={cn('h-2 w-2 shrink-0 rounded-full', STATUS_DOT_CLASS[simulation.status])} />
              <span className="min-w-0 flex-1 truncate text-[length:var(--text-base)] font-semibold text-primary">
                {simulation.name}
              </span>
              <ChevronDown size={14} className="shrink-0 text-tertiary transition-transform group-open:rotate-180" />
            </summary>
            <div className="min-h-0 overflow-y-auto px-3 py-2.5">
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
                <span className="inline-flex items-center gap-1"><Timer size={11} /> {simulation.solver_settings?.total_time}s</span>
                <span className="inline-flex items-center gap-1"><Ruler size={11} /> {simulation.solver_settings?.time_steps} passos</span>
                <span
                  className="inline-flex items-center gap-1"
                  title="Malha-alvo do solver de elementos finitos (FEniCSx), derivada do tamanho de elemento configurado. É o total que o FEM resolveria — não o que é renderizado no palco."
                >
                  <Hash size={11} /> {simulation.solver_settings?.mesh_elements?.toLocaleString() ?? '—'} elem. (alvo FEM)
                </span>
                <span
                  className="inline-flex items-center gap-1"
                  title="Malha de visualização do palco (solver analítico). É uma representação da geometria, não os elementos-alvo do FEM."
                >
                  <Eye size={11} /> {meshShownStats(meshData)?.nodes.toLocaleString() ?? '—'} nós · {meshShownStats(meshData)?.faces.toLocaleString() ?? '—'} faces (exibidos)
                </span>
                <span className="inline-flex items-center gap-1"><Target size={11} /> tol={simulation.solver_settings?.convergence_tolerance?.toExponential(0)}</span>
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
            </div>
          </details>
        </GlassPanel>

        {/* ======== TRANSPORTE: scrubber da linha do tempo (centro-inferior) ======== */}
        <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center">
          <div className="pointer-events-auto w-[min(620px,100%)] overflow-hidden rounded-lg border border-subtle shadow-lg">
            <TimelineScrubber
              timeSteps={timeSteps}
              currentStepIndex={currentStepIndex}
              isPlaying={isPlaying}
              playbackSpeed={playbackSpeed}
              solverSteps={simulation.solver_settings?.time_steps}
              samplingNotice={avisoDeQuadros}
              totalTime={simulation.solver_settings?.total_time}
              onStepChange={handleStepChange}
              onPlayPause={handlePlayPause}
              onStepForward={handleStepForward}
              onStepBackward={handleStepBackward}
              onSpeedChange={handleSpeedChange}
            />
          </div>
        </div>

        {/* ======== FERRAMENTAS: sondas + log (canto inferior direito) ======== */}
        <div className="pointer-events-auto absolute right-4 bottom-4 z-20 flex flex-col items-end gap-2">
          {logOpen && (
            <div className="w-[min(420px,80vw)] overflow-hidden rounded-lg border border-subtle shadow-lg">
              <LogPanel simulation={simulation} isCollapsed={false} onToggleCollapse={() => setLogOpen(false)} />
            </div>
          )}
          <div className="flex items-center gap-2">
            <PanelToggle
              onClick={() => setProbesPanelOpen((v) => !v)}
              title={probesPanelOpen ? 'Ocultar gráfico de sondas' : 'Mostrar gráfico de sondas'}
              active={probesPanelOpen}
            >
              <BarChart3 size={15} />
            </PanelToggle>
            <PanelToggle
              onClick={() => setLogOpen((v) => !v)}
              title={logOpen ? 'Ocultar log de saída' : 'Mostrar log de saída'}
              active={logOpen}
            >
              {logOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
            </PanelToggle>
          </div>
        </div>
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
      <MicroLabel className="shrink-0">Elemento FEM</MicroLabel>
      <div className="flex flex-wrap gap-1">
        {variantsForBar.variants.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => { if (!v.isActive) router.push(`/simulations/${v.id}`); }}
            title={`${v.fullName} — ${v.order}, ${v.nodes} nós/elemento`}
            className={cn(
              'rounded-sm border px-2.5 py-1 font-mono text-[length:var(--text-xs)] whitespace-nowrap transition-colors',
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
          {activeElem.fullName} · {activeElem.nodes} nós/elem · {activeElem.order}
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
          <MicroLabel className="mt-2 block">Carregamento</MicroLabel>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {tractionBcs.map((bc, i) => {
              const val = typeof bc.value === 'number' ? bc.value : 0;
              const label = val < 0 ? 'compressão' : 'tração';
              return (
                <span key={`t${i}`} className={COMPRESSION}>
                  {`σ_zz = ${val.toExponential(2)} Pa (${label} em ${bc.face})`}
                </span>
              );
            })}
          </div>
        </>
      )}

      {dispBcs.length > 0 && (
        <>
          <MicroLabel className="mt-2 block">BCs de Deslocamento</MicroLabel>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {fixedFaces.length > 0 && collapseLaterals(fixedFaces.map(b => b.face)).map((face, i) => (
              <span key={`fix${i}`} className={FIXED}>
                <Lock size={10} /> {face}: fixa (engastada)
              </span>
            ))}
            {rollerFaces.length > 0 && collapseLaterals(rollerFaces.map(b => b.face)).map((face, i) => (
              <span key={`rol${i}`} className={ROLLER}>
                <MoveHorizontal size={10} /> {face}: roller (confinamento)
              </span>
            ))}
            {freeFaces.length > 0 && collapseLaterals(freeFaces).map((face, i) => (
              <span key={`free${i}`} className={COMPRESSION}>
                <MoveVertical size={10} /> {face}: livre (recalque)
              </span>
            ))}
          </div>
        </>
      )}

      {(drainedFaces.length > 0 || sealedFaces.length > 0) && (
        <>
          <MicroLabel className="mt-2 block">BCs de Fluido</MicroLabel>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {drainedFaces.length > 0 && collapseLaterals(drainedFaces.map(b => b.face)).map((face, i) => (
              <span key={`dr${i}`} className={DRAINED}>
                <Droplets size={10} /> {face}: drenada (p = 0)
              </span>
            ))}
            {sealedFaces.length > 0 && collapseLaterals(sealedFaces.map(b => b.face)).map((face, i) => (
              <span key={`sl${i}`} className={FIXED}>
                <Ban size={10} /> {face}: selada
              </span>
            ))}
          </div>
        </>
      )}
    </>
  );
}
