"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useStageIntent } from "@/hooks/use-stage-intent";

/**
 * Redirects to the unified Solver page.
 * The FEniCSx Solver page (/solver) is the single entry point for creating
 * and running new simulations with full 3D visualization.
 */
export default function NewSimulationRedirect() {
  // Declara a própria intenção mesmo sendo um trampolim: sem esta chamada a
  // tela herda a intenção da rota anterior. Chegando de `/simulations/[id]`
  // herdaria `transparent` + `current` e nasceria sem ponteiro — inofensivo
  // hoje, porque aqui não há nada clicável, e uma armadilha no dia em que
  // houver. Ver o contrato do ponteiro em `mode-surface.tsx`.
  useStageIntent({ specimen: "none", hud: "none", surface: "glass-full" });

  const router = useRouter();

  useEffect(() => {
    router.replace("/solver");
  }, [router]);

  return (
    <div data-guide="new-simulation-redirect" className="flex h-full items-center justify-center text-secondary">
        Redirecting to Solver…
    </div>
  );
}
