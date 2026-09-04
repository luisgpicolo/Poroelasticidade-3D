"use client";

import { useCallback, useRef } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { useStageStore } from "@/lib/stores/stage";

/**
 * Trilho de tempo (spec §4.4): rodapé de `var(--timerail-height)`, trilha de
 * 2 px com preenchimento teal, polegar com alvo de toque ≥ 20×20 e semântica
 * `role="slider"` completa. Nenhum dado de tempo físico (`Δt`) existe ainda
 * na store — dado honesto: travessão, nunca zero inventado.
 */
export function TimeRail() {
  const timestep = useStageStore((s) => s.timestep);
  const totalSteps = useStageStore((s) => s.totalSteps);
  const setTimestep = useStageStore((s) => s.setTimestep);
  const trackRef = useRef<HTMLDivElement>(null);

  const hasSteps = totalSteps > 0;
  const pct = hasSteps ? (timestep / totalSteps) * 100 : 0;
  // QUADRO, não passo. `totalSteps` na store é o último índice de quadro da
  // malha, que numa execução densa é muito menor que o número de passos pedido
  // (Volve com 50 passos entrega 7 quadros). Chamar isso de "passo" é a mesma
  // afirmação falsa que o trilho de tempo da rota já corrigiu; a contagem de
  // passos e a lacuna moram lá, com espaço para explicá-la.
  const valueText = hasSteps ? `quadro ${timestep} de ${totalSteps}` : "sem simulação carregada";

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (!hasSteps) return;
      switch (e.key) {
        case "ArrowLeft":
        case "ArrowDown":
          e.preventDefault();
          setTimestep(timestep - 1);
          break;
        case "ArrowRight":
        case "ArrowUp":
          e.preventDefault();
          setTimestep(timestep + 1);
          break;
        case "Home":
          e.preventDefault();
          setTimestep(0);
          break;
        case "End":
          e.preventDefault();
          setTimestep(totalSteps);
          break;
        default:
          break;
      }
    },
    [hasSteps, timestep, totalSteps, setTimestep],
  );

  const handleTrackClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (!hasSteps || !trackRef.current) return;
      const rect = trackRef.current.getBoundingClientRect();
      const ratio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0;
      setTimestep(Math.round(Math.min(1, Math.max(0, ratio)) * totalSteps));
    },
    [hasSteps, totalSteps, setTimestep],
  );

  return (
    <footer
      className="flex shrink-0 items-center gap-3 border-t border-subtle bg-transparent px-4"
      style={{ height: "var(--timerail-height)" }}
    >
      <span className="hud shrink-0 font-mono text-[11px] text-secondary tabular-nums">
        {hasSteps ? `${timestep} / ${totalSteps}` : "— / —"}
      </span>

      <div ref={trackRef} onClick={handleTrackClick} className="relative h-5 min-w-0 flex-1 cursor-pointer">
        <div
          aria-hidden="true"
          className="absolute top-1/2 h-0.5 w-full -translate-y-1/2 rounded-full bg-subtle"
        />
        <div
          aria-hidden="true"
          className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-accent"
          style={{ width: `${pct}%` }}
        />
        <div
          role="slider"
          tabIndex={0}
          aria-label="Quadro da simulação"
          aria-valuemin={0}
          aria-valuemax={totalSteps}
          aria-valuenow={timestep}
          aria-valuetext={valueText}
          onKeyDown={handleKeyDown}
          className="absolute top-1/2 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent"
          style={{ left: `${pct}%` }}
        >
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full bg-accent shadow-[0_0_6px_0_var(--accent-glow)]"
          />
        </div>
      </div>

      <span className="hud shrink-0 font-mono text-[10px] text-tertiary tabular-nums">Δt —</span>
    </footer>
  );
}
