"use client";

import type { ReactNode } from "react";
import { FieldStage } from "@/components/stage/field-stage";
import { CommandPalette } from "@/components/command-palette";
import { ErrorBoundary } from "@/components/error-boundary";
import { useStageStore } from "@/lib/stores/stage";
import { Spine } from "./spine";
import { TelemetryBar } from "./telemetry-bar";
import { TimeRail } from "./time-rail";
import { ModeSurface } from "./mode-surface";
import { HudLayer } from "./hud-layer";
import { MicroLabel } from "@/components/ui/hud";
import { LiquidPointer } from "@/components/ui/liquid-glass";

/**
 * Fallback do palco: honesto e contido.
 *
 * Uma malha malformada faz `SimulationMesh` lançar dentro do `<Canvas>`. Sem
 * uma fronteira própria aqui, o throw sobe até o `ErrorBoundary name="Application"`
 * do `layout.tsx` e a **tela inteira** vira fallback — espinha e trilho de
 * tempo somem junto, e o usuário não consegue nem navegar para fora. Com esta
 * fronteira, uma falha do palco degrada o palco: o cromo continua de pé.
 *
 * O texto diz o que de fato aconteceu (a malha falhou), nunca finge palco
 * vazio; `pointer-events-none` no invólucro mantém o contrato do z0 — só o
 * botão de recomeçar recaptura o ponteiro.
 */
function StageFallback({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div
      data-testid="stage-fallback"
      role="status"
      className="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
    >
      <div className="glass pointer-events-auto flex max-w-[420px] flex-col items-start gap-3 rounded-lg p-5">
        <MicroLabel>Palco 3D · falha</MicroLabel>
        <p className="text-[length:var(--text-base)] text-primary">
          A malha desta simulação não pôde ser desenhada.
        </p>
        <p className="font-mono text-[length:var(--text-xs)] break-words text-tertiary">
          {error.message || "—"}
        </p>
        <p className="text-[length:var(--text-xs)] text-secondary">
          O restante da sala de controle continua utilizável.
        </p>
        <button
          type="button"
          onClick={reset}
          data-liquid=""
          className="min-h-[44px] cursor-pointer rounded-sm bg-accent px-4 font-semibold text-[color:var(--bg-base)]"
        >
          Tentar desenhar de novo
        </button>
      </div>
    </div>
  );
}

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
  const specimen = useStageStore((s) => s.specimen);

  return (
    <CommandPalette>
      {/* Rastreador do material Liquid Glass (globals.css §9): um ouvinte
       * delegado que alimenta as duas variáveis de posição do realce
       * especular. Mora aqui porque o `ControlRoom` nunca desmonta — assim a
       * assinatura é feita uma vez pela vida da aba, e todo alvo `data-liquid`
       * de qualquer rota já nasce ligado, sem prop nem fio para lembrar. */}
      <LiquidPointer />
      <div className="relative h-screen w-screen overflow-hidden bg-base">
        {/* Fronteira própria do palco (spec §4.1): falha de malha degrada o
         * palco, nunca o app inteiro. */}
        <ErrorBoundary
          name="Palco"
          fallback={(error, reset) => <StageFallback error={error} reset={reset} />}
        >
          <FieldStage />
        </ErrorBoundary>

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
              <ModeSurface surface={surface} specimen={specimen}>
                {children}
              </ModeSurface>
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
