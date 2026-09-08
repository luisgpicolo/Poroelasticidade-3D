"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { FieldStage } from "@/components/stage/field-stage";
import { CommandPalette } from "@/components/command-palette";
import { ErrorBoundary } from "@/components/error-boundary";
import { routeOpensOverture, useStageStore } from "@/lib/stores/stage";
import { Spine } from "./spine";
import { TelemetryBar } from "./telemetry-bar";
import { TimeRail } from "./time-rail";
import { ModeSurface } from "./mode-surface";
import { HudLayer } from "./hud-layer";
import { MicroLabel } from "@/components/ui/hud";
import { LiquidPointer } from "@/components/ui/liquid-glass";
import { WorkspaceGuide } from "@/components/onboarding/workspace-guide";
import { cn } from "@/lib/utils";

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
        <MicroLabel>3D stage · error</MicroLabel>
        <p className="text-[length:var(--text-base)] text-primary">
          This simulation&apos;s mesh could not be rendered.
        </p>
        <p className="font-mono text-[length:var(--text-xs)] break-words text-tertiary">
          {error.message || "—"}
        </p>
        <p className="text-[length:var(--text-xs)] text-secondary">
          The rest of the control room remains available.
        </p>
        <button
          type="button"
          onClick={reset}
          data-liquid=""
          className="min-h-[44px] cursor-pointer rounded-sm bg-accent px-4 font-semibold text-[color:var(--bg-base)]"
        >
          Retry rendering
        </button>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Cortina do cromo — o que a abertura cinematográfica esconde
   ═══════════════════════════════════════════════════════════════════════════ */

/** Para onde cada peça de cromo sai de cena. */
type ChromeExit = "left" | "up" | "down";

const EXIT_TRANSFORM: Record<ChromeExit, string> = {
  left: "-translate-x-full",
  up: "-translate-y-full",
  down: "translate-y-full",
};

/**
 * Invólucro de uma peça de cromo que a abertura faz sair de cena.
 *
 * Três decisões, e o motivo de cada uma:
 *
 * 1. **`opacity` + `translate`, nunca `display`/`width`/`height`.** É a regra 5
 *    do DESIGN.md, e aqui ela também é o que impede um salto de layout: a peça
 *    continua ocupando o lugar dela, então a caixa onde o herói desenha tem a
 *    MESMA largura na abertura e na plataforma. Se o cromo colapsasse, o campo
 *    3D mudaria de tamanho no instante exato da transição de entrada — o
 *    contrário do que o dono pediu ("o reservatório ainda no meio").
 *    O espaço reservado é preto sobre preto AMOLED: não se vê que está lá.
 * 2. **`inert`.** `opacity: 0` esconde do olho e de mais ninguém: os botões da
 *    espinha continuariam na ordem de tabulação, e o teclado cairia num alvo
 *    invisível. `inert` tira a subárvore do foco, do ponteiro e da árvore de
 *    acessibilidade de uma vez — é o único atributo que faz as três coisas.
 * 3. **`aria-hidden` junto.** Redundante nos navegadores que implementam
 *    `inert`, e a rede de segurança nos que não implementam (o suporte é
 *    recente). Redundância barata contra leitor de tela anunciando cromo que
 *    não está em cena.
 *
 * A transição respeita `prefers-reduced-motion` sem código: o bloco global do
 * `globals.css` zera `transition-duration` para tudo.
 */
