"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useCreateSimulation } from "@/hooks/use-simulation";
import { Button } from "@/components/ui/button";
import type { SimulationCreate } from "@/types/simulation";

const GEOMETRY_TYPES = [
  { value: "cube", label: "Cube" },
  { value: "cylinder", label: "Cylinder" },
  { value: "sphere", label: "Sphere" },
  { value: "custom", label: "Custom Mesh" },
] as const;

export default function NewSimulationPage() {
  const router = useRouter();
  const createMutation = useCreateSimulation();

  const [form, setForm] = useState<SimulationCreate>({
    name: "",
    description: "",
    geometry_type: "cube",
    geometry_parameters: {
      length: 1.0,
      width: 1.0,
      height: 1.0,
    },
    material_properties: {
      young_modulus: 1e9,
      poisson_ratio: 0.3,
      permeability: 1e-12,
      biot_coefficient: 1.0,
      porosity: 0.3,
      fluid_viscosity: 1e-3,
    },
    boundary_conditions: {
      displacement: [],
      pressure: [],
    },
    solver_settings: {
      time_steps: 100,
      total_time: 1.0,
      convergence_tolerance: 1e-6,
    },
  });

  const updateField = <K extends keyof SimulationCreate>(
    field: K,
    value: SimulationCreate[K]
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const updateMaterial = (key: string, value: number) => {
    setForm((prev) => ({
      ...prev,
      material_properties: { ...prev.material_properties, [key]: value },
    }));
  };

  const updateGeometry = (key: string, value: number) => {
    setForm((prev) => ({
      ...prev,
      geometry_parameters: { ...prev.geometry_parameters, [key]: value },
    }));
  };

  const updateSolver = (key: string, value: number) => {
    setForm((prev) => ({
      ...prev,
      solver_settings: { ...prev.solver_settings, [key]: value },
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = await createMutation.mutateAsync(form);
    router.push(`/simulations/${result.id}`);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">New Simulation</h1>
        <p className="mt-1 text-sm text-gray-500">
          Configure and create a new poroelastic simulation
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Basic Info */}
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold">Basic Information</h2>
          <div>
            <label className="mb-1 block text-sm font-medium">Name</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => updateField("name", e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              placeholder="My Simulation"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Description</label>
            <textarea
              value={form.description}
              onChange={(e) => updateField("description", e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              rows={3}
              placeholder="Optional description..."
            />
          </div>
        </section>

        {/* Geometry */}
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold">Geometry</h2>
          <div>
            <label className="mb-1 block text-sm font-medium">Geometry Type</label>
            <select
              value={form.geometry_type}
              onChange={(e) => updateField("geometry_type", e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
            >
              {GEOMETRY_TYPES.map((gt) => (
                <option key={gt.value} value={gt.value}>
                  {gt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-4">
            {["length", "width", "height"].map((dim) => (
              <div key={dim}>
                <label className="mb-1 block text-sm font-medium capitalize">
                  {dim} (m)
                </label>
                <input
                  type="number"
                  step="any"
                  value={form.geometry_parameters?.[dim] ?? ""}
                  onChange={(e) => updateGeometry(dim, parseFloat(e.target.value))}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>
            ))}
          </div>
        </section>

        {/* Material Properties */}
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold">Material Properties</h2>
          <div className="grid grid-cols-2 gap-4">
            <NumberInput
              label="Young's Modulus (Pa)"
              value={form.material_properties.young_modulus}
              onChange={(v) => updateMaterial("young_modulus", v)}
            />
            <NumberInput
              label="Poisson's Ratio"
              value={form.material_properties.poisson_ratio}
              onChange={(v) => updateMaterial("poisson_ratio", v)}
            />
            <NumberInput
              label="Permeability (m^2)"
              value={form.material_properties.permeability}
              onChange={(v) => updateMaterial("permeability", v)}
            />
            <NumberInput
              label="Biot Coefficient"
              value={form.material_properties.biot_coefficient}
              onChange={(v) => updateMaterial("biot_coefficient", v)}
            />
            <NumberInput
              label="Porosity"
              value={form.material_properties.porosity}
              onChange={(v) => updateMaterial("porosity", v)}
            />
            <NumberInput
              label="Fluid Viscosity (Pa.s)"
              value={form.material_properties.fluid_viscosity}
              onChange={(v) => updateMaterial("fluid_viscosity", v)}
            />
          </div>
        </section>

        {/* Solver Settings */}
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold">Solver Settings</h2>
          <div className="grid grid-cols-3 gap-4">
            <NumberInput
              label="Time Steps"
              value={form.solver_settings.time_steps}
              onChange={(v) => updateSolver("time_steps", v)}
            />
            <NumberInput
              label="Total Time (s)"
              value={form.solver_settings.total_time}
              onChange={(v) => updateSolver("total_time", v)}
            />
            <NumberInput
              label="Convergence Tol."
              value={form.solver_settings.convergence_tolerance}
              onChange={(v) => updateSolver("convergence_tolerance", v)}
            />
          </div>
        </section>

        {/* Boundary Conditions */}
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold">Boundary Conditions</h2>
          <p className="text-sm text-gray-500">
            Boundary conditions can be configured in detail after creation via the
            simulation detail view.
          </p>
        </section>

        {/* Submit */}
        <div className="flex justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => router.back()}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? "Creating..." : "Create Simulation"}
          </Button>
        </div>

        {createMutation.isError && (
          <p className="text-sm text-red-500">
            Failed to create simulation. Please check the inputs and try again.
          </p>
        )}
      </form>
    </div>
  );
}

function NumberInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <label className="mb-1 block text-sm font-medium">{label}</label>
      <input
        type="number"
        step="any"
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
      />
    </div>
  );
}
