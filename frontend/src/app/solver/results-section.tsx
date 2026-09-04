"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, BarChart3, Box } from "lucide-react";
import { ErrorBoundary } from "@/components/error-boundary";
import TimelineScrubber from "@/components/timeline-scrubber";
import { ChannelReadout, MicroLabel } from "@/components/ui/hud";
import { useStageStore } from "@/lib/stores/stage";
import { frameGapNotice } from "@/lib/frame-budget";
import { ANALYTICAL_SOLVER_TYPE } from "@/lib/terzaghi-solver";
import type { SpaceTimePlateProps } from "@/components/analysis/space-time-plate";
import type { SimConfig, SimStatus, SolverResults } from "@/types/solver";
import { Hint, Panel, SectionLabel } from "./config-panel";
import { formatSolverType } from "./status-readout";
import { persistenceHeadline, type PersistOutcome } from "./run-controls";

/**
 * Aviso honesto sobre o que NÃO foi guardado no navegador.
 *
 * O silêncio era o defeito: a malha de um reservatório real pede 8 a 12 MB e a
 * cota do domínio é ~5 MB, então a gravação falhava — e falhava parecendo
 * sucesso. Aqui o usuário lê o que não coube, o porquê, e o que acontece com o
 * painel por causa disso.
 */
function PersistenceNotice({ outcome }: { outcome: PersistOutcome }) {
  if (!outcome.warning) return null;
  return (
    <div
      data-testid="persistence-notice"
      role="status"
      className="flex gap-2.5 rounded-lg border border-warning bg-accent-warm-subtle p-3.5 text-[length:var(--text-sm)] leading-normal text-secondary"
    >
      <AlertTriangle size={18} aria-hidden="true" className="mt-px shrink-0 text-warning" />
      <p>
        <strong className="text-warning">{persistenceHeadline(outcome)}</strong>{" "}
        {outcome.warning}
      </p>
    </div>
  );
}

/** Estado de falha do carregamento assíncrono — não mostra chapa vazia falsa. */
function PlateLoadError() {
  return (
    <div className="flex h-full items-center justify-center p-5 text-center text-[length:var(--text-base)] text-error">
      Falha ao carregar a chapa espaço-tempo.
    </div>
  );
}

async function loadPlate(): Promise<{ default: ComponentType<SpaceTimePlateProps> }> {
  try {
    const mod = await import("@/components/analysis/space-time-plate");
    return { default: mod.SpaceTimePlate };
  } catch (err) {
    console.error("[SpaceTimePlate] Falha ao carregar o módulo:", err);
    return { default: PlateLoadError };
  }
}

const SpaceTimePlate = dynamic(loadPlate, {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-tertiary">
      Carregando chapa...
    </div>
  ),
});

/** Wireframe isométrico do bloco (12 arestas) para o estado vazio. */
function IsoWireframe() {
  const V: Record<string, [number, number]> = {
    a: [40, 78], b: [92, 96], c: [140, 78], d: [88, 60],
    e: [40, 30], f: [92, 48], g: [140, 30], h: [88, 12],
  };
  const edges: [keyof typeof V, keyof typeof V][] = [
    ["a", "b"], ["b", "c"], ["c", "d"], ["d", "a"],
    ["e", "f"], ["f", "g"], ["g", "h"], ["h", "e"],
    ["a", "e"], ["b", "f"], ["c", "g"], ["d", "h"],
  ];
  return (
    <svg viewBox="0 0 180 108" width={180} height={108} aria-hidden="true">
      {edges.map(([p, q], i) => (
        <line
          key={i}
          x1={V[p][0]} y1={V[p][1]} x2={V[q][0]} y2={V[q][1]}
          stroke="var(--border-strong)"
          strokeWidth={1}
        />
      ))}
      {Object.values(V).map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={1.6} fill="var(--text-disabled)" />
      ))}
    </svg>
  );
}

