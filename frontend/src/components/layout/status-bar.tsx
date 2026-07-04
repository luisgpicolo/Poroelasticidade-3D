"use client";

import { Fragment, useEffect, useState } from "react";
import { useDeploymentMode, type DeploymentMode } from "@/components/deployment-mode";
import { useCommandPalette } from "@/components/command-palette";

/* ── Opções de modo de execução ── */

const MODE_OPTIONS: { value: DeploymentMode; label: string }[] = [
  { value: "local", label: "FEniCSx · Docker local" },
  { value: "tunnel", label: "FEniCSx · Docker via tunnel" },
  { value: "cloud", label: "Analítico · Vercel" },
];

const BAR_LABELS: Record<DeploymentMode, string> = {
  local: "FENICSX · DOCKER",
  tunnel: "FENICSX · TUNNEL",
  cloud: "ANALÍTICO · VERCEL",
};

/* ── Status bar ── */

export function StatusBar() {
  return (
    <footer
      aria-label="Barra de status"
      className="relative flex h-[26px] shrink-0 items-center whitespace-nowrap border-t border-subtle bg-surface font-mono text-[11px] text-secondary tabular-nums select-none"
    >
      <SolverSegment />
      <Divider />
      <LatencySegment />
      <Divider />
      <SimCountSegment />
      <span className="flex-1" />
      <ClockSegment />
      <Divider />
      <PaletteHint />
    </footer>
  );
}

function Divider() {
  return <span aria-hidden="true" className="h-3 w-px shrink-0 bg-subtle" />;
}

/* ── Segmento do solver: LED + popover de rota/modo ── */

function SolverSegment() {
  const { mode, setMode, solverLabel, routeLabel } = useDeploymentMode();
  const [open, setOpen] = useState(false);

  const ledColor =
    mode === "cloud" ? "var(--status-warning)" : "var(--status-success)";

  return (
    <div
      className="relative h-full"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
        }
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
        aria-label={`Solver ativo: ${solverLabel}`}
        className="flex h-full cursor-pointer items-center gap-2 bg-transparent px-3 text-[10px] font-semibold uppercase tracking-[0.08em] transition-colors hover:bg-hover focus-visible:bg-hover"
        style={{ color: ledColor }}
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{
            background: ledColor,
            animation: "breathing-dot 2s ease-in-out infinite",
          }}
        />
        {BAR_LABELS[mode]}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Modo de execução"
          className="absolute bottom-[calc(100%+6px)] left-2 z-50 w-[320px] rounded-md border border-default bg-elevated p-3 shadow-lg"
        >
          <div className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-tertiary">
            Rota do solver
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

          <div className="mt-3 mb-1.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-tertiary">
            Forçar modo
          </div>
          <div className="flex flex-col gap-0.5" role="radiogroup" aria-label="Modo de execução">
            {MODE_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className="flex cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1 text-[11px] text-secondary transition-colors hover:bg-hover hover:text-primary"
              >
                <input
                  type="radio"
                  name="poro3d-deployment-mode"
                  checked={mode === opt.value}
                  onChange={() => setMode(opt.value)}
                  className="accent-[var(--accent-primary)]"
                />
                {opt.label}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Latência do último health check ── */

function LatencySegment() {
  const { healthLatencyMs } = useDeploymentMode();

  return (
    <span className="flex items-center gap-1.5 px-3">
      <span className="text-[9px] font-semibold uppercase tracking-[0.08em] text-tertiary">
        Latência
      </span>
      <span>{healthLatencyMs !== null ? `${healthLatencyMs} ms` : "—"}</span>
    </span>
  );
}

/* ── Contagem de simulações no localStorage ── */

const SIM_PREFIX = "poro3d_sim_";
const SIM_LIST_KEY = "poro3d_sim_ids";

function SimCountSegment() {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    function read() {
      try {
        let n = 0;
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith(SIM_PREFIX) && key !== SIM_LIST_KEY) n++;
        }
        setCount(n);
      } catch {
        setCount(null);
      }
    }
    read();
    window.addEventListener("storage", read);
    const id = window.setInterval(read, 5000);
    return () => {
      window.removeEventListener("storage", read);
      window.clearInterval(id);
    };
  }, []);

  return (
    <span className="flex items-center gap-1.5 px-3">
      <span className="text-[9px] font-semibold uppercase tracking-[0.08em] text-tertiary">
        Simulações
      </span>
      <span>{count ?? "—"}</span>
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

  return <span className="px-3">{utc ?? "--:--:--"} UTC</span>;
}

/* ── Atalho da paleta de comandos ── */

function PaletteHint() {
  const { open } = useCommandPalette();

  return (
    <button
      type="button"
      onClick={open}
      aria-label="Abrir paleta de comandos"
      className="flex h-full cursor-pointer items-center gap-1.5 bg-transparent px-3 text-tertiary transition-colors hover:bg-hover hover:text-primary focus-visible:bg-hover"
    >
      <kbd className="rounded-sm border border-subtle bg-elevated px-1 text-[10px] leading-4">
        ⌘K
      </kbd>
      <span className="text-[9px] font-semibold uppercase tracking-[0.08em]">
        Comandos
      </span>
    </button>
  );
}
