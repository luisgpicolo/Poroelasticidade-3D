"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useRef, useEffect, useCallback } from "react";
import { Plus, FlaskConical, Trash2 } from "lucide-react";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import { useSimulations, useDeleteSimulation } from "@/hooks/use-simulation";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { MicroLabel } from "@/components/ui/hud";
import { OfflineInstrument } from "@/components/ui/offline-instrument";
import { cn } from "@/lib/utils";
import type { SimulationStatus } from "@/types/simulation";

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const STATUS_FILTERS = [
  { value: "all", label: "Todas" },
  { value: "completed", label: "Concluída" },
  { value: "running", label: "Executando" },
  { value: "pending", label: "Pendente" },
  { value: "failed", label: "Falhou" },
] as const;

const STATUS_LABELS: Record<SimulationStatus, string> = {
  completed: "Concluída",
  running: "Executando",
  pending: "Pendente",
  failed: "Falhou",
};

/** Classes de cor por status — só tokens (mapeados em globals.css `@theme`). */
const STATUS_DOT_CLASS: Record<SimulationStatus, string> = {
  completed: "bg-success",
  running: "bg-running",
  pending: "bg-pending",
  failed: "bg-error",
};

/** Cor de acento por status para o `Drilldown` (recebe uma string de cor, não classe). */
const STATUS_ACCENT_VAR: Record<SimulationStatus, string> = {
  completed: "var(--status-success)",
  running: "var(--status-running)",
  pending: "var(--status-pending)",
  failed: "var(--status-error)",
};

