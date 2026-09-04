"use client";

import { useEffect } from "react";
import { useStageStore, type StageIntent } from "@/lib/stores/stage";

/**
 * Declara, a partir de uma rota, como ela quer o palco 3D.
 *
 * No App Router o layout não consegue ler exports do módulo da página filha,
 * então a intenção é declarada por hook e não por `export const` (correção ao
 * spec §4.3).
 */
export function useStageIntent(intent: StageIntent): void {
  const applyIntent = useStageStore((s) => s.applyIntent);
  const { specimen, hud, surface } = intent;

  useEffect(() => {
    applyIntent({ specimen, hud, surface });
  }, [applyIntent, specimen, hud, surface]);
}
