"use client";

import Link from "next/link";
import { useSimulations } from "@/hooks/use-simulation";
import { OfflineInstrument } from "@/components/ui/offline-instrument";
import { cn } from "@/lib/utils";

/** Cor do ponto de status — sempre por token, nunca hex cru. Lookup estático
 *  porque o status vem do dado; Tailwind não resolve chave de objeto em
 *  runtime, só classes literais. */
const STATUS_DOT_CLASS: Record<string, string> = {
  completed: "bg-success",
  running: "bg-running",
  failed: "bg-error",
  queued: "bg-queued",
  pending: "bg-queued",
  created: "bg-tertiary",
};

const ROW_DELAY = [
  "[animation-delay:0ms]",
  "[animation-delay:40ms]",
  "[animation-delay:80ms]",
  "[animation-delay:120ms]",
  "[animation-delay:160ms]",
  "[animation-delay:200ms]",
] as const;

function relativeTime(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffSec < 60) return "agora mesmo";
  if (diffMin < 60) return `há ${diffMin}min`;
  if (diffHr < 24) return `há ${diffHr}h`;
  if (diffDay < 30) return `há ${diffDay}d`;
  const then2 = new Date(dateStr);
  const yyyy = then2.getFullYear();
  const mm = String(then2.getMonth() + 1).padStart(2, "0");
  const dd = String(then2.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function RecentSimulations() {
  const { data: simulations, isLoading, error } = useSimulations();

  const recent = simulations
    ?.slice()
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )
    .slice(0, 6);

  return (
    <div className="overflow-hidden rounded-lg border border-subtle bg-surface">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-5 pb-3 pt-4">
        <h2 className="text-[length:var(--text-base)] font-semibold text-primary">
          Simulações Recentes
        </h2>
        <Link
          href="/simulations"
          className="focus-ring rounded-sm text-[length:var(--text-sm)] text-link no-underline hover:underline"
        >
          Ver todas &rarr;
        </Link>
      </div>

      {/* Carregando */}
      {isLoading && (
        <div
          className="px-5 pb-4"
          role="status"
          aria-label="Carregando simulações recentes"
        >
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="mb-0.5 h-10 animate-pulse rounded-sm bg-hover"
            />
          ))}
        </div>
      )}

      {/* Erro / canal indisponível */}
      {error && (
        <div className="px-5 pb-4">
          <OfflineInstrument
            resource="Simulações Recentes"
            message={
              error instanceof Error
                ? error.message
                : "Falha ao carregar as simulações. O backend está em execução?"
            }
            alternative="dados salvos localmente, quando houver"
          />
        </div>
      )}

      {/* Vazio */}
      {recent && recent.length === 0 && (
        <div className="px-5 py-10 text-center">
          <p className="text-[length:var(--text-base)] text-tertiary">
            Nenhuma simulação ainda.{" "}
            <Link
              href="/simulations/new"
              className="focus-ring rounded-sm text-link no-underline hover:underline"
            >
              Crie a primeira
            </Link>
          </p>
        </div>
      )}

      {/* Linhas densas */}
      {recent && recent.length > 0 && (
        <div role="list">
          {recent.map((sim, i) => (
            <Link
              key={sim.id}
              href={`/simulations/${sim.id}`}
              role="listitem"
              data-liquid=""
              aria-label={`${sim.name}, ${capitalize(sim.geometry_type)}, status ${sim.status}, ${relativeTime(sim.created_at)}`}
              className={cn(
                "focus-ring flex items-center border-t border-subtle px-5 py-2.5 no-underline",
                "hover:bg-hover",
                "animate-[slide-up_350ms_ease_both]",
                ROW_DELAY[i] ?? ""
              )}
            >
              {/* Ponto de status */}
              <span
                aria-hidden="true"
                className={cn(
                  "h-2 w-2 shrink-0 rounded-full",
                  STATUS_DOT_CLASS[sim.status] ?? "bg-tertiary"
                )}
              />

              {/* Nome */}
              <span className="ml-3 min-w-0 flex-1 truncate text-[length:var(--text-md)] text-primary">
                {sim.name}
              </span>

              {/* Tipo de geometria */}
              <span className="ml-4 shrink-0 text-[length:var(--text-base)] text-tertiary">
                {capitalize(sim.geometry_type)}
              </span>

              {/* Tempo relativo */}
              <span className="ml-5 min-w-[56px] shrink-0 text-right font-mono text-[length:var(--text-xs)] tabular-nums text-tertiary">
                {relativeTime(sim.created_at)}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