const COLUMNS = [
  { label: "Nome", flexClass: "flex-[2.5]" },
  { label: "Status", flexClass: "flex-[0.8]" },
  { label: "Geometria", flexClass: "flex-[1.5]" },
  { label: "Criada", flexClass: "flex-[1.2]" },
  { label: "", flexClass: "flex-[0.4]" },
] as const;

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function formatGeometry(
  type: string,
  params?: Record<string, number>,
): string {
  if (!params) return type;
  const dims = Object.values(params);
  if (dims.length === 3) {
    return `${type} ${dims[0]}×${dims[1]}×${dims[2]}m`;
  }
  return type;
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return "agora mesmo";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `há ${days} d`;
  const months = Math.floor(days / 30);
  if (months < 12) return `há ${months} ${months === 1 ? "mês" : "meses"}`;
  const years = Math.floor(months / 12);
  return `há ${years} ${years === 1 ? "ano" : "anos"}`;
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function SimulationsPage() {
  // Era `specimen: "gallery"`, um modo que nunca foi implementado — o palco
  // tratava igual a "current" e carregava a malha da simulacao corrente
  // atras de um vidro que cobre 84% da tela. Esta rota e uma lista; as
  // miniaturas dela sao proprias.
  useStageIntent({ specimen: "none", hud: "minimal", surface: "glass-full" });

  const router = useRouter();
  const [activeFilter, setActiveFilter] = useState<SimulationStatus | "all">(
    "all",
  );
  const { data: simulations, isLoading, error } = useSimulations();
  const deleteSimulation = useDeleteSimulation();
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [expandedSim, setExpandedSim] = useState<string | null>(null);

  /* ---------- filter pill indicator refs ---------- */
  const pillContainerRef = useRef<HTMLDivElement>(null);
  const pillRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  const updateIndicator = useCallback(() => {
    const btn = pillRefs.current.get(activeFilter);
    const container = pillContainerRef.current;
    if (btn && container) {
      const cr = container.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      setIndicator({ left: br.left - cr.left, width: br.width });
    }
  }, [activeFilter]);

  useEffect(() => {
    updateIndicator();
    window.addEventListener("resize", updateIndicator);
    return () => window.removeEventListener("resize", updateIndicator);
  }, [updateIndicator]);

  /* ---------- data ---------- */
  const filtered =
    activeFilter === "all"
      ? simulations
      : simulations?.filter((s) => s.status === activeFilter);

  function handleDelete(e: React.MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    setDeleteTarget(id);
  }

  function confirmDelete() {
    if (deleteTarget) {
      deleteSimulation.mutate(deleteTarget);
      setDeleteTarget(null);
    }
  }

  /* ---------- render ---------- */
  return (
    <div className="flex flex-col">
      {/* ---- Header ---- */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-[length:var(--text-xl)] leading-[1.3] font-semibold text-primary">
            Simulações
          </h1>
          <p className="mt-1 text-[length:var(--text-base)] text-tertiary">
            Gerencie e monitore suas simulações poroelásticas
          </p>
        </div>

        <Link
          href="/simulations/new"
          data-liquid=""
          className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-md bg-accent px-3.5 text-[length:var(--text-base)] font-medium text-[color:var(--bg-base)] no-underline transition-opacity hover:opacity-85 focus-visible:opacity-85"
        >
          <Plus size={15} strokeWidth={2.2} />
          Nova Simulação
        </Link>
      </div>

      {/* ---- Help drilldown ---- */}
      <div className="mt-3 mb-1">
        <Drilldown
          expanded={expandedSim === "__help"}
          onToggle={() => setExpandedSim(expandedSim === "__help" ? null : "__help")}
          accentColor="var(--accent-primary)"
          detail={
            <DrilldownSection>
              <p className="m-0 text-[length:var(--text-base)] leading-relaxed text-secondary">
                Cada simulação representa uma execução do solver poroelástico com parâmetros específicos. O status indica o progresso: <strong className="text-success">Concluída</strong> significa que o solver terminou com sucesso e os resultados estão disponíveis para visualização 3D. <strong className="text-running">Executando</strong> significa que o solver está processando — você pode acompanhar o progresso em tempo real. <strong className="text-error">Falhou</strong> indica um erro (parâmetros inválidos, timeout, etc). Clique em qualquer simulação para ver detalhes e expandir a configuração.
              </p>
            </DrilldownSection>
          }
        >
          <span className="cursor-pointer text-[length:var(--text-sm)] text-tertiary">
            Clique em uma simulação para explorar seus detalhes
          </span>
        </Drilldown>
      </div>

      {/* ---- Filter pills ---- */}
      <div
        ref={pillContainerRef}
        className="relative mt-6 flex items-center gap-0.5"
      >
        {/* sliding indicator — posição/largura calculadas via DOM, inevitavelmente dinâmicas */}
        <div
          aria-hidden
          className="pointer-events-none absolute top-0 h-full rounded-md border-l-2 border-accent bg-active transition-[left,width] duration-200 ease-out"
          style={{ left: indicator.left, width: indicator.width }}
        />
        {STATUS_FILTERS.map((f) => {
          const isActive = activeFilter === f.value;
          return (
            <button
              key={f.value}
              ref={(el) => {
                if (el) pillRefs.current.set(f.value, el);
              }}
              onClick={() =>
                setActiveFilter(f.value as SimulationStatus | "all")
              }
              data-liquid=""
              className={cn(
                "relative z-[1] min-h-[36px] rounded-md border-none bg-transparent px-3.5 text-[length:var(--text-base)] font-medium",
                isActive
                  ? "cursor-default text-primary"
                  : "cursor-pointer text-secondary hover:bg-hover",
              )}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* ---- Loading skeleton ---- */}
      {isLoading && (
        <div className="mt-5">
          <div className="flex h-8 items-center gap-2 px-4">
            {COLUMNS.map((c, i) => (
              <div key={i} className={c.flexClass}>
                <div className="h-2 w-12 rounded-sm bg-hover" />
              </div>
            ))}
          </div>
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="animate-pulse flex h-11 items-center gap-2 border-b border-subtle px-4"
            >
              <div className="flex-[2.5]">
                <div className="h-2.5 rounded-sm bg-hover" style={{ width: `${60 + i * 12}px` }} />
              </div>
              <div className="flex-[0.8]">
                <div className="h-2 w-2 rounded-full bg-hover" />
              </div>
              <div className="flex-[1.5]">
                <div className="h-2.5 w-20 rounded-sm bg-hover" />
              </div>
              <div className="flex-[1.2]">
                <div className="h-2.5 w-11 rounded-sm bg-hover" />
              </div>
              <div className="flex-[0.4]" />
            </div>
          ))}
        </div>
      )}

      {/* ---- Error state ---- */}
      {error && (
        <div className="mt-6">
          <OfflineInstrument
            resource="Lista de simulações"
            message="Falha ao carregar as simulações. Verifique se o backend está em execução."
          />
        </div>
      )}

      {/* ---- Table ---- */}
      {filtered && filtered.length > 0 && (
        <div className="mt-5">
          {/* column headers */}
          <div className="flex h-8 items-center gap-2 px-4">
            {COLUMNS.map((c, i) => (
              <span key={i} className={c.flexClass}>
                <MicroLabel>{c.label}</MicroLabel>
              </span>
            ))}
          </div>

          {/* rows */}
          {filtered.map((sim, idx) => {
            const statusAccent = STATUS_ACCENT_VAR[sim.status] ?? "var(--text-tertiary)";

            const geoParams = sim.geometry_parameters ?? {};
            const geoKeys = Object.keys(geoParams);
            const geoDims = geoKeys.length === 3
              ? `${Object.values(geoParams)[0]} × ${Object.values(geoParams)[1]} × ${Object.values(geoParams)[2]} m`
              : formatGeometry(sim.geometry_type, sim.geometry_parameters);

            return (
              <Drilldown
                key={sim.id}
                expanded={expandedSim === sim.id}
                onToggle={() => setExpandedSim(expandedSim === sim.id ? null : sim.id)}
                accentColor={statusAccent}
                detail={
                  <>
                    <DrilldownSection title="Configuração">
                      <div className="grid grid-cols-1 gap-3 text-[length:var(--text-base)] sm:grid-cols-2">
                        <div>
                          <span className="text-tertiary">Geometria: </span>
                          <span className="font-mono text-primary">
                            {sim.geometry_type} ({geoDims})
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Dimensões do bloco de rocha simulado (comprimento × largura × altura)
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">E (Young): </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.young_modulus?.toExponential(2) ?? "—"} Pa
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Rigidez da rocha — quanto maior, mais resistente à deformação
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">ν (Poisson): </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.poisson_ratio ?? "—"}
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Expansão lateral quando comprimida (0 = nenhuma, 0.5 = incompressível)
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">k (Permeabilidade): </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.permeability?.toExponential(2) ?? "—"} m/s
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Facilidade com que o fluido percola pela rocha
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">Coef. de Biot: </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.biot_coefficient ?? "—"}
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Acoplamento entre pressão de poro e tensão mecânica (0 a 1)
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">Porosidade: </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.porosity ?? "—"}
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Fração de vazios na rocha (0 = sólido puro, 1 = totalmente poroso)
                          </div>
                        </div>
                      </div>
                      <div className="mt-2.5 rounded-md border border-subtle bg-elevated px-2.5 py-2">
                        <span className="text-[length:var(--text-xs)] text-tertiary">
                          E = rigidez da rocha, ν = expansão lateral, k = permeabilidade
                        </span>
                      </div>
                    </DrilldownSection>

                    <DrilldownSection title="Status">
                      <div className="mb-2 flex items-center gap-3 text-[length:var(--text-base)]">
                        <span className={cn("h-2 w-2 shrink-0 rounded-full", STATUS_DOT_CLASS[sim.status])} />
                        <span className="font-medium text-primary">
                          {STATUS_LABELS[sim.status]}
                        </span>
                        {sim.error_message && (
                          <span className="text-[length:var(--text-sm)] text-error">
                            — {sim.error_message}
                          </span>
                        )}
                      </div>
                      {sim.status === "running" && (
                        <div className="mt-1">
                          <div className="h-1.5 overflow-hidden rounded-full bg-hover">
                            <div
                              className="h-full rounded-full bg-running transition-[width] duration-300 ease-out"
                              // Sem progresso conhecido nao ha barra a
                              // desenhar: largura 0 le como "nada", nao como
                              // "0%" — e o texto ao lado diz travessao.
                              style={{ width: sim.progress == null ? 0 : `${sim.progress * 100}%` }}
                            />
                          </div>
                          <div className="mt-1 font-mono text-[length:var(--text-xs)] text-tertiary">
                            {/* Ausencia e travessao, nunca "0 / ? passos (0%)":
                                isso afirma zero MEDIDO onde a verdade e
                                "nao sei". Regra do dado honesto. */}
                            {sim.current_step ?? "—"} / {sim.total_steps ?? "—"} passos ({sim.progress == null ? "—" : `${(sim.progress * 100).toFixed(0)}%`})
                          </div>
                        </div>
                      )}
                    </DrilldownSection>

                    <div className="mt-3">
                      <button
                        onClick={() => router.push(`/simulations/${sim.id}`)}
                        data-liquid=""
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-subtle bg-elevated px-4 text-[length:var(--text-base)] font-medium text-primary hover:bg-hover"
                      >
                        Abrir Detalhes Completos &rarr;
                      </button>
                    </div>
                  </>
                }
              >
                <div
                  data-liquid=""
                  className="group flex h-11 cursor-pointer items-center gap-2 border-b border-subtle px-4 hover:bg-hover"
                  style={{ animation: `sim-slide-up 300ms ${idx * 40}ms both` }}
                >
                  {/* Name */}
                  <span className="flex-[2.5] overflow-hidden text-[length:var(--text-md)] font-medium text-ellipsis whitespace-nowrap text-primary">
                    {sim.name}
                  </span>

                  {/* Status dot */}
                  <span className="flex flex-[0.8] items-center">
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", STATUS_DOT_CLASS[sim.status])} />
                  </span>

                  {/* Geometry */}
                  <span className="flex-[1.5] overflow-hidden text-[length:var(--text-base)] text-ellipsis whitespace-nowrap text-tertiary">
                    {formatGeometry(sim.geometry_type, sim.geometry_parameters)}
                  </span>

                  {/* Created */}
                  <span className="flex-[1.2] font-mono text-[length:var(--text-base)] text-tertiary">
                    {relativeTime(sim.created_at)}
                  </span>

                  {/* Delete */}
                  <span className="flex flex-[0.4] justify-end">
                    <button
                      onClick={(e) => handleDelete(e, sim.id)}
                      data-liquid=""
                      title="Excluir simulação"
                      aria-label={`Excluir simulação ${sim.name}`}
                      className="flex h-9 w-9 items-center justify-center rounded-sm border-none bg-transparent text-tertiary opacity-0 transition-[opacity,color] duration-150 group-hover:!opacity-100 hover:text-error"
                    >
                      <Trash2 size={14} />
                    </button>
                  </span>
                </div>
              </Drilldown>
            );
          })}
        </div>
      )}

      {/* ---- Empty state ---- */}
      {filtered && filtered.length === 0 && !isLoading && (
        <div className="flex flex-col items-center justify-center gap-2.5 py-20 text-tertiary">
          <FlaskConical size={36} className="opacity-35" />
          <p className="m-0 text-[length:var(--text-md)] font-medium text-secondary">
            Nenhuma simulação ainda
          </p>
          <p className="m-0 text-[length:var(--text-base)]">
            {activeFilter === "all"
              ? "Crie sua primeira simulação para começar."
              : `Nenhuma simulação com status “${STATUS_LABELS[activeFilter]}”.`}
          </p>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[90%] max-w-[400px] rounded-lg border border-default bg-surface p-6 shadow-lg"
          >
            <h3 className="m-0 mb-2 text-[length:var(--text-lg)] font-semibold text-primary">
              Excluir Simulação
            </h3>
            <p className="m-0 mb-5 text-[length:var(--text-base)] leading-normal text-secondary">
              Tem certeza de que deseja excluir a simulação{" "}
              <strong className="text-primary">
                {simulations?.find((s) => s.id === deleteTarget)?.name ?? deleteTarget}
              </strong>
              ? Esta ação não pode ser desfeita.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setDeleteTarget(null)}
                data-liquid=""
                className="min-h-[36px] rounded-md border border-default bg-transparent px-3.5 text-[length:var(--text-base)] text-secondary hover:bg-hover"
              >
                Cancelar
              </button>
              <button
                onClick={confirmDelete}
                data-liquid=""
                className="min-h-[36px] rounded-md border-none bg-error px-3.5 text-[length:var(--text-base)] font-medium text-[color:var(--bg-base)] transition-opacity hover:opacity-85"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* keyframe for staggered row animation */}
      <style>{`
        @keyframes sim-slide-up {
          from {
            opacity: 0;
            transform: translateY(6px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </div>
  );
}
