"use client";

import { Fragment, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Search } from "lucide-react";
import { useCommandPalette } from "@/components/command-palette";
import { useDeploymentMode, type DeploymentMode } from "@/components/deployment-mode";
import { Mark } from "@/components/ui/mark";
import { useStageStore, type StageField } from "@/lib/stores/stage";
import { cn } from "@/lib/utils";

/**
 * Telemetria do topo (spec §4.4): sem caixa — wordmark, trilha de navegação
 * (que também é a entrada de busca/⌘K) e, à direita, o trio
 * solver/latência/relógio herdado da antiga `status-bar.tsx` (o LED "sobe
 * para cá").
 */

const WORKBENCH_LABELS: Record<string, string> = {
  "/": "Platform guide",
  "/dashboard": "Dashboard",
  "/simulations": "Simulations",
  "/solver": "New simulation",
  "/analytics": "Analytics",
  "/timeseries": "Time series",
  "/sensitivity": "Sensitivity",
  "/experiments": "Experiments",
  "/optimization": "Optimization",
  "/surrogate": "Surrogate ML",
  "/settings": "Settings",
};

const FIELD_LABELS: Record<StageField, string> = {
  displacement: "Displacement",
  pressure: "Pressure",
  vonMises: "von Mises",
};

function workbenchLabelFor(pathname: string): string {
  if (WORKBENCH_LABELS[pathname]) return WORKBENCH_LABELS[pathname];
  const root = `/${pathname.split("/").filter(Boolean)[0] ?? ""}`;
  return WORKBENCH_LABELS[root] ?? "Workbench";
}

export function TelemetryBar() {
  const overture = useStageStore((s) => s.overture);
  const [wordmarkReady, setWordmarkReady] = useState(false);
  useEffect(() => setWordmarkReady(true), []);
  return (
    <header
      className="flex min-w-0 shrink-0 items-center gap-2 bg-transparent px-2 md:gap-4 md:px-4"
      style={{ height: "var(--telemetry-height)" }}
    >
      <Wordmark rotating={wordmarkReady && overture !== "opening"} />
      <CommandTrail />
      <div className="flex shrink-0 items-center">
        <SolverSegment />
        <div className="hidden items-center lg:flex"><TelemetryDivider /><LatencySegment /><TelemetryDivider /><ClockSegment /></div>
      </div>
    </header>
  );
}

function TelemetryDivider() {
  return <span aria-hidden="true" className="mx-3 h-3 w-px shrink-0 bg-subtle" />;
}

/* ── Wordmark ── */

function Wordmark({ rotating }: { rotating: boolean }) {
  return (
    <span className="hud hidden shrink-0 items-center gap-2 sm:flex font-mono text-[12px] font-semibold tracking-[0.08em] text-secondary uppercase select-none">
      {/* A mesma marca da espinha, aqui em 24px: a barra tem 42px de altura, o
          bloco extrudado ocupa 79% do viewBox (19px pintados) e sobram 11px de
          folga em cima e embaixo. Menos que isso e as duas camadas da extrusão
          — 1,8px cada a 24px — deixam de ler como degrau; mais que isso e a
          marca passa a competir com a trilha de navegação, que é o elemento
          operante deste cabeçalho. */}
      <Mark size={24} rotating={rotating} />
      Poro3D
    </span>
  );
}

/* ── Trilha bancada › simulação › campo, e entrada de busca/⌘K ── */

function CommandTrail() {
  const { open } = useCommandPalette();
  const pathname = usePathname();
  const simulationId = useStageStore((s) => s.simulationId);
  const field = useStageStore((s) => s.field);

  const workbench = workbenchLabelFor(pathname);
  const fieldLabel = FIELD_LABELS[field] ?? field;

  return (
  <div role="search" aria-label="Search and navigate" className="flex min-w-0 flex-1 justify-center">
      <button
        type="button"
        onClick={open}
        className="flex h-8 w-full max-w-[440px] min-w-0 items-center gap-2 rounded-md border border-subtle bg-transparent px-3 text-left transition-colors hover:border-default hover:bg-hover focus-visible:bg-hover"
      >
        <Search size={13} className="shrink-0 text-tertiary" aria-hidden="true" />
        <span className="hud flex min-w-0 items-center gap-1.5 truncate font-mono text-[11px] text-secondary">
          <span className="truncate">{workbench}</span>
          <span aria-hidden="true" className="shrink-0 text-tertiary">
            &rsaquo;
          </span>
          <span className="truncate">{simulationId ?? "—"}</span>
          <span aria-hidden="true" className="shrink-0 text-tertiary">
            &rsaquo;
          </span>
          <span className="truncate">{fieldLabel}</span>
        </span>
        <kbd className="ml-auto shrink-0 rounded-sm border border-subtle bg-elevated px-1 font-mono text-[10px] leading-4 text-tertiary">
          ⌘K
        </kbd>
      </button>
    </div>
  );
}

/* ── Segmento do solver: LED + popover de rota/modo (herdado da status-bar) ── */

const MODE_OPTIONS: { value: DeploymentMode; label: string }[] = [
  { value: "local", label: "FEniCSx · Docker local" },
  { value: "tunnel", label: "FEniCSx · Docker via tunnel" },
  { value: "cloud", label: "Analytical · Vercel" },
];

