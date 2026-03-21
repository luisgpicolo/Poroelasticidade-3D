import Link from "next/link";
import { DashboardCards } from "./dashboard-cards";
import { RecentSimulations } from "./recent-simulations";
import { SystemStatus } from "./system-status";

export default function DashboardPage() {
  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-gray-500">
            Overview of your poroelastic simulations
          </p>
        </div>
        <Link
          href="/simulations/new"
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors"
        >
          New Simulation
        </Link>
      </div>

      <DashboardCards />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <RecentSimulations />
        </div>
        <div>
          <SystemStatus />
        </div>
      </div>
    </div>
  );
}
