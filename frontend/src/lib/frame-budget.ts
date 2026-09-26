/**
 * Quadros de animação: o que foi PEDIDO contra o que EXISTE.
 *
 * ── O defeito que este módulo existe para fechar ────────────────────────────
 * Rodar o preset Volve com 50 passos abria a simulação mostrando
 * `F 0/6 · 50 passos`. A interface afirmava 50 e entregava 7 quadros, e nada na
 * página avisava. É o que a seção "Dado honesto" do `DESIGN.md` proíbe: número
 * em mono tabular parece medição, e "50 passos" ao lado de 6 quadros é uma
 * medição falsa.
 *
 * ── De onde vem a diferença (estado em 2026-09-26) ──────────────────────────
 * Nenhum caminho analítico corta quadros hoje. O solver produz um instante por
 * passo, e a representação analítica exata (constantes + altura de coluna e
 * profundidade normalizada por nó) viaja da rota hospedada até o navegador;
 * cada quadro é avaliado sob demanda pela mesma equação. Um Volve de 100
 * passos abre com 101/101 quadros. Os dois cortes que existiam — o orçamento
 * de amostras do solver (~700k) e o orçamento de 150.000 nós×quadro da rota
 * `/api/v1/solver/analytical` (que deixava 6 de 101 quadros no Volve) — foram
 * removidos, e `tests/app/frame-honesty.test.ts` prende a contagem completa.
 *
 * A lacuna continua legítima em outros caminhos, e a frase continua valendo:
 *   • FEM real (`fenicsx_biot`) pode gravar menos instantes que passos, e o
 *     cache do navegador ainda poda esse caminho para caber na cota;
 *   • execução interrompida — `shouldStop` trunca o laço de tempo, e os
 *     quadros que faltam nunca chegaram a ser calculados;
 *   • `densidade-da-malha` fica para um backend que declare um orçamento de
 *     amostras; nenhum caminho analítico o usa mais.
 *
 * ── A regra ─────────────────────────────────────────────────────────────────
 * Uma execução completa tem UM quadro por passo, mais o instante `t = 0`. Logo
 * `expectedFrames = requestedSteps + 1`. Abaixo disso a tela precisa dizer os
 * três números e a causa; sem medição, travessão — nunca zero, nunca `--`.
 */

/** Por que a animação tem menos quadros do que passos pedidos. */
export type FrameGapReason =
  /** O orçamento de amostras por execução não comporta um quadro por passo. */
  | "densidade-da-malha"
  /** O laço de tempo foi interrompido antes do fim. */
  | "execucao-interrompida"
  /** A execução ainda está correndo; os quadros que faltam virão. */
  | "execucao-em-andamento"
  /** Sabemos que falta, não sabemos por quê. Dizer isso é a resposta honesta. */
  | "desconhecida";

/** Leitura da disponibilidade de quadros de uma execução. */
export interface FrameAvailability {
  /** Passos de tempo que a configuração pediu. `0` quando não se sabe. */
  requestedSteps: number;
  /** Quadros que a malha realmente traz (o instante `t = 0` incluído). */
  availableFrames: number;
  /** Quadros de uma execução completa: um por passo, mais o instante inicial. */
  expectedFrames: number;
  /** Há um quadro por passo? Falso só quando há medição E ela ficou abaixo. */
  complete: boolean;
  /** Os dois lados da comparação foram medidos? */
  known: boolean;
}

/** Inteiro não negativo, ou `0` para "não medido". Nada de `NaN` entrando. */
function asCount(value: number | undefined | null): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

/**
 * Compara o pedido com o que existe.
 *
 * Sem um dos dois lados, `known` é falso e nada é afirmado: a ausência de
 * medição não vira "0 de 51", que seria uma afirmação sobre o que não se sabe.
 * E `complete` fica `true` quando só falta o número de passos pedidos, porque
 * aí não há lacuna a alegar — só ignorância sobre o pedido.
 */
export function frameAvailability(
  requestedSteps: number | undefined | null,
  availableFrames: number | undefined | null,
): FrameAvailability {
  const requested = asCount(requestedSteps);
  const available = asCount(availableFrames);
  const expected = requested > 0 ? requested + 1 : available;
  const known = requested > 0 && available > 0;
  return {
    requestedSteps: requested,
    availableFrames: available,
    expectedFrames: expected,
    complete: known ? available >= expected : requested === 0,
    known,
  };
}

