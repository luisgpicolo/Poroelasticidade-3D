"use client";

import { useEffect, useLayoutEffect } from "react";
import { useStageStore, type StageIntent } from "@/lib/stores/stage";

/**
 * `useLayoutEffect` no cliente, `useEffect` no servidor.
 *
 * O palco 3D não desmonta entre rotas, então a intenção precisa ser aplicada
 * ANTES do paint — com `useEffect` o browser chega a pintar um frame com o HUD
 * da rota anterior. `useLayoutEffect` puro emitiria aviso na pré-renderização
 * do Next, daí a escolha por ambiente.
 */
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Declara, a partir de uma rota, como ela quer o palco 3D.
 *
 * No App Router o layout não consegue ler exports do módulo da página filha,
 * então a intenção é declarada por hook e não por `export const` (correção ao
 * spec §4.3).
 */
export function useStageIntent(intent: StageIntent): void {
  const applyIntent = useStageStore((s) => s.applyIntent);
  const { specimen, hud, surface, overture } = intent;

  // As quatro chaves entram na lista de dependências **desestruturadas**, e
  // não o objeto `intent`: a rota o reconstrói a cada render, então depender do
  // objeto reaplicaria a intenção a cada quadro. `overture` é opcional; ausente
  // vira `"platform"` dentro de `applyIntent`, que é o padrão de toda rota que
  // não é a abertura.
  useIsomorphicLayoutEffect(() => {
    applyIntent({ specimen, hud, surface, overture });
  }, [applyIntent, specimen, hud, surface, overture]);
}
