"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ChevronUp, Maximize2, Minimize2, X } from "lucide-react";
import type { StageSpecimen, StageSurface } from "@/lib/stores/stage";
import { GlassPanel } from "@/components/ui/hud";
import { cn } from "@/lib/utils";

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
 * - `specimen: "current"` — o corpo de prova É o conteúdo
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
 *
 * ## Os três tamanhos do dock
 *
 * O `glass-dock` é o painel que sete rotas dividem, e ele desenha **sobre** o
 * campo 3D permanente: navegar não troca de página, troca o que o palco mostra
 * (§1 do DESIGN.md). Isso é o desenho do produto — mas sem controle nenhum o
 * painel parecia um defeito, porque não havia como sair de baixo dele nem como
 * lê-lo inteiro. Daí os três estados, e a razão de cada um:
 *
 * - `normal` — o de sempre: `max-h-[72vh]`, largura `max-w-5xl`, ancorado
 *   embaixo, com palco visível em volta;
 * - `expanded` — o painel toma a área inteira do modo, para leitura densa;
 * - `collapsed` — o painel sai da frente e o campo 3D fica inteiro à vista.
 *   **Nunca some sem deixar alça**: no lugar dele fica um puxador rotulado,
 *   com o mesmo `aria-controls` do painel.
 *
 * Recolhido, o conteúdo da rota é **desmontado** de propósito. Mantê-lo montado
 * dentro de um `display:none` guardaria o estado da rota, mas os gráficos que
 * montassem ali mediriam 0 px de largura e voltariam achatados quando o painel
 * reabrisse — o custo de remontar (uma releitura de cache) é menor que o de
 * exibir gráfico espremido.
 *
 * Movimento: só `opacity`/`transform` (`slide-up`), nunca `height`/`max-height`
 * — e o `@media (prefers-reduced-motion: reduce)` global já zera a duração.
 * Entre `normal` e `expanded` a árvore JSX é a mesma de propósito: o React
 * troca só as classes, o painel não remonta, e o conteúdo da rota não recarrega
 * a cada clique no botão de expandir.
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
  // Estado do dock: vive aqui, acima das rotas, porque o `ControlRoom` nunca
  // desmonta — quem recolheu o painel continua com ele recolhido ao navegar,
  // que é justamente o que "fechar" quer dizer.
  const [dock, setDock] = useState<DockState>("normal");

  // `Esc` devolve o painel expandido ao tamanho normal. Só no expandido: no
  // tamanho normal o `Esc` pertence ao que a rota desenhar (menus, diálogos).
  useEffect(() => {
    if (dock !== "expanded") return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setDock("normal");
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dock]);

  if (surface === "glass-dock") {
    return (
      <ModeDock state={dock} onChange={setDock}>
        {children}
      </ModeDock>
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

/* ── Dock: os três tamanhos e seus controles ────────────────────────── */

type DockState = "normal" | "expanded" | "collapsed";

const DOCK_PANEL_ID = "mode-surface-dock";

/**
 * Vidro sob o controle e foco por `outline`, não por `box-shadow`: a classe
 * `.glass` é declarada **fora de camada** no `globals.css` e por isso vence
 * qualquer utilitário `shadow-*` do Tailwind (que mora em `@layer utilities`)
 * na cascata. Um anel de foco em `shadow-` aqui simplesmente não pintaria.
 */
const CONTROL_CLASS = cn(
  "glass pointer-events-auto flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center",
  "rounded-md text-tertiary transition-colors duration-150 hover:text-primary",
  "focus-visible:text-primary focus-visible:outline-2 focus-visible:outline-offset-2",
  "focus-visible:outline-[color:var(--accent-primary)]",
);

/** Entrada por `opacity`/`transform` — sem tocar em altura (DESIGN.md §6.5). */
const ENTER_CLASS = "animate-[slide-up_220ms_var(--ease-out-instrument)_both]";

function ModeDock({
  state,
  onChange,
  children,
}: {
  state: DockState;
  onChange: (s: DockState) => void;
  children: ReactNode;
}) {
  if (state === "collapsed") {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-4">
        <button
          type="button"
          onClick={() => onChange("normal")}
          aria-expanded={false}
          // Sem `aria-controls` aqui de propósito: recolhido, o painel não
          // existe no DOM, e apontar para um id ausente é referência quebrada
          // (`aria-valid-attr-value`). O `aria-expanded={false}` já diz que há
          // conteúdo escondido atrás deste botão.
          aria-label="Mostrar o painel desta bancada"
          title="Mostrar o painel desta bancada"
          className={cn(
            "glass pointer-events-auto flex h-9 cursor-pointer items-center gap-2 rounded-full px-4",
            "text-secondary transition-colors duration-150 hover:text-primary",
            "focus-visible:text-primary focus-visible:outline-2 focus-visible:outline-offset-2",
            "focus-visible:outline-[color:var(--accent-primary)]",
            ENTER_CLASS,
          )}
        >
          <ChevronUp size={14} aria-hidden="true" />
          <span className="font-mono text-[length:var(--text-2xs)] tracking-[0.08em] uppercase">
            Mostrar painel
          </span>
        </button>
      </div>
    );
  }

  const expanded = state === "expanded";

  return (
    <div
      className={cn(
        "pointer-events-none absolute z-10 flex justify-center p-4",
        expanded ? "inset-0" : "inset-x-0 bottom-0",
      )}
    >
      <div className={cn("flex w-full flex-col items-end gap-1.5", expanded ? "min-h-0" : "max-w-5xl")}>
        <div role="group" aria-label="Controles do painel" className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange(expanded ? "normal" : "expanded")}
            aria-pressed={expanded}
            aria-controls={DOCK_PANEL_ID}
            aria-label={expanded ? "Restaurar o painel ao tamanho normal" : "Expandir o painel para a área inteira"}
            title={expanded ? "Restaurar o painel ao tamanho normal" : "Expandir o painel para a área inteira"}
            className={CONTROL_CLASS}
          >
            {expanded ? (
              <Minimize2 size={15} aria-hidden="true" />
            ) : (
              <Maximize2 size={15} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onChange("collapsed")}
            aria-expanded
            aria-controls={DOCK_PANEL_ID}
            aria-label="Fechar o painel e liberar o campo 3D"
            title="Fechar o painel e liberar o campo 3D"
            className={CONTROL_CLASS}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <GlassPanel
          id={DOCK_PANEL_ID}
          className={cn(
            "pointer-events-auto w-full overflow-y-auto rounded-xl",
            expanded ? "min-h-0 flex-1" : "max-h-[72vh]",
            ENTER_CLASS,
          )}
        >
          {/* `max-h`, nao `h`: o dock ja e dimensionado pelo conteudo, entao o
              teto so tem efeito em quem encosta nele. A 42vh o /dashboard
              escondia 35% do proprio conteudo atras de rolagem (577px de
              conteudo em 376px visiveis) enquanto 53% da tela mostrava grade
              vazia — medido a 1440x900. A 72vh o conteudo cabe inteiro e ainda
              sobra palco; as rotas enxutas continuam do tamanho que eram. */}
          {children}
        </GlassPanel>
      </div>
    </div>
  );
}