const nf = (n: number) => n.toLocaleString("en-US");

/**
 * Leitura curta para o trilho: `7/51 quadros`, ou travessão sem medição.
 *
 * `—` (travessão), nunca `--`: dois hifens alinham diferente em fonte tabular
 * e não leem como ausência para leitor de tela.
 */
export function frameCountLabel(a: FrameAvailability): string {
  if (!a.known) return "—";
  return `${nf(a.availableFrames)}/${nf(a.expectedFrames)} frames`;
}

/**
 * Contagem para o cabeçalho, SEMPRE visível: `101/101 frames` quando os dois
 * lados foram medidos, `7 frames` quando só a malha é conhecida, e `— frames`
 * sem medição nenhuma (nunca `0 frames`, que afirmaria ter medido zero).
 */
export function frameSummaryLabel(a: FrameAvailability): string {
  if (a.known) return frameCountLabel(a);
  if (a.availableFrames > 0) return `${nf(a.availableFrames)} ${a.availableFrames === 1 ? "frame" : "frames"}`;
  return "— frames";
}

/**
 * A frase que a tela mostra. `null` quando a animação está completa — só o que
 * está faltando vira texto.
 *
 * `nodeCount` entra na frase só quando é conhecido: sem ele a causa continua
 * nomeada, mas o número que a explica não é inventado.
 */
export function describeFrameGap(
  a: FrameAvailability,
  opts: { reason: FrameGapReason; nodeCount?: number },
): string | null {
  if (!a.known) {
    if (a.requestedSteps === 0) return null;
    return (
      `Animation frames: — of ${nf(a.expectedFrames)} ` +
      `(${nf(a.requestedSteps)} requested steps). This run's mesh was unavailable.`
    );
  }
  if (a.complete) return null;

  const cabeca =
    `Sampled animation: ${nf(a.availableFrames)} of ${nf(a.expectedFrames)} frames ` +
    `(${nf(a.requestedSteps)} requested steps).`;

  switch (opts.reason) {
    case "densidade-da-malha": {
      const nodes = asCount(opts.nodeCount);
      const density = nodes > 0 ? `The mesh has ${nf(nodes)} nodes, and the` : "The";
      return (
        `${cabeca} ${density} per-run sample budget cannot retain ` +
        `one frame per step. Geometry, fields, and the final instant are complete.`
      );
    }
    case "execucao-interrompida":
      return (
        `${cabeca} The run stopped before completion — the missing frames ` +
        `were not calculated.`
      );
    case "execucao-em-andamento":
      return `${cabeca} The run has not finished; the missing frames will arrive.`;
    case "desconhecida":
      return `${cabeca} The reason was not recorded.`;
  }
}

/**
 * A frase que a TELA mostra — a mesma de `describeFrameGap`, mais o estado de
 * carregamento.
 *
 * `DESIGN.md` §5.6 pede três estados separados: carregando, vazio desenhado e
 * erro. Enquanto a malha está a caminho — e numa execução regenerada isso é a
 * regeneração inteira, 1 a 2 s — não há medição nenhuma, e o aviso âmbar dizia
 * "a malha desta execução não chegou". Isso funde "carregando" com "ausente":
 * anuncia uma falha que não aconteceu, e some sozinho quando a malha entra.
 *
 * Silêncio aqui não é o silêncio proibido: o palco já desenha "Carregando
 * malha…" e o trilho já mostra `F —/—`. O que se cala é a ALEGAÇÃO sobre uma
 * medição que ainda não existe.
 */
export function frameGapNotice(input: {
  requestedSteps: number | undefined | null;
  availableFrames: number | undefined | null;
  reason: FrameGapReason;
  nodeCount?: number;
  /** A malha ainda está sendo buscada ou regenerada. */
  meshLoading: boolean;
}): string | null {
  if (input.meshLoading) return null;
  return describeFrameGap(
    frameAvailability(input.requestedSteps, input.availableFrames),
    { reason: input.reason, nodeCount: input.nodeCount },
  );
}
