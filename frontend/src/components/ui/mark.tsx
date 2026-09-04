"use client";

import { useId } from "react";
import { interpolateTurbo } from "d3-scale-chromatic";
import {
  MARK_DEPTH,
  MARK_GRADIENT_STOPS,
  MARK_PATH,
  MARK_SHADOW_OPACITY,
  MARK_TURBO_RANGE,
  MARK_VIEW,
} from "@/lib/mark-silhouette";
import { cn } from "@/lib/utils";

/**
 * A marca do Poro3D — a silhueta REAL do campo de Volve, extrudada.
 *
 * ## Por que ela é isto
 *
 * O contorno vem de `src/lib/mark-silhouette.ts`, que é **gerado** por
 * `scripts/gerar-marca.mjs` a partir da máscara de células ativas de
 * `src/lib/reservoir-grids/volve.json` — o mesmo arquivo que o herói coloca em
 * cena, as mesmas 931 células (40,5%) que ele anuncia em tela. A marca é
 * portanto dado, não ilustração, que é a única forma coerente com a §5 do
 * DESIGN.md: num produto onde nenhum número é inventado, o logo também não
 * pode ser. Regerar: `node scripts/gerar-marca.mjs`.
 *
 * ## "3D" aqui é leitura de volume, não WebGL
 *
 * O pedido era um ícone que lesse como um mini reservatório sólido. A resposta
 * fácil seria um terceiro `<canvas>` — e seria a errada: `canvasMounts` é uma
 * métrica rastreada do projeto (hoje 2), o palco permanente da §7 existe
 * justamente para que só haja UM contexto WebGL, e nada disso se paga por um
 * ícone de 18 px. Três camadas de SVG dão a mesma leitura de sólido por três
 * ordens de grandeza menos de custo:
 *
 * | Camada    | Deslocamento     | Tinta                       |
 * |-----------|------------------|-----------------------------|
 * | sombra    | `2 × MARK_DEPTH` | teal escuro a 45%           |
 * | lateral   | `MARK_DEPTH`     | teal escuro opaco           |
 * | topo      | 0                | degradê Turbo (profundidade)|
 *
 * As três são o **mesmo** `d` transladado: é uma extrusão vista de frente, não
 * três desenhos que por acaso se parecem. Se a silhueta mudar, mudam juntas.
 *
 * ## Cor
 *
 * A face de topo é pintada por `interpolateTurbo` — o único colormap do
 * sistema (DESIGN.md §4), gerado aqui pelo mesmo interpolador que pinta a
 * malha e a chapa, nunca por um gradiente CSS escrito à mão. A faixa
 * (`MARK_TURBO_RANGE`) vai do raso ao profundo, a mesma direção que
 * `hero/volve-geometry.ts` dá à profundidade. As laterais são token
 * (`--accent-pressed`), via utilitário Tailwind — nenhum literal aqui.
 *
 * ## Tamanhos
 *
 * `size` é o lado do quadrado em px. A silhueta é normalizada num viewBox
 * quadrado, então o componente nunca distorce. Pontos de uso conhecidos:
 * 18 px na espinha, 24 px na barra de telemetria, 120–200 px na abertura do
 * herói. A 18 px cada camada da extrusão vale 1,8 px — o mínimo que ainda lê
 * como degrau e não como borrão; é o que fixa `MARK_DEPTH` em 2,4 unidades.
 *
 * ## Acessibilidade
 *
 * Sempre `aria-hidden`. A marca é decoração ao lado de um rótulo que já existe
 * (o `aria-label` da espinha, o texto "Poro3D" da telemetria). Quem usar a
 * marca sozinha, sem texto ao lado, precisa dar o nome no elemento que a
 * envolve — não dentro dela.
 */
export interface MarkProps {
  /** Lado do quadrado, em px. Padrão 18 (o tamanho da espinha). */
  size?: number;
  /** Classes extras no `<svg>`. Para posicionamento, nunca para cor de dado. */
  className?: string;
}

export function Mark({ size = 18, className }: MarkProps) {
  /* `useId` traz delimitadores (`«r0»` no React 19) que não sobrevivem a um
     `url(#...)`; a mesma limpeza que `space-time-plate.tsx` já faz. */
  const gradiente = `marca-topo-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <svg
      data-testid="mark"
      width={size}
      height={size}
      viewBox={`0 0 ${MARK_VIEW} ${MARK_VIEW}`}
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0", className)}
    >
      <defs>
        {/* Degradê gerado do MESMO interpolador que pinta o campo — a regra da
            legenda (DESIGN.md §4) vale para a marca pelo mesmo motivo: um
            gradiente escrito à mão mentiria sobre o mapeamento. */}
        <linearGradient id={gradiente} x1="0" y1="0" x2="0" y2="1">
          {Array.from({ length: MARK_GRADIENT_STOPS }, (_, i) => {
            const u = i / (MARK_GRADIENT_STOPS - 1);
            const t =
              MARK_TURBO_RANGE.from + u * (MARK_TURBO_RANGE.to - MARK_TURBO_RANGE.from);
            return (
              <stop
                key={i}
                data-testid={`mark-stop-${i}`}
                offset={u}
                stopColor={interpolateTurbo(t)}
              />
            );
          })}
        </linearGradient>
      </defs>

      <path
        data-testid="mark-sombra"
        d={MARK_PATH}
        transform={`translate(0 ${MARK_DEPTH * 2})`}
        opacity={MARK_SHADOW_OPACITY}
        className="fill-accent-pressed"
      />
      <path
        data-testid="mark-lateral"
        d={MARK_PATH}
        transform={`translate(0 ${MARK_DEPTH})`}
        className="fill-accent-pressed"
      />
      <path data-testid="mark-topo" d={MARK_PATH} fill={`url(#${gradiente})`} />
    </svg>
  );
}
