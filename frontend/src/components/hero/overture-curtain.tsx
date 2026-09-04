"use client";

/**
 * A cortina da abertura: a marca, o nome, e a saída de cena dos dois.
 *
 * Ela existe separada do herói porque tem um dono de tela diferente: enquanto a
 * cortina está montada, o `<h1>` da página é "Poro3D"; quando ela sai, o `<h1>`
 * passa a ser o nome do campo em cena. Dois `<h1>` ao mesmo tempo seriam um
 * defeito de estrutura, e mantê-los em componentes irmãos com montagem
 * exclusiva é o que garante que isso não aconteça (há teste).
 *
 * Movimento só por `opacity` e `transform` (regra 5 do DESIGN.md), e sem
 * animar nada dentro do `<Mark>` — o contrato dele diz para animar o contêiner.
 * Com `prefers-reduced-motion` a cortina nem chega a ser montada: o herói já
 * nasce na etapa final.
 */

import { Mark } from "@/components/ui/mark";
import { HudText, MicroLabel } from "@/components/ui/hud";
import { cn } from "@/lib/utils";
import { reached, type OverturePhase } from "./overture-choreography";

/**
 * Lado do quadrado da marca, em px.
 *
 * O bloco pintado ocupa 87,5 % da largura do quadrado (contrato do `Mark`),
 * então 220 dá ~192 px de silhueta — o mesmo tamanho de onde o campo 3D começa
 * a crescer na etapa (c), com `EMERGE_FROM` a 0,28 da largura final. É o que
 * faz a passagem ler como "o ícone virou o campo" e não como um corte entre
 * dois desenhos.
 */
export const OVERTURE_MARK_SIZE = 220;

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
  const marcaVisivel = reached(phase, "mark") && !reached(phase, "emerge");
  const nomeVisivel = reached(phase, "name") && !reached(phase, "emerge");

  return (
    <div
      data-testid="overture-curtain"
      data-phase={phase}
      // Sem ponteiro: a cortina cobre o campo inteiro e roubaria o arrasto que
      // gira o objeto. Ela é imagem, não controle.
      /* `motion-reduce:hidden` e não só o estado inicial do hook: com
         `prefers-reduced-motion` a cortina não deve aparecer NUNCA, e o hook
         só descobre a preferência depois da hidratação (`matchMedia` não
         existe no servidor). Sem esta media query a cortina pisca até a
         hidratação — medido, e visível em desenvolvimento por vários segundos.
         Ela é a única forma de a regra valer já no primeiro pixel pintado. */
      className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-6 motion-reduce:hidden"
    >
      <div
        data-testid="overture-mark"
        className={cn(
          TRANSICAO,
          "duration-[700ms]",
          marcaVisivel
            ? "scale-100 opacity-100"
            : reached(phase, "emerge")
              // Ao dissolver, a marca CRESCE em vez de encolher: ela não sai de
              // cena, ela é atravessada pela câmera que se aproxima do campo.
              ? "scale-[1.45] opacity-0"
              : "scale-[0.86] opacity-0",
        )}
      >
        <Mark size={OVERTURE_MARK_SIZE} />
      </div>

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
          Poroelasticidade 3D · equações de Biot acopladas em elementos finitos
        </MicroLabel>
      </div>
    </div>
  );
}
