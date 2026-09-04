"use client";

/**
 * A coreografia da abertura — as quatro etapas, e quando cada uma entra.
 *
 * O pedido do dono: "o hero começando com o ícone aparecendo, o nome, bem
 * cinematográfico, e depois seguindo para o reservatório."
 *
 * A leitura que a etapa (c) materializa: **o ícone É a silhueta do campo.** A
 * marca (`ui/mark.tsx`) é gerada da mesma máscara de células ativas de
 * `volve.json` que o herói põe em cena — 931 células, 40,5 %. Então a passagem
 * do ícone para o reservatório não é uma troca de dois desenhos parecidos: é o
 * mesmo dado ganhando volume. A marca dissolve no lugar exato de onde o campo
 * cresce, e o campo cresce de um tamanho próximo ao dela.
 *
 * As durações vivem aqui, puras, para poderem ser lidas por teste sem relógio
 * de parede nem `<Canvas>`.
 */

import { useEffect, useState } from "react";

export type OverturePhase = "mark" | "name" | "emerge" | "done";

/**
 * Instante de entrada de cada etapa, em milissegundos desde a montagem.
 *
 * Os intervalos não são iguais de propósito: 900 ms para a marca respirar
 * sozinha, 1,2 s para o nome ser lido, 1,3 s para a dissolução e a emergência
 * se sobreporem. O total, 3,4 s, é o teto que eu aceitaria antes de a abertura
 * virar obstáculo — e ela é pulável a qualquer momento (ver `useOvertureChoreography`).
 */
export const OVERTURE_STEPS: Record<OverturePhase, number> = {
  mark: 0,
  name: 900,
  emerge: 2100,
  done: 3400,
};

/** Ordem das etapas, do começo ao fim. */
export const OVERTURE_ORDER: readonly OverturePhase[] = [
  "mark",
  "name",
  "emerge",
  "done",
];

/** Etapa em vigor num dado instante. */
export function phaseAt(elapsedMs: number): OverturePhase {
  let atual: OverturePhase = "mark";
  for (const fase of OVERTURE_ORDER) {
    if (elapsedMs >= OVERTURE_STEPS[fase]) atual = fase;
  }
  return atual;
}

/** A etapa já chegou (ou passou) do marco pedido? */
export function reached(phase: OverturePhase, marco: OverturePhase): boolean {
  return OVERTURE_STEPS[phase] >= OVERTURE_STEPS[marco];
}

export interface ChoreographyOptions {
  /** False until the visual stage has produced its first frame. */
  ready?: boolean;
  /**
   * Movimento reduzido: a coreografia inteira é pulada e o estado final entra
   * de uma vez. É a exigência da ruling 2 e da regra 5 do DESIGN.md — com
   * `prefers-reduced-motion` não existe "versão curta", existe estado final.
   */
  reducedMotion: boolean;
  /**
   * Verdadeiro quando não há por que encenar: o palco não está mais na
   * abertura (a rota já entrou na plataforma, ou o usuário chegou rolado).
   */
  skip: boolean;
}

/**
 * Toca a coreografia e devolve a etapa corrente.
 *
 * `setTimeout` e não `requestAnimationFrame`: as etapas são instantes, não
 * interpolação — quem interpola é o CSS (opacidade e transformação) e o
 * `useFrame` da cena. Um laço de rAF aqui só reimplementaria um relógio pior.
 *
 * Devolve também `skipToEnd`, que qualquer interação pode chamar: quem já
 * mexeu no ponteiro ou no teclado decidiu que quer o produto, não o filme.
 */
export function useOvertureChoreography({
  reducedMotion,
  skip,
  ready = true,
}: ChoreographyOptions): { phase: OverturePhase; skipToEnd: () => void } {
  const [phase, setPhase] = useState<OverturePhase>(() =>
    reducedMotion || skip ? "done" : "mark",
  );

  useEffect(() => {
    if (reducedMotion || skip) {
      setPhase("done");
      return;
    }
    // Do not spend the opening while WebGL support is still being probed or
    // while the canvas has not painted its first frame.
    if (!ready) return;
    if (phase === "done") return;

    const relogios = OVERTURE_ORDER.filter(
      (f) => OVERTURE_STEPS[f] > OVERTURE_STEPS[phase],
    ).map((f) =>
      setTimeout(() => setPhase(f), OVERTURE_STEPS[f] - OVERTURE_STEPS[phase]),
    );

    return () => relogios.forEach(clearTimeout);
    // `phase` fora das dependências seria o correto para um agendamento único,
    // mas ele entra porque `skipToEnd` pode saltar no meio: reagendar a partir
    // da etapa nova é o que impede um relógio velho de puxar a coreografia de
    // volta para trás.
  }, [reducedMotion, skip, ready, phase]);

  return { phase, skipToEnd: () => setPhase("done") };
}
