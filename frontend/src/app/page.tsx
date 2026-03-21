import Link from "next/link";
import { Plus } from "lucide-react";
import { DashboardCards } from "./dashboard-cards";
import { RecentSimulations } from "./recent-simulations";
import { SystemStatus } from "./system-status";

function LogoIcon() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--accent-primary)"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" />
      <line x1="12" y1="2" x2="12" y2="22" />
      <line x1="3" y1="7" x2="21" y2="17" />
      <line x1="21" y1="7" x2="3" y2="17" />
    </svg>
  );
}

export default function DashboardPage() {
  return (
    <div
      className="h-screen overflow-y-auto"
      style={{ backgroundColor: "var(--bg-base)" }}
    >
      <div className="mx-auto max-w-5xl px-6 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <LogoIcon />
            <div>
              <h1
                className="text-xl font-semibold tracking-tight"
                style={{ color: "var(--text-primary)" }}
              >
                Poroelasticidade 3D
              </h1>
              <p
                className="text-xs"
                style={{ color: "var(--text-tertiary)" }}
              >
                Dashboard
              </p>
            </div>
          </div>

          <Link
            href="/simulations/new"
            className="inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors"
            style={{
              backgroundColor: "var(--accent-primary)",
              color: "var(--bg-base)",
            }}
          >
            <Plus size={16} />
            New Simulation
          </Link>
        </div>

        {/* Metric Cards */}
        <DashboardCards />

        {/* Content Grid */}
        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <RecentSimulations />
          </div>
          <div>
            <SystemStatus />
          </div>
        </div>
      </div>
    </div>
  );
}
