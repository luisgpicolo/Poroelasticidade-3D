"use client";

import type { ReactNode } from "react";
import { ArrowDown, Lock, Minus } from "lucide-react";
import { BcDiagram } from "@/components/ui/bc-diagram";
import type { SimConfig } from "@/types/solver";
import { SIMULATION_LIMITS } from "@/lib/simulation-validation";
import { Hint, NumberField, Panel } from "./config-panel";

/** As três condições de contorno da coluna, na ordem base → topo → laterais. */
const CONDITIONS: ReadonlyArray<{
  face: string;
  detail: ReactNode;
  icon: ReactNode;
}> = [
  {
    face: "Base (z = 0)",
    icon: <ArrowDown size={16} className="shrink-0 text-accent-warm" />,
    detail: (
      <>
        <span className="font-mono">σ_zz = -P0</span> (compression) + drained (p = 0)
      </>
    ),
  },
  {
    face: "Top (z = H)",
    icon: <Lock size={16} className="shrink-0 text-error" />,
    detail: <>Fixed (clamped)—zero displacement in every direction</>,
  },
  {
    face: "Sides",
    icon: <Minus size={16} className="shrink-0 text-accent" />,
    detail: <>Roller (lateral confinement) + impermeable (zero flux)</>,
  },
];

/**
 * Pascals em megapascals, com duas casas — e sem "-0".
 *
 * `-1 Pa / 1e6` arredondado a duas casas é zero negativo, que o formatador
 * imprimia como "-0 MPa": um sinal para uma grandeza que não tem sinal aqui.
 */
export function formatMegapascals(pascals: number): string {
  const mpa = Math.round((pascals / 1e6) * 100) / 100;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(
    mpa === 0 ? 0 : mpa,
  );
}

/**
 * Condições de contorno: as três faces em leitura textual e o diagrama da
 * coluna, que reage à magnitude do carregamento.
 */
export function BcPanel({
  loadMagnitude,
  onChange,
}: {
  loadMagnitude: number;
  onChange: (patch: Partial<SimConfig>) => void;
}) {
  const loadError = !Number.isFinite(loadMagnitude)
    ? "Load magnitude must be a finite number."
    : loadMagnitude < SIMULATION_LIMITS.loadMagnitude.min || loadMagnitude > SIMULATION_LIMITS.loadMagnitude.max
      ? "Load magnitude must be between 0 MPa and 100 MPa."
      : undefined;
  return (
    <Panel title="Boundary Conditions" icon={<Lock size={16} className="text-tertiary" />}>
      <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex min-w-0 flex-col gap-2.5">
          {CONDITIONS.map((bc) => (
            <div
              key={bc.face}
              className="flex items-center gap-3 rounded-md border border-subtle bg-elevated px-3.5 py-2.5"
            >
              {bc.icon}
              <div className="min-w-0 flex-1">
                <p className="text-[length:var(--text-base)] font-medium text-primary">
                  {bc.face}
                </p>
                <p className="mt-0.5 text-[length:var(--text-xs)] text-tertiary">
                  {bc.detail}
                </p>
              </div>
            </div>
          ))}
        </div>
        <div className="flex shrink-0 items-center justify-center rounded-md border border-subtle px-2 py-1">
          <BcDiagram loadMagnitude={loadMagnitude} />
        </div>
      </div>

      <hr className="my-5 border-t border-subtle" />

      <div className="max-w-[280px]">
        <NumberField
          label="P0 — Load magnitude (Pa)"
          value={loadMagnitude}
          step="1e5"
          min="0"
          max={String(SIMULATION_LIMITS.loadMagnitude.max)}
          error={loadError}
          onChange={(v) => onChange({ loadMagnitude: v })}
        />
      </div>
      {/* A leitura em MPa só existe quando há número: o campo vazio (ou "x")
          escrevia "NaN MPa", e -1 Pa virava "-0 MPa" — dois valores que não
          existem. Sem número finito, a linha some; o erro do campo já diz
          o que corrigir. */}
      {Number.isFinite(loadMagnitude) && (
        <Hint>{formatMegapascals(loadMagnitude)} MPa</Hint>
      )}
    </Panel>
  );
}