function ChromeVeil({
  hidden,
  exit,
  children,
}: {
  hidden: boolean;
  exit: ChromeExit;
  children: ReactNode;
}) {
  return (
    <div
      data-testid={`chrome-veil-${exit}`}
      data-hidden={hidden ? "" : undefined}
      inert={hidden}
      aria-hidden={hidden || undefined}
      className={cn(
        // `translate` E `transform` na lista de propriedades, e a ordem importa
        // pouco menos que a presença das duas: o Tailwind v4 compila
        // `-translate-x-full` para a propriedade **`translate`**, não para
        // `transform`. Medido no navegador — com só `transform` na transição, o
        // `getComputedStyle` do véu reporta `transform: none` e a peça de cromo
        // SALTA para fora da tela em vez de deslizar, embora a opacidade
        // continue esmaecendo. `transform` fica na lista para quem herdar
        // utilitários antigos.
        "pointer-events-auto transition-[opacity,translate,transform]",
        "duration-[var(--duration-entrance)]",
        "ease-[var(--ease-out-instrument)] motion-reduce:transition-none",
        hidden
          ? `opacity-0 ${EXIT_TRANSFORM[exit]}`
          : "translate-x-0 translate-y-0 opacity-100",
      )}
    >
      {children}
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
  const viewport = useStageStore((s) => s.viewport);
  const hud = useStageStore((s) => s.hud);
  const surface = useStageStore((s) => s.surface);
  const specimen = useStageStore((s) => s.specimen);

  /* ── Quem decide se o cromo está velado, e quando ─────────────────────
   *
   * Depois de hidratar: a store, como sempre — a rota `/` declara `opening` e
   * o mantém enquanto estiver acima do limiar de rolagem.
   *
   * ANTES de hidratar: a rota. A intenção só chega à store num efeito de
   * layout, que por definição roda depois do HTML do servidor — então o
   * primeiro HTML de `/` saía com espinha, telemetria e busca **visíveis**, e
   * elas sumiam quando o JavaScript assumia. Medido em desenvolvimento: o
   * piscar durava segundos. É o defeito que esta rodada de conserto pediu para
   * fechar, e é por isso que existe `OVERTURE_ROUTES`.
   *
   * `hidratado` começa `false` no servidor E na primeira renderização do
   * cliente — é isso que faz a marcação bater e não haver aviso de hidratação.
   * O efeito que o vira para `true` roda DEPOIS do efeito de layout que aplica
   * a intenção da rota, então não existe um quadro em que os dois discordem.
   *
   * Ler a store não custa nada aqui: a store não é tocada, só consultada. */
  const overture = useStageStore((s) => s.overture);
  const pathname = usePathname();
  const [hidratado, setHidratado] = useState(false);
  useEffect(() => setHidratado(true), []);

  const opening = hidratado
    ? overture === "opening"
    : routeOpensOverture(pathname);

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
          name="Stage"
          fallback={(error, reset) => <StageFallback error={error} reset={reset} />}
        >
          <div className="absolute overflow-hidden" style={viewport ?? { inset: 0 }}><FieldStage /></div>
        </ErrorBoundary>

        {/* Ponteiro atravessa o cromo por padrão (spec §4 fix): só as peças
         * de cromo reais — espinha, telemetria, trilho de tempo, e os
         * painéis que `ModeSurface`/a rota desenham por cima — recapturam o
         * ponteiro via `pointer-events-auto`. Sem isso este invólucro
         * `absolute inset-0` cobre a tela inteira e intercepta todo clique
         * antes que chegue ao `<canvas>` do `FieldStage` (z0), mesmo nas
         * áreas vazias onde nenhum cromo é desenhado. */}
        <div className="pointer-events-none absolute inset-0 flex" style={{ zIndex: 30 }}>
          <ChromeVeil hidden={opening} exit="left">
            <Spine />
          </ChromeVeil>
          <div className="flex min-w-0 flex-1 flex-col">
            <ChromeVeil hidden={opening} exit="up">
              <TelemetryBar />
            </ChromeVeil>
            <div className="relative min-h-0 flex-1">
              {hud !== "none" && surface === "transparent" && !viewport ? <HudLayer level={hud} /> : null}
              <ModeSurface surface={surface} specimen={specimen}>
                {children}
              </ModeSurface>
            </div>
            <ChromeVeil hidden={opening} exit="down">
              {!viewport && <TimeRail />}
            </ChromeVeil>
          </div>
        </div>
      </div>
      <WorkspaceGuide />
    </CommandPalette>
  );
}