const BAR_LABELS: Record<DeploymentMode, string> = {
  local: "FENICSX · DOCKER",
  tunnel: "FENICSX · TUNNEL",
  cloud: "ANALYTICAL · VERCEL",
};

function SolverSegment() {
  const {
    mode,
    setMode,
    solverLabel,
    routeLabel,
    probingMode,
    refusal,
    dismissRefusal,
    detecting,
  } = useDeploymentMode();
  const [open, setOpen] = useState(false);

  // Uma recusa tem de aparecer mesmo quando a troca foi pedida de fora daqui —
  // a paleta de comandos também chama `setMode` ("Alternar solver"). Sem isto a
  // troca seria recusada em silêncio, que é o mesmo defeito de outra forma.
  useEffect(() => {
    if (refusal) setOpen(true);
  }, [refusal]);

  const ledColor = detecting
    ? "var(--status-queued)"
    : mode === "cloud"
      ? "var(--status-warning)"
      : "var(--status-success)";

  // Enquanto a detecção corre, a barra não sabe qual é o solver — e não pode
  // afirmar um (DESIGN.md §5).
  const barLabel = detecting ? "CHECKING ENVIRONMENT" : BAR_LABELS[mode];

  return (
    <div
      className="relative h-full"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={detecting ? "Checking the runtime environment" : `Active solver: ${solverLabel}`}
        className="flex h-full cursor-pointer items-center gap-2 bg-transparent text-[10px] font-semibold tracking-[0.08em] uppercase transition-colors hover:opacity-80 focus-visible:opacity-80"
        style={{ color: ledColor }}
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ background: ledColor, animation: "breathing-dot 2s ease-in-out infinite" }}
        />
        <span className="hud">{barLabel}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Runtime mode"
          className="absolute top-[calc(100%+8px)] right-0 z-50 w-[min(320px,calc(100vw-72px))] rounded-md border border-default bg-elevated p-3 shadow-lg"
        >
          <div className="mb-1.5 text-[9px] font-semibold tracking-[0.08em] text-tertiary uppercase">
            Solver route
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {routeLabel.split(" -> ").map((hop, i, arr) => (
              <Fragment key={`${hop}-${i}`}>
                <span className="rounded-sm border border-subtle bg-base px-1.5 py-0.5 text-[10px] text-secondary">
                  {hop}
                </span>
                {i < arr.length - 1 && (
                  <span aria-hidden="true" className="text-tertiary">
                    →
                  </span>
                )}
              </Fragment>
            ))}
          </div>

          <div className="mt-3 mb-1.5 text-[9px] font-semibold tracking-[0.08em] text-tertiary uppercase">
            Change mode
          </div>
          {/* A escolha é um pedido, não uma ordem: o rádio segue amarrado ao
              `mode` real, então um modo recusado nunca aparece marcado. */}
          <div
            className="flex flex-col gap-0.5"
            role="radiogroup"
            aria-label="Runtime mode"
            aria-busy={probingMode !== null}
          >
            {MODE_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className="flex cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1 text-[length:var(--text-xs)] text-secondary transition-colors hover:bg-hover hover:text-primary"
              >
                <input
                  type="radio"
                  name="poro3d-telemetry-deployment-mode"
                  checked={mode === opt.value}
                  onChange={() => setMode(opt.value)}
                  className="accent-[var(--accent-primary)]"
                />
                {opt.label}
                {probingMode === opt.value && (
                  <span
                    role="status"
                    className="ml-auto font-mono text-[length:var(--text-2xs)] text-tertiary"
                  >
                    checking…
                  </span>
                )}
              </label>
            ))}
          </div>

          {refusal && (
            <div
              role="alert"
              className="mt-2 flex flex-col gap-1.5 rounded-sm border border-default bg-base px-2 py-1.5"
            >
              <span className="font-mono text-[length:var(--text-2xs)] font-semibold tracking-[0.08em] text-[color:var(--status-warning)] uppercase">
                {MODE_OPTIONS.find((o) => o.value === refusal.mode)?.label ?? refusal.mode} · unavailable
              </span>
              <span className="text-[length:var(--text-xs)] leading-normal text-secondary">
                {refusal.reason}
              </span>
              <span className="text-[length:var(--text-2xs)] text-tertiary">
                No changes made: still in {BAR_LABELS[mode]}.
              </span>
              <button
                type="button"
                onClick={dismissRefusal}
                className="min-h-9 cursor-pointer self-start rounded-sm px-1.5 text-[length:var(--text-2xs)] font-semibold tracking-[0.08em] text-tertiary uppercase transition-colors hover:text-primary focus-visible:text-primary"
              >
                Got it
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Latency do último health check ── */

function LatencySegment() {
  const { healthLatencyMs } = useDeploymentMode();

  return (
    <span className="flex items-center gap-1.5 font-mono text-[11px] text-secondary tabular-nums">
      <span className="text-[9px] font-semibold tracking-[0.08em] text-tertiary uppercase">Latency</span>
      <span className="hud">{healthLatencyMs !== null ? `${healthLatencyMs} ms` : "—"}</span>
    </span>
  );
}

/* ── Relógio UTC ao vivo ── */

function ClockSegment() {
  const [utc, setUtc] = useState<string | null>(null);

  useEffect(() => {
    function tick() {
      setUtc(new Date().toISOString().slice(11, 19));
    }
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <span className={cn("hud font-mono text-[11px] text-secondary tabular-nums")}>{utc ?? "--:--:--"} UTC</span>
  );
}
