"use client";

import type { ReactNode } from "react";
import { FieldStage } from "@/components/stage/field-stage";
import { CommandPalette } from "@/components/command-palette";
import { useStageStore } from "@/lib/stores/stage";
import { Spine } from "./spine";
import { TelemetryBar } from "./telemetry-bar";
import { TimeRail } from "./time-rail";
import { ModeSurface } from "./mode-surface";
import { HudLayer } from "./hud-layer";

/**
 * A Sala de Controle (spec §4): o novo shell raiz. Substitui `AppShell`.
 *
 * Camadas (spec §4.1), do fundo para a frente: `FieldStage` (z0, o único
 * `<Canvas>` do app, montado aqui para nunca desmontar ao navegar) e o
 * cromo — espinha, telemetria do topo, HUD, superfície de modo e trilho de
 * tempo — por cima, a z30.
 */
export function ControlRoom({ children }: { children: ReactNode }) {
  const hud = useStageStore((s) => s.hud);
  const surface = useStageStore((s) => s.surface);

  return (
    <CommandPalette>
      <div className="relative h-screen w-screen overflow-hidden bg-base">
        <FieldStage />

        {/* Ponteiro atravessa o cromo por padrão (spec §4 fix): só as peças
         * de cromo reais — espinha, telemetria, trilho de tempo, e os
         * painéis que `ModeSurface`/a rota desenham por cima — recapturam o
         * ponteiro via `pointer-events-auto`. Sem isso este invólucro
         * `absolute inset-0` cobre a tela inteira e intercepta todo clique
         * antes que chegue ao `<canvas>` do `FieldStage` (z0), mesmo nas
         * áreas vazias onde nenhum cromo é desenhado. */}
        <div className="pointer-events-none absolute inset-0 flex" style={{ zIndex: 30 }}>
          <div className="pointer-events-auto">
            <Spine />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="pointer-events-auto">
              <TelemetryBar />
            </div>
            <div className="relative min-h-0 flex-1">
              {hud !== "none" ? <HudLayer level={hud} /> : null}
              <ModeSurface surface={surface}>{children}</ModeSurface>
            </div>
            <div className="pointer-events-auto">
              <TimeRail />
            </div>
          </div>
        </div>
      </div>
    </CommandPalette>
  );
}
