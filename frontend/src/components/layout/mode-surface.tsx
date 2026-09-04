"use client";

import type { ReactNode } from "react";
import type { StageSurface } from "@/lib/stores/stage";
import { GlassPanel } from "@/components/ui/hud";

/**
 * Superfície de modo (spec §4.4, camada z10 da arquitetura §4.1): o
 * contêiner onde a rota renderiza. `transparent` não pinta nada — a rota
 * controla o próprio espaço sobre o palco. `glass-dock` e `glass-full` dão à
 * rota um painel `.glass` ancorado, sem que ela precise saber disso.
 */
export function ModeSurface({
  surface,
  children,
}: {
  surface: StageSurface;
  children: ReactNode;
}) {
  if (surface === "glass-dock") {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-4">
        <GlassPanel className="pointer-events-auto w-full max-w-5xl overflow-y-auto rounded-xl max-h-[42vh]">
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

  // transparent — nenhum wrapper, nenhuma tinta: a rota é dona do espaço.
  return <>{children}</>;
}
