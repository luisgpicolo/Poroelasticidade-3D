"use client";

import Link from "next/link";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { MicroLabel } from "@/components/ui/hud";

/**
 * 404. Declara a própria intenção como qualquer outra rota: sem esta chamada
 * a tela herdaria a intenção da rota anterior — chegando de `/simulations/[id]`
 * herdaria `transparent` + `current` e nasceria sem ponteiro, com o link daqui
 * morto. Ver o contrato do ponteiro em `mode-surface.tsx`.
 */
export default function NotFound() {
  useStageIntent({ specimen: "none", hud: "none", surface: "glass-full" });

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <MicroLabel>Error 404</MicroLabel>
      <p className="font-mono text-[length:var(--text-3xl)] font-semibold tabular-nums text-primary">
        404
      </p>
      <p className="max-w-[42ch] text-[length:var(--text-base)] text-secondary">
        This route does not exist. The address may have changed, or the
        simulation you were looking for was removed.
      </p>
      <Link
        href="/dashboard"
        data-liquid=""
        className="mt-2 inline-flex min-h-[44px] items-center rounded-md bg-accent px-4 text-[length:var(--text-base)] font-semibold text-base hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        Back to dashboard
      </Link>
    </div>
  );
}
