"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useSimulation, useRunSimulation } from "@/hooks/use-simulation";
import { Button } from "@/components/ui/button";
import { Component, type ReactNode } from "react";

const VtkViewer = dynamic(
  () => import("@/components/viewer/vtk-viewer").then((m) => m.VtkViewer),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
      </div>
    ),
  },
);

/** Error boundary to catch Three.js / WebGL crashes gracefully */
class ViewerErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full items-center justify-center text-center">
          <div>
            <p className="text-sm font-medium text-amber-600">
              3D viewer unavailable
            </p>
            <p className="mt-1 text-xs text-gray-500">{this.state.message}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function SimulationDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { data: simulation, isLoading, error } = useSimulation(id);
  const runMutation = useRunSimulation();

  if (isLoading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
      </div>
    );
  }

  if (error || !simulation) {
    return (
      <div className="card border-red-200 bg-red-50 text-red-700">
        Simulation not found or failed to load.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Link href="/simulations" className="hover:underline">
              Simulations
            </Link>
            <span>/</span>
            <span>{simulation.name}</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">
            {simulation.name}
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <span className={`badge-${simulation.status}`}>
            {simulation.status}
          </span>
          {simulation.status === "pending" && (
            <Button
              onClick={() => runMutation.mutate(simulation.id)}
              disabled={runMutation.isPending}
            >
              {runMutation.isPending ? "Starting..." : "Run Simulation"}
            </Button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      {(simulation.status === "running" || simulation.status === "completed") && (
        <div className="card">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-medium">Progress</span>
            <span className="text-gray-500">{simulation.progress ?? 0}%</span>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-gray-200">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                simulation.status === "completed" ? "bg-green-500" : "bg-blue-500"
              }`}
              style={{ width: `${simulation.progress ?? 0}%` }}
            />
          </div>
          {simulation.current_step !== undefined && simulation.total_steps !== undefined && (
            <p className="mt-2 text-xs text-gray-500">
              Step {simulation.current_step} of {simulation.total_steps}
            </p>
          )}
        </div>
      )}

      {/* Main Content: 3D Viewer + Properties */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* 3D Viewer */}
        <div className="lg:col-span-2">
          <div className="card overflow-hidden p-0">
            <div className="border-b px-4 py-3">
              <h2 className="font-semibold">3D Visualization</h2>
            </div>
            <div className="h-[500px]">
              <ViewerErrorBoundary>
                <VtkViewer simulationId={simulation.id} />
              </ViewerErrorBoundary>
            </div>
          </div>
        </div>

        {/* Properties Panel */}
        <div className="space-y-6">
          <div className="card">
            <h3 className="mb-4 font-semibold">Parameters</h3>
            <dl className="space-y-3 text-sm">
              <PropertyRow label="Geometry Type" value={simulation.geometry_type} />
              <PropertyRow
                label="Young&#39;s Modulus"
                value={
                  simulation.material_properties?.young_modulus
                    ? `${simulation.material_properties.young_modulus.toExponential(2)} Pa`
                    : "--"
                }
              />
              <PropertyRow
                label="Poisson&#39;s Ratio"
                value={simulation.material_properties?.poisson_ratio?.toString() ?? "--"}
              />
              <PropertyRow
                label="Permeability"
                value={
                  simulation.material_properties?.permeability
                    ? `${simulation.material_properties.permeability.toExponential(2)} m²`
                    : "--"
                }
              />
              <PropertyRow
                label="Biot Coefficient"
                value={simulation.material_properties?.biot_coefficient?.toString() ?? "--"}
              />
              <PropertyRow
                label="Porosity"
                value={simulation.material_properties?.porosity?.toString() ?? "--"}
              />
            </dl>
          </div>

          <div className="card">
            <h3 className="mb-4 font-semibold">Solver</h3>
            <dl className="space-y-3 text-sm">
              <PropertyRow
                label="Time Steps"
                value={simulation.solver_settings?.time_steps?.toString() ?? "--"}
              />
              <PropertyRow
                label="Total Time"
                value={
                  simulation.solver_settings?.total_time
                    ? `${simulation.solver_settings.total_time} s`
                    : "--"
                }
              />
              <PropertyRow
                label="Tolerance"
                value={
                  simulation.solver_settings?.convergence_tolerance?.toExponential(1) ?? "--"
                }
              />
            </dl>
          </div>

          <div className="card">
            <h3 className="mb-4 font-semibold">Timeline</h3>
            <dl className="space-y-3 text-sm">
              <PropertyRow
                label="Created"
                value={new Date(simulation.created_at).toLocaleString()}
              />
              {simulation.started_at && (
                <PropertyRow
                  label="Started"
                  value={new Date(simulation.started_at).toLocaleString()}
                />
              )}
              {simulation.completed_at && (
                <PropertyRow
                  label="Completed"
                  value={new Date(simulation.completed_at).toLocaleString()}
                />
              )}
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}

function PropertyRow({ label, value }: { label: string; value?: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-gray-500">{label}</dt>
      <dd className="font-medium">{value ?? "--"}</dd>
    </div>
  );
}
