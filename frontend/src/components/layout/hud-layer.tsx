"use client";

import { interpolateTurbo } from "d3-scale-chromatic";
import type { StageHud, StageField } from "@/lib/stores/stage";
import { useStageStore } from "@/lib/stores/stage";
import { ChannelReadout, MicroLabel } from "@/components/ui/hud";

/**
 * Camada de HUD (spec §4.1, z20; §4.4): leituras de canal à direita, barra de
 * cor à esquerda, etiquetas de condição de contorno no canto inferior —
 * tudo lido da store, nada inventado. `level="none"` nunca deveria chegar
 * aqui (o `ControlRoom` já filtra), mas o guard fica por segurança.
 *
 * Não se chama `StageHud` — esse nome já é o tipo exportado por
 * `lib/stores/stage.ts` para o próprio nível de HUD.
 */

const FIELD_LABELS: Record<StageField, string> = {
  displacement: "Deslocamento",
  pressure: "Pressão de poros",
  vonMises: "Tensão de von Mises",
};

const FIELD_UNITS: Record<StageField, string> = {
  displacement: "m",
  pressure: "Pa",
  vonMises: "Pa",
};

/** Mesmo interpolador do mesh (DESIGN.md §4: "a legenda DEVE ser gerada do
 *  mesmo interpolador"), topo = máximo — igual à legenda do `vtk-viewer`. */
const TURBO_LEGEND_GRADIENT = `linear-gradient(to bottom, ${Array.from(
  { length: 9 },
  (_, i) => `${interpolateTurbo(1 - i / 8)} ${((i / 8) * 100).toFixed(1)}%`,
).join(", ")})`;

export function HudLayer({ level }: { level: StageHud }) {
  const field = useStageStore((s) => s.field);
  const timestep = useStageStore((s) => s.timestep);
  const totalSteps = useStageStore((s) => s.totalSteps);
  const simulationId = useStageStore((s) => s.simulationId);

  if (level === "none") return null;

  const hasSteps = totalSteps > 0;
  const stepReadout = hasSteps ? `${timestep} / ${totalSteps}` : "—";
  // Nenhum resultado real está acoplado ao palco nesta tarefa — ligar o
  // solver é a Task 13. Dado honesto: travessão, nunca zero inventado.
  const valueReadout = "—";
  const fieldLabel = FIELD_LABELS[field] ?? field;

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      <div data-testid="hud-channels" className="absolute top-4 right-4 flex flex-col items-end gap-3">
        <ChannelReadout label="Campo" value={fieldLabel} align="right" tone="accent" />
        <ChannelReadout label="Passo" value={stepReadout} align="right" />
        {level === "full" ? (
          <ChannelReadout
            label={fieldLabel}
            value={valueReadout}
            unit={simulationId ? FIELD_UNITS[field] : undefined}
            align="right"
          />
        ) : null}
      </div>

      {level === "full" ? (
        <div className="absolute top-1/2 left-4 flex -translate-y-1/2 flex-col items-center gap-1.5">
          <MicroLabel>Máx</MicroLabel>
          <div aria-hidden="true" className="h-40 w-2 rounded-full" style={{ background: TURBO_LEGEND_GRADIENT }} />
          <MicroLabel>Mín</MicroLabel>
        </div>
      ) : null}

      {/* Aqui havia um bloco "Condições de contorno" fixo em travessão. Ele saiu
          por três motivos que se somam: (1) a store do palco NÃO tem campo de
          condições de contorno, então ele nunca poderia mostrar dado — um
          mostrador que finge ser instrumento é o oposto da Restrição 2;
          (2) as BCs reais já aparecem, com dado, na etiqueta de instrumento
          (`BoundaryConditionsSummary`) e na árvore da simulação; (3) ele vivia
          em `bottom-4 left-4`, exatamente onde o `glass-dock` encosta — medido
          a 1024×800, o `<h2>` do dock caía por cima do texto. Se um dia a
          store carregar BCs, o lugar é ao lado dos canais, não nesta borda. */}
    </div>
  );
}
