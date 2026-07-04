"use client";

import Link from "next/link";
import { Plus, Info, ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import { DashboardCards } from "./dashboard-cards";
import { RecentSimulations } from "./recent-simulations";
import { SystemStatus } from "./system-status";

function formatDate(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const weekday = date.toLocaleDateString("pt-BR", { weekday: "long" });
  return `${yyyy}-${mm}-${dd} · ${weekday}`;
}

export default function DashboardPage() {
  const router = useRouter();
  const [expandedInfo, setExpandedInfo] = useState<string | null>(null);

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
    <div
      className="h-full overflow-y-auto"
      style={{ backgroundColor: "var(--bg-base)" }}
    >
      <div
        className="w-full px-10 py-8"
        style={{ maxWidth: "1400px" }}
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1
              className="font-semibold tracking-tight"
              style={{
                fontSize: "20px",
                color: "var(--text-primary)",
              }}
            >
              Dashboard
            </h1>
            <p
              style={{
                fontSize: "13px",
                color: "var(--text-tertiary)",
                fontFamily: "var(--font-mono)",
                marginTop: "2px",
              }}
            >
              {formatDate(new Date())}
            </p>
          </div>

          <Link
            href="/solver"
            className="inline-flex items-center gap-2 font-medium"
            style={{
              backgroundColor: "var(--accent-primary)",
              color: "var(--bg-base)",
              borderRadius: "var(--radius-md)",
              padding: "8px 16px",
              fontSize: "13px",
              transition: "background-color var(--transition-base)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = "var(--accent-hover)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = "var(--accent-primary)";
            }}
          >
            <Plus size={15} strokeWidth={2} />
            Nova Simulação
            <kbd
              style={{
                fontSize: "11px",
                fontFamily: "var(--font-mono)",
                backgroundColor: "rgba(0, 0, 0, 0.2)",
                borderRadius: "var(--radius-sm)",
                padding: "1px 6px",
                marginLeft: "4px",
                opacity: 0.7,
              }}
            >
              N
            </kbd>
          </Link>
        </div>

        {/* Welcome / Info Drilldown */}
        <div style={{
          backgroundColor: "var(--bg-surface)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "var(--radius-lg)",
          padding: "16px 20px",
          marginBottom: 20,
          animation: "slide-up 400ms ease 50ms both",
        }}>
          <Drilldown
            expanded={expandedInfo === "welcome"}
            onToggle={() => setExpandedInfo(expandedInfo === "welcome" ? null : "welcome")}
            accentColor="var(--accent-primary)"
            detail={
              <DrilldownSection>
                <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.6, margin: 0 }}>
                  O Dashboard mostra o panorama das suas simulações poroelásticas. Os cards acima contam quantas simulações você rodou, quantas completaram com sucesso, e o tempo médio de execução. Abaixo, a lista de simulações recentes permite acesso rápido aos resultados — clique em qualquer uma para ver detalhes. O status do sistema mostra se o backend (API + Redis + MinIO) está online.
                </p>
              </DrilldownSection>
            }
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Info size={14} style={{ color: "var(--accent-primary)" }} />
              <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>Como interpretar este painel</span>
              <ChevronDown size={14} style={{ color: "var(--text-tertiary)" }} />
            </div>
          </Drilldown>
        </div>

        {/* Metric Cards */}
        <div
          style={{
            animation: "slide-up 400ms ease 60ms both",
          }}
        >
          <DashboardCards />
        </div>

        {/* Content Grid */}
        <div
          className="grid gap-6"
          style={{
            marginTop: "24px",
            gridTemplateColumns: "2fr 1fr",
          }}
        >
          <div
            style={{
              animation: "slide-up 400ms ease 120ms both",
            }}
          >
            <RecentSimulations />
          </div>
          <div
            style={{
              animation: "slide-up 400ms ease 180ms both",
            }}
          >
            <SystemStatus />
          </div>
        </div>
      </div>
    </div>
  );
}
