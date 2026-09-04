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

        <div className="absolute inset-0 flex" style={{ zIndex: 30 }}>
          <Spine />
          <div className="flex min-w-0 flex-1 flex-col">
            <TelemetryBar />
            <div className="relative min-h-0 flex-1">
              {hud !== "none" ? <HudLayer level={hud} /> : null}
              <ModeSurface surface={surface}>{children}</ModeSurface>
            </div>
            <TimeRail />
          </div>
        </div>
      </div>
    </CommandPalette>
  );
}
