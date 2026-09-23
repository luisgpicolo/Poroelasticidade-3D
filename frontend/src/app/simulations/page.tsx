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
  { value: "all", label: "All" },
  { value: "completed", label: "Completed" },
  { value: "running", label: "Running" },
  { value: "pending", label: "Pending" },
  { value: "failed", label: "Failed" },
] as const;

const STATUS_LABELS: Record<SimulationStatus, string> = {
  completed: "Completed",
  running: "Running",
  pending: "Pending",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** Classes de cor por status — só tokens (mapeados em globals.css `@theme`). */
const STATUS_DOT_CLASS: Record<SimulationStatus, string> = {
  completed: "bg-success",
  running: "bg-running",
  pending: "bg-pending",
  failed: "bg-error",
  cancelled: "bg-queued",
};

/** Cor de acento por status para o `Drilldown` (recebe uma string de cor, não classe). */
const STATUS_ACCENT_VAR: Record<SimulationStatus, string> = {
  completed: "var(--status-success)",
  running: "var(--status-running)",
  pending: "var(--status-pending)",
  failed: "var(--status-error)",
  cancelled: "var(--status-queued)",
};

/**
 * Colunas da lista. `flexClass` carrega também o comportamento responsivo: a
 * 390 px as cinco colunas não cabem (a de geometria é a mais larga e a que o
 * detalhe expandido já repete), então ela só aparece a partir de `sm`, e as
 * demais ganham largura fixa em vez de fração para o texto não quebrar por
 * cima da linha vizinha.
 */
const COLUMNS = [
  { label: "Name", flexClass: "min-w-0 flex-[2.5]" },
  { label: "Status", flexClass: "w-4 shrink-0 sm:w-auto sm:flex-[0.8]" },
  { label: "Geometry", flexClass: "hidden min-w-0 flex-[1.5] sm:block" },
  { label: "Created", flexClass: "min-w-0 flex-[1.2]" },
  { label: "", flexClass: "w-9 shrink-0 sm:w-auto sm:flex-[0.4]" },
] as const;

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const METERS = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/**
 * "block 5,400 × 5,000 × 108 m".
 *
 * Lia `Object.values(params)` e exigia EXATAMENTE três chaves; execuções de
 * preset carregam `reservoir_id`/`structure` junto das dimensões, caíam no
 * `length !== 3` e a coluna mostrava só "block". As dimensões são lidas pelo
 * nome, e a ordem deixa de depender de como o objeto foi montado.
 */
/**
 * Domínio de uma execução em uma linha.
 *
 * `type` é opcional: as execuções listadas pelo backend FEniCSx e as da rota
 * CRUD do FastAPI não declaram `geometry_type`. Sem tipo, mostramos só as
 * dimensões; sem nenhum dos dois, "Unknown" — nunca um palpite.
 */
function formatGeometry(
  type: string | undefined,
  params?: Record<string, unknown>,
): string {
  const label = type?.trim() || "";
  if (!params) return label || "Unknown";
  const join = (values: number[]) =>
    [label, values.map((v) => METERS.format(v)).join(" × ") + " m"]
      .filter(Boolean)
      .join(" ");
  const dims = ["length", "width", "height"].map((k) => params[k]);
  if (dims.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return join(dims as number[]);
  }
  const numeric = Object.values(params).filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  if (numeric.length === 3) {
    return join(numeric);
  }
  return label || "Unknown";
}

function relativeTime(iso: string | undefined): string {
  const then = new Date(iso ?? "").getTime();
  if (!Number.isFinite(then)) return "—";
  const diff = Date.now() - then;
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(months / 12);
  return `${years} year${years === 1 ? "" : "s"} ago`;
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
  // Falha de exclusão vira texto na tela. Antes, o DELETE respondia 404, a
  // linha continuava ali e nada era dito — indistinguível de botão quebrado.
  const [deleteError, setDeleteError] = useState<string | null>(null);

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
      // `+ scrollLeft`: o trilho de filtros rola na horizontal em telas
      // estreitas, e o indicador é posicionado no conteúdo, não na janela
      // visível — sem isto ele desgruda da pílula assim que a lista rola.
      setIndicator({ left: br.left - cr.left + container.scrollLeft, width: br.width });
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
    if (!deleteTarget) return;
    const name =
      simulations?.find((s) => s.id === deleteTarget)?.name ?? deleteTarget;
    setDeleteError(null);
    deleteSimulation.mutate(deleteTarget, {
      onError: (err) =>
        setDeleteError(
          `Could not delete “${name}”: ${err instanceof Error ? err.message : String(err)}`,
        ),
    });
    setDeleteTarget(null);
  }

  /* ---------- render ---------- */
  return (
    <div data-guide="simulations-list" className="flex flex-col">
      {/* ---- Header ---- */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[length:var(--text-xl)] leading-[1.3] font-semibold text-primary">
            Simulations
          </h1>
          <p className="mt-1 text-[length:var(--text-base)] text-tertiary">
            Manage and monitor your poroelastic simulations
          </p>
        </div>

        <Link
          href="/simulations/new"
          data-guide="simulations-new"
          data-liquid=""
          className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-md bg-accent px-3.5 text-[length:var(--text-base)] font-medium text-[color:var(--bg-base)] no-underline transition-opacity hover:opacity-85 focus-visible:opacity-85"
        >
          <Plus size={15} strokeWidth={2.2} />
          New Simulation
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
                Each simulation is a run of the poroelastic solver with specific parameters. Status shows progress: <strong className="text-success">Completed</strong> means the solver finished successfully and results are available for 3D visualization. <strong className="text-running">Running</strong> means the solver is processing—you can follow progress in real time. <strong className="text-error">Failed</strong> indicates an error (invalid parameters, timeout, and so on). Select any simulation to view details and expand its configuration.
              </p>
            </DrilldownSection>
          }
        >
          <span className="cursor-pointer text-[length:var(--text-sm)] text-tertiary">
            Select a simulation to explore its details
          </span>
        </Drilldown>
      </div>

      {/* ---- Filter pills ---- */}
      <div
        ref={pillContainerRef}
        className="relative mt-6 flex items-center gap-0.5 overflow-x-auto"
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
                "relative z-[1] min-h-[36px] shrink-0 rounded-md border-none bg-transparent px-3.5 text-[length:var(--text-base)] font-medium",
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
              className="animate-pulse flex min-h-11 items-center gap-2 border-b border-subtle px-4"
            >
              {COLUMNS.map((c, j) => (
                <div key={j} className={c.flexClass}>
                  {j < 4 && (
                    <div
                      className={cn(
                        "rounded-sm bg-hover",
                        j === 1 ? "h-2 w-2 rounded-full" : "h-2.5",
                        j === 2 && "w-20",
                        j === 3 && "w-11",
                      )}
                      style={j === 0 ? { width: `${60 + i * 12}px` } : undefined}
                    />
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* ---- Error state ---- */}
      {error && (
        <div className="mt-6">
          <OfflineInstrument
            resource="Simulation list"
            message="Could not load simulations. Check whether the backend is running."
          />
        </div>
      )}

      {/* ---- Delete failure ---- */}
      {deleteError && (
        <div
          role="alert"
          className="mt-4 flex items-start justify-between gap-3 rounded-md border border-error bg-elevated px-3.5 py-2.5 text-[length:var(--text-base)] text-error"
        >
          <span>{deleteError}</span>
          <button
            onClick={() => setDeleteError(null)}
            data-liquid=""
            className="min-h-[24px] shrink-0 cursor-pointer rounded-sm border-none bg-transparent px-1 text-[length:var(--text-sm)] text-secondary hover:text-primary"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ---- Table ---- */}
      {filtered && filtered.length > 0 && (
        <div className="mt-5">
          {/* column headers */}
          <div className="flex h-8 items-center gap-2 px-4">
            {COLUMNS.map((c, i) => (
              <span key={i} className={cn(c.flexClass, "overflow-hidden")}>
                {/* Abaixo de `sm` a coluna de estado é só o ponto colorido
                    (`w-4`): a palavra "Status" não cabe nela e era desenhada
                    POR CIMA de "Created". O rótulo volta a partir de `sm`,
                    onde a coluna tem largura para ele. */}
                <MicroLabel className={c.label === "Status" ? "hidden sm:inline" : undefined}>
                  {c.label}
                </MicroLabel>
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
                    <DrilldownSection title="Configuration">
                      <div className="grid grid-cols-1 gap-3 text-[length:var(--text-base)] sm:grid-cols-2">
                        <div>
                          <span className="text-tertiary">Geometry: </span>
                          <span className="font-mono text-primary">
                            {sim.geometry_type} ({geoDims})
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Dimensions of the simulated rock block (length × width × height)
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">E (Young): </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.young_modulus?.toExponential(2) ?? "—"} Pa
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Rock stiffness—higher values resist deformation more strongly
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">ν (Poisson): </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.poisson_ratio ?? "—"}
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Lateral expansion under compression (0 = none, 0.5 = incompressible)
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">k (Permeability): </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.permeability?.toExponential(2) ?? "—"} m²
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            How easily fluid flows through the rock
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">Biot coefficient: </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.biot_coefficient ?? "—"}
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Coupling between pore pressure and mechanical stress (0 to 1)
                          </div>
                        </div>
                        <div>
                          <span className="text-tertiary">Porosity: </span>
                          <span className="font-mono text-primary">
                            {sim.material_properties?.porosity ?? "—"}
                          </span>
                          <div className="mt-0.5 text-[length:var(--text-xs)] text-tertiary italic">
                            Void fraction in the rock (0 = solid, 1 = fully porous)
                          </div>
                        </div>
                      </div>
                      <div className="mt-2.5 rounded-md border border-subtle bg-elevated px-2.5 py-2">
                        <span className="text-[length:var(--text-xs)] text-tertiary">
                          E = rock stiffness, ν = lateral expansion, k = permeability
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
                            {/* Ausencia e travessao, nunca "0 / ? steps (0%)":
                                isso afirma zero MEDIDO onde a verdade e
                                "nao sei". Regra do dado honesto. */}
                            {sim.current_step ?? "—"} / {sim.total_steps ?? "—"} steps ({sim.progress == null ? "—" : `${(sim.progress * 100).toFixed(0)}%`})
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
                        Open Full Details &rarr;
                      </button>
                    </div>
                  </>
                }
              >
                <div
                  data-liquid=""
                  className="group flex min-h-11 cursor-pointer items-center gap-2 border-b border-subtle px-4 py-1 hover:bg-hover"
                  style={{ animation: `sim-slide-up 300ms ${idx * 40}ms both` }}
                >
                  {/* Name */}
                  <span className={cn(COLUMNS[0].flexClass, "overflow-hidden text-[length:var(--text-md)] font-medium text-ellipsis whitespace-nowrap text-primary")}>
                    {sim.name}
                  </span>

                  {/* Status dot */}
                  <span className={cn(COLUMNS[1].flexClass, "flex items-center")}>
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", STATUS_DOT_CLASS[sim.status])} />
                  </span>

                  {/* Geometry — oculta abaixo de sm; o detalhe expandido repete */}
                  <span className={cn(COLUMNS[2].flexClass, "overflow-hidden text-[length:var(--text-base)] text-ellipsis whitespace-nowrap text-tertiary")}>
                    {formatGeometry(sim.geometry_type, sim.geometry_parameters)}
                  </span>

                  {/* Created — nunca quebra linha: quebrar invadia a linha de cima */}
                  <span className={cn(COLUMNS[3].flexClass, "overflow-hidden font-mono text-[length:var(--text-base)] text-ellipsis whitespace-nowrap text-tertiary")}>
                    {relativeTime(sim.created_at)}
                  </span>

                  {/* Delete — visível por padrão no toque (não há hover lá) */}
                  <span className={cn(COLUMNS[4].flexClass, "flex justify-end")}>
                    <button
                      onClick={(e) => handleDelete(e, sim.id)}
                      data-liquid=""
                      title="Delete simulation"
                      aria-label={`Delete simulation ${sim.name}`}
                      className="flex h-9 w-9 items-center justify-center rounded-sm border-none bg-transparent text-tertiary transition-[opacity,color] duration-150 hover:text-error focus-visible:opacity-100 sm:opacity-0 sm:group-hover:!opacity-100"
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
            No simulations yet
          </p>
          <p className="m-0 text-[length:var(--text-base)]">
            {activeFilter === "all"
              ? "Create your first simulation to get started."
              : `No simulations with status “${STATUS_LABELS[activeFilter]}”.`}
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
              Delete Simulation
            </h3>
            <p className="m-0 mb-5 text-[length:var(--text-base)] leading-normal text-secondary">
              Are you sure you want to delete simulation{" "}
              <strong className="text-primary">
                {simulations?.find((s) => s.id === deleteTarget)?.name ?? deleteTarget}
              </strong>
              ? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setDeleteTarget(null)}
                data-liquid=""
                className="min-h-[36px] rounded-md border border-default bg-transparent px-3.5 text-[length:var(--text-base)] text-secondary hover:bg-hover"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                data-liquid=""
                className="min-h-[36px] rounded-md border-none bg-error px-3.5 text-[length:var(--text-base)] font-medium text-[color:var(--bg-base)] transition-opacity hover:opacity-85"
              >
                Delete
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
