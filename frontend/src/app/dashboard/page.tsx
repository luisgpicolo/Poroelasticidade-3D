"use client";

import Link from "next/link";
import { Plus, Info, ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import { MicroLabel } from "@/components/ui/hud";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { DashboardCards } from "./dashboard-cards";
import { RecentSimulations } from "./recent-simulations";
import { SystemStatus } from "./system-status";

function formatDate(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const weekday = date.toLocaleDateString("en-US", { weekday: "long" });
  return `${yyyy}-${mm}-${dd} · ${weekday}`;
}

/**
 * Data de hoje, resolvida só no cliente.
 *
 * `formatDate(new Date())` direto no corpo do componente era avaliado no
 * momento do build (esta rota é pré-renderizada) e de novo no navegador: o
 * HTML servido trazia a data do build e o cliente desenhava a data de hoje —
 * hidratação divergente (React #418) em toda carga de /dashboard. Enquanto o
 * efeito não roda, a ausência é travessão, nunca uma data inventada.
 */
function useTodayLabel(): string | null {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(formatDate(new Date())), []);
  return today;
}

export default function DashboardPage() {
  // Dashboard is an operational summary, not a 3D result view. Clearing the
  // specimen prevents the last simulation mesh from remaining behind the dock
  // until a second navigation happens.
  useStageIntent({ specimen: "none", hud: "minimal", surface: "glass-dock" });

  const router = useRouter();
  const [expandedInfo, setExpandedInfo] = useState<string | null>(null);
  const today = useTodayLabel();

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (
        e.key === "n" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        router.push("/solver");
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [router]);

  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5">
      {/* Cabeçalho de conteúdo — sem título grande nem fundo de página; o
          rótulo "Dashboard" já vem da espinha/barra de telemetria. */}
      <div className="flex items-center justify-between gap-4">
        <MicroLabel>{today ?? "—"}</MicroLabel>

        <Link
          href="/solver"
          data-liquid=""
          className="focus-ring inline-flex h-11 items-center gap-2 rounded-md bg-accent px-4 text-[length:var(--text-base)] font-medium text-base hover:bg-accent-hover"
        >
          <Plus size={15} strokeWidth={2} />
          New Simulation
          <kbd className="ml-1 rounded-sm bg-black/20 px-1.5 py-px font-mono text-[length:var(--text-xs)] text-base opacity-70">
            N
          </kbd>
        </Link>
      </div>

      {/* Boas-vindas / drilldown informativo */}
      <div
        className="animate-[slide-up_400ms_ease_both] [animation-delay:50ms] rounded-lg border border-subtle bg-surface px-5 py-4"
      >
        <Drilldown
          expanded={expandedInfo === "welcome"}
          onToggle={() =>
            setExpandedInfo(expandedInfo === "welcome" ? null : "welcome")
          }
          accentColor="var(--accent-primary)"
          detail={
            <DrilldownSection>
              <p className="text-[length:var(--text-base)] leading-relaxed text-secondary">
                The dashboard gives an overview of your poroelastic
                simulations. The cards above count the built-in reference
                examples plus the runs saved in this browser: how many exist,
                how many completed successfully, and the average run time.
                Runs are stored in this browser only, so another device or a
                private window starts from the reference examples alone.
                Below, the recent simulations list provides quick access
                to results—select any simulation to view its details. System
                status indicates whether the backend (API + Redis + MinIO) is online.
              </p>
            </DrilldownSection>
          }
        >
          <div className="flex items-center gap-2">
            <Info size={14} className="text-accent" />
            <span className="text-[length:var(--text-base)] text-secondary">
              How to read this dashboard
            </span>
            <ChevronDown size={14} className="text-tertiary" />
          </div>
        </Drilldown>
      </div>

      {/* Cards de métrica */}
      <div data-guide="dashboard-overview" className="animate-[slide-up_400ms_ease_both] [animation-delay:60ms]">
        <DashboardCards />
        {/* O escopo da contagem dito onde ela aparece: sem isto, "Total
            Simulations" parecia um número global do serviço. */}
        <p className="mt-2 text-[length:var(--text-xs)] text-tertiary">
          Counts the built-in reference examples and the runs saved in this browser.
        </p>
      </div>

      {/* Grade de conteúdo — responsiva, sem coluna fixa */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div data-guide="dashboard-recent" className="animate-[slide-up_400ms_ease_both] [animation-delay:120ms] xl:col-span-2">
          <RecentSimulations />
        </div>
        <div data-guide="dashboard-system" className="animate-[slide-up_400ms_ease_both] [animation-delay:180ms]">
          <SystemStatus />
        </div>
      </div>
    </div>
  );
}