/** Parâmetros computados devolvidos pelo solver — nada é inventado aqui. */
function computedChannels(results: SolverResults) {
  const p = results.parameters;
  return [
    { label: "cv", value: (p.cv ?? 0).toExponential(3), unit: "m²/s" },
    { label: "H", value: (p.H ?? 0).toFixed(2), unit: "m" },
    { label: "dt", value: (p.num_steps ? p.total_time / p.num_steps : 0).toFixed(4), unit: "s" },
    { label: "E", value: ((p.E ?? 0) / 1e9).toFixed(2), unit: "GPa" },
    { label: "ν", value: (p.nu ?? 0).toFixed(3), unit: "" },
    { label: "P0", value: ((p.P0 ?? 0) / 1e6).toFixed(2), unit: "MPa" },
  ];
}

/* ═══════════════════════════════════════════════════════════════════════════
   Resultados
   ═══════════════════════════════════════════════════════════════════════════ */

export function ResultsSection({
  status,
  results,
  simId,
  config,
  persistence = null,
}: {
  status: SimStatus;
  results: SolverResults | null;
  simId: string | null;
  config: SimConfig;
  /** Veredito da gravação do resultado. `null` antes de qualquer execução. */
  persistence?: PersistOutcome | null;
}) {
  const timeSteps = results?.mesh?.time_steps ?? [];
  const lastStepIndex = Math.max(0, timeSteps.length - 1);
  const hasField = status === "completed" && !!results?.mesh && !!simId;

  /*
   * A causa é passada, não chutada. Este painel mostra o resultado que ACABOU
   * de sair do solver, então ele sabe quem o produziu: só o analítico permite
   * culpar o orçamento de amostras do navegador. Para um resultado vindo do
   * backend, quem cortou os quadros é desconhecido daqui — e a frase diz isso,
   * em vez de afirmar uma mecânica que não é a dele. Sem `meshLoading`: a malha
   * já está em mãos quando este componente desenha.
   */
  const samplingNotice = useMemo(
    () =>
      frameGapNotice({
        requestedSteps: config.timeSteps,
        availableFrames: results?.mesh?.time_steps?.length ?? 0,
        reason:
          results?.solver_type === ANALYTICAL_SOLVER_TYPE
            ? "densidade-da-malha"
            : "desconhecida",
        nodeCount: Math.floor((results?.mesh?.vertices?.length ?? 0) / 3),
        meshLoading: false,
      }),
    [results, config.timeSteps],
  );

  // O palco 3D é do layout raiz e nunca desmonta: a rota declara qual espécime
  // está em cena em vez de montar o próprio <Canvas>.
  const timestep = useStageStore((s) => s.timestep);
  const setSimulation = useStageStore((s) => s.setSimulation);
  const setTotalSteps = useStageStore((s) => s.setTotalSteps);
  const setTimestep = useStageStore((s) => s.setTimestep);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const rafRef = useRef<number | null>(null);
  const rafAccumRef = useRef<number>(0);
  const rafLastRef = useRef<number>(0);

  useEffect(() => {
    if (hasField && simId) {
      setSimulation(simId);
      setTotalSteps(lastStepIndex);
    } else {
      setSimulation(null);
      setTotalSteps(0);
    }
  }, [hasField, simId, lastStepIndex, setSimulation, setTotalSteps]);

  useEffect(
    () => () => {
      setSimulation(null);
      setTotalSteps(0);
    },
    [setSimulation, setTotalSteps],
  );

  // ── Reprodução (requestAnimationFrame, ~2 fps × velocidade) ──
  useEffect(() => {
    if (!isPlaying || lastStepIndex < 1) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    rafLastRef.current = 0;
    rafAccumRef.current = 0;
    const frameInterval = 500 / playbackSpeed;
    const tick = (now: number) => {
      if (rafLastRef.current === 0) rafLastRef.current = now;
      rafAccumRef.current += now - rafLastRef.current;
      rafLastRef.current = now;
      if (rafAccumRef.current >= frameInterval) {
        rafAccumRef.current = 0;
        const current = useStageStore.getState().timestep;
        if (current >= lastStepIndex) setIsPlaying(false);
        else setTimestep(current + 1);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying, playbackSpeed, lastStepIndex, setTimestep]);

  const handlePlayPause = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && useStageStore.getState().timestep >= lastStepIndex) setTimestep(0);
      return !prev;
    });
  }, [lastStepIndex, setTimestep]);

  const handleStepForward = useCallback(() => {
    setIsPlaying(false);
    setTimestep(Math.min(lastStepIndex, useStageStore.getState().timestep + 1));
  }, [lastStepIndex, setTimestep]);

  const handleStepBackward = useCallback(() => {
    setIsPlaying(false);
    setTimestep(Math.max(0, useStageStore.getState().timestep - 1));
  }, [setTimestep]);

  const handleStepChange = useCallback(
    (i: number) => {
      setIsPlaying(false);
      setTimestep(i);
    },
    [setTimestep],
  );

  const handleSpeedChange = useCallback((sp: number) => setPlaybackSpeed(sp), []);

  /* ── Vazio: nenhuma execução ainda (só em repouso, como antes) ── */
  if (!hasField || !results) {
    if (status !== "idle") return null;
    return (
      <Panel title="Resultado vs Analítico" icon={<BarChart3 size={16} className="text-tertiary" />}>
        <div className="flex flex-col items-center justify-center gap-4 py-8">
          <IsoWireframe />
          <MicroLabel>sem dados · execute uma simulação</MicroLabel>
        </div>
      </Panel>
    );
  }

  const badge = formatSolverType(results.solver_type ?? "");
  const hasProbes = (results.probes?.probe_lines?.length ?? 0) > 0;

  return (
    <>
      {persistence && <PersistenceNotice outcome={persistence} />}

      <Panel title="Campo no palco" icon={<Box size={16} className="text-tertiary" />}>
        <p className="mb-4 text-[length:var(--text-sm)] leading-normal text-secondary">
          A malha resolvida está em cena no palco 3D da Sala de Controle —{" "}
          <span className="font-mono text-accent">{badge.label}</span>. O trilho de tempo
          do rodapé e o cursor abaixo comandam o mesmo passo.
        </p>

        {timeSteps.length > 1 && (
          <TimelineScrubber
            timeSteps={timeSteps}
            currentStepIndex={Math.min(timestep, lastStepIndex)}
            isPlaying={isPlaying}
            playbackSpeed={playbackSpeed}
            solverSteps={config.timeSteps}
            samplingNotice={samplingNotice}
            totalTime={config.totalTime}
            onStepChange={handleStepChange}
            onPlayPause={handlePlayPause}
            onStepForward={handleStepForward}
            onStepBackward={handleStepBackward}
            onSpeedChange={handleSpeedChange}
          />
        )}

        {results.parameters && (
          <div className="mt-5">
            <SectionLabel>Parâmetros computados</SectionLabel>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
              {computedChannels(results).map((p) => (
                <div key={p.label} className="rounded-md border border-subtle bg-elevated px-3 py-2">
                  <ChannelReadout
                    label={p.label}
                    value={p.value}
                    unit={p.unit || undefined}
                    align="left"
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>

      {hasProbes && (
        <Panel
          title="Chapa espaço-tempo — sonda central"
          icon={<BarChart3 size={16} className="text-tertiary" />}
        >
          <div className="h-[440px]">
            <ErrorBoundary name="Chapa espaço-tempo">
              <SpaceTimePlate
                probe={
                  results.probes.probe_lines[0] ?? { positions: [], timesteps: [] }
                }
              />
            </ErrorBoundary>
          </div>
          <Hint>
            Tempo no eixo horizontal, profundidade no vertical (topo em cima), cor no
            campo escolhido na barra de telemetria. Arraste o cursor da chapa — ou use
            as setas com ele em foco — para comandar o passo: o palco 3D e o trilho de
            tempo seguem o mesmo instante.
          </Hint>
        </Panel>
      )}
    </>
  );
}
