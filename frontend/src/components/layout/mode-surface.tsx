"use client";

import type { ReactNode } from "react";
import type { StageSpecimen, StageSurface } from "@/lib/stores/stage";
import { GlassPanel } from "@/components/ui/hud";

/**
 * Superfície de modo (spec §4.4, camada z10 da arquitetura §4.1): o
 * contêiner onde a rota renderiza. `transparent` não pinta nada — a rota
 * controla o próprio espaço sobre o palco. `glass-dock` e `glass-full` dão à
 * rota um painel `.glass` ancorado, sem que ela precise saber disso.
 *
 * ## Contrato do ponteiro na superfície `transparent`
 *
 * O invólucro de cromo do `ControlRoom` é `pointer-events-none` de propósito:
 * sem isso ele cobre a tela inteira e rouba todo clique antes que chegue ao
 * `<canvas>` do palco (z0). Como `pointer-events` é herdado, uma rota
 * `transparent` nasce, por herança, **inteira sem ponteiro** — foi assim que a
 * rota inicial `/` perdeu giro do herói, rolagem e todos os acordeões.
 *
 * Quem sabe resolver isso é esta superfície, não cada rota: exigir que a rota
 * lembre de `pointer-events-auto` em cada elemento é uma armadilha que a
 * próxima rota `transparent` pisa de novo. A regra que aplicamos aqui é a
 * única que serve às duas situações reais, e ela sai do próprio `specimen`
 * declarado pela rota — isto é, de haver ou não algo alcançável no palco:
 *
 * - `specimen: "none"` — o palco está ocioso (grade e gizmo, decorativos).
 *   Não há nada por baixo para alcançar, então **a rota recebe o ponteiro
 *   inteiro** e não precisa saber que existe um palco. É o caso de `/`.
 * - `specimen: "current" | "gallery"` — o corpo de prova É o conteúdo
 *   principal; o usuário precisa girar, aproximar e deslocar a malha. Então o
 *   ponteiro continua com o palco por padrão, e a rota recaptura **só onde
 *   desenha**, com `pointer-events-auto` nos painéis flutuantes. É o caso de
 *   `/simulations/[id]`, e é o comportamento que a Task 8b consertou: as áreas
 *   vazias seguem entregando o clique ao `<canvas>`.
 *
 * O invólucro do primeiro caso é `display: contents` (`className="contents"`):
 * ele não gera caixa nenhuma — não muda layout, não vira bloco de contenção
 * para os `absolute` da rota, não pinta — e mesmo assim devolve
 * `pointer-events: auto` à subárvore inteira por herança.
 */
export function ModeSurface({
  surface,
  specimen,
  children,
}: {
  surface: StageSurface;
  /** O que o palco mostra — decide de quem é o ponteiro em `transparent`. */
  specimen: StageSpecimen;
  children: ReactNode;
}) {
  if (surface === "glass-dock") {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-4">
        {/* `max-h`, nao `h`: o dock ja e dimensionado pelo conteudo, entao o
            teto so tem efeito em quem encosta nele. A 42vh o /dashboard
            escondia 35% do proprio conteudo atras de rolagem (577px de
            conteudo em 376px visiveis) enquanto 53% da tela mostrava grade
            vazia — medido a 1440x900. A 72vh o conteudo cabe inteiro e ainda
            sobra palco; as rotas enxutas continuam do tamanho que eram. */}
        <GlassPanel className="pointer-events-auto max-h-[72vh] w-full max-w-5xl overflow-y-auto rounded-xl">
          {children}
        </GlassPanel>
      </div>
    );
  }

  if (surface === "glass-full") {
    // Mesmo padrão do `glass-dock` acima: o invólucro deixa o ponteiro
    // atravessar (a margem `p-4` sobra pro palco 3D por baixo), só o vidro
    // sólido recaptura.
    return (
      <div className="pointer-events-none absolute inset-0 z-10 flex p-4">
        <GlassPanel className="pointer-events-auto flex-1 overflow-y-auto rounded-xl p-[var(--space-6)]">
          {children}
        </GlassPanel>
      </div>
    );
  }

  // transparent — nenhuma tinta e nenhuma caixa: a rota é dona do espaço.
  // Com o palco ocioso, ela é dona do ponteiro junto (ver o contrato acima).
  if (specimen === "none") {
    return (
      <div data-testid="mode-surface-pointer" className="contents pointer-events-auto">
        {children}
      </div>
    );
  }

  // Palco com corpo de prova: o ponteiro é dele nas áreas vazias; a rota
  // recaptura onde desenha.
  return <>{children}</>;
}
