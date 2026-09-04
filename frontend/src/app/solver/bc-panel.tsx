"use client";

import type { ReactNode } from "react";
import { ArrowDown, Lock, Minus } from "lucide-react";
import { BcDiagram } from "@/components/ui/bc-diagram";
import type { SimConfig } from "@/types/solver";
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
        <span className="font-mono">σ_zz = -P0</span> (compressão) + drenada (p = 0)
      </>
    ),
  },
  {
    face: "Topo (z = H)",
    icon: <Lock size={16} className="shrink-0 text-error" />,
    detail: <>Fixa (engastada) — deslocamento nulo em todas as direções</>,
  },
  {
    face: "Laterais",
    icon: <Minus size={16} className="shrink-0 text-accent" />,
    detail: <>Roller (confinamento lateral) + impermeável (fluxo nulo)</>,
  },
];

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
  return (
    <Panel title="Condições de Contorno" icon={<Lock size={16} className="text-tertiary" />}>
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
          label="P0 — Magnitude do carregamento (Pa)"
          value={loadMagnitude}
          step="1e5"
          min="0"
          onChange={(v) => onChange({ loadMagnitude: v || 0 })}
        />
      </div>
      <Hint>{(loadMagnitude / 1e6).toFixed(2)} MPa</Hint>
    </Panel>
  );
}
