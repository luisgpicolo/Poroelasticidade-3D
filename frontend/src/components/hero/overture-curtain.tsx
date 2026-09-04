"use client";

/**
 * A cortina da abertura: o NOME, e só ele.
 *
 * O ícone saiu daqui. Na primeira volta ele era um `<Mark>` SVG crescendo no
 * DOM por cima do canvas, e lia como duas coisas: um adesivo esmaecendo e um
 * objeto aparecendo por baixo. Agora a marca é geometria dentro do palco
 * (`mark-solid.ts`) — mesmo material, mesmo lugar, mesmo tamanho do campo —, e
 * o que resta em HTML é o texto, que é a única parte que HTML faz melhor.
 * O `<Mark>` SVG continua onde sempre coube: espinha, telemetria e favicon.
 *
 * ## Os dois `<h1>`, e o que de fato impede o defeito
 *
 * Enquanto a cortina está montada existem **dois** `<h1>` no documento: o
 * "Poro3D" daqui e o nome do campo nas sobreposições do herói. Uma volta
 * anterior deste comentário afirmava que eles eram irmãos de montagem
 * exclusiva; **não são**, e o HTML do servidor de `/` mostra os dois lado a
 * lado desde que a rota passou a entregar a abertura já velada.
 *
 * O que impede o defeito de acessibilidade é o `aria-hidden` (com `inert`) que
 * o herói põe nas sobreposições enquanto a coreografia corre: o segundo `<h1>`
 * existe na marcação e não existe na árvore de acessibilidade. É por isso que
 * o teste desta cortina afirma "o único `<h1>` **da cortina**" — ele mede a
 * cortina isolada, não o documento — e é por isso que
 * `hero-field-selector.test.tsx` lê o título do campo com `.at(-1)`.
 *
 * Movimento só por `opacity` e `transform` (regra 5 do DESIGN.md). Com
 * `prefers-reduced-motion` a cortina não pinta um pixel: o hook a pula depois
 * de hidratar, e `motion-reduce:hidden` a apaga já no primeiro quadro.
 */

import { HudText, MicroLabel } from "@/components/ui/hud";
import { cn } from "@/lib/utils";
import { reached, type OverturePhase } from "./overture-choreography";

const TITULO_STYLE = {
  fontSize: "clamp(56px, 9vw, var(--text-display))",
  lineHeight: "var(--leading-display)",
  letterSpacing: "var(--tracking-display)",
} as const;

/** Transição comum: só opacidade e transformação, com a curva do sistema. */
const TRANSICAO =
  "transition-[opacity,transform,translate,scale] ease-[var(--ease-out-instrument)] " +
  "motion-reduce:transition-none";

export function OvertureCurtain({ phase }: { phase: OverturePhase }) {
  const nomeVisivel = reached(phase, "name") && !reached(phase, "emerge");

  return (
    <div
      data-testid="overture-curtain"
      data-phase={phase}
      /* Sem ponteiro: a cortina cobre o campo inteiro e roubaria o arrasto que
         gira o objeto. Ela é imagem, não controle.
         `motion-reduce:hidden` e não só o estado inicial do hook: com
         `prefers-reduced-motion` a cortina não deve aparecer NUNCA, e o hook só
         descobre a preferência depois da hidratação (`matchMedia` não existe no
         servidor). Sem esta media query a cortina pisca até a hidratação. */
      className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-end motion-reduce:hidden"
      /* O nome fica na METADE DE BAIXO da tela: a marca sólida ocupa o centro,
         dentro do canvas, e um texto por cima dela taparia justamente o objeto
         que a etapa (a) existe para apresentar. */
      style={{ paddingBottom: "12vh" }}
    >
      <div
        data-testid="overture-name"
        className={cn(
          TRANSICAO,
          "duration-[600ms] flex flex-col items-center gap-2 text-center",
          nomeVisivel
            ? "translate-y-0 opacity-100"
            : reached(phase, "emerge")
              ? "-translate-y-2 opacity-0"
              : "translate-y-3 opacity-0",
        )}
      >
        <HudText as="h1" className="block font-medium" style={TITULO_STYLE}>
          Poro3D
        </HudText>
        <MicroLabel className="block">
          3D poroelasticity · coupled Biot equations
        </MicroLabel>
        <p className="mt-3 text-[length:var(--text-sm)] text-secondary">
          By Luís Gustavo Picolo
        </p>
        <p className="max-w-[46ch] px-5 font-mono text-[length:var(--text-xs)] leading-relaxed text-tertiary">
          MBA project · Software Engineering and Data Science &amp; Analytics · USP/ESALQ
        </p>
      </div>
    </div>
  );
}
