"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useCreateSimulation } from "@/hooks/use-simulation";
import { Check, ChevronLeft, ChevronRight, ArrowLeft } from "lucide-react";
import type { SimulationCreate } from "@/types/simulation";

const STEPS = [
  { id: 1, label: "Basic Info" },
  { id: 2, label: "Geometry" },
  { id: 3, label: "Material" },
  { id: 4, label: "Solver" },
  { id: 5, label: "Review" },
] as const;

const GEOMETRY_TYPES = [
  { value: "cube", label: "Cube" },
  { value: "cylinder", label: "Cylinder" },
  { value: "sphere", label: "Sphere" },
] as const;

export default function NewSimulationPage() {
  const router = useRouter();
  const createMutation = useCreateSimulation();
  const [currentStep, setCurrentStep] = useState(1);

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

  const handleSubmit = async () => {
    try {
      const result = await createMutation.mutateAsync(form);
      router.push(`/simulations/${result.id}`);
    } catch {
      // Error is already captured in createMutation.isError / createMutation.error
      // and displayed in the Review step UI — no further action needed.
    }
  };

  const goNext = () => setCurrentStep((s) => Math.min(s + 1, 5));
  const goBack = () => setCurrentStep((s) => Math.max(s - 1, 1));

  const inputClass =
    "w-full rounded-md border px-3 py-2 text-sm outline-none transition-colors " +
    "bg-[var(--bg-elevated)] border-[var(--border-default)] text-[var(--text-primary)] " +
    "placeholder:text-[var(--text-tertiary)] " +
    "focus:border-[var(--accent-primary)] focus:shadow-[0_0_0_3px_rgba(99,102,241,0.15)]";

  const numberInputClass = inputClass + " font-mono";

  const labelClass = "block text-[13px] text-[var(--text-secondary)] mb-1";

  return (
    <div
      className="min-h-screen px-4 py-8"
      style={{ background: "var(--bg-base)" }}
    >
      <div className="mx-auto max-w-3xl space-y-8">
        {/* Header */}
        <div className="flex items-center gap-4">
          <Link
            href="/simulations"
            className="flex items-center gap-1 text-sm transition-colors hover:opacity-80"
            style={{ color: "var(--text-secondary)" }}
          >
            <ArrowLeft size={16} />
            Back
          </Link>
          <h1
            className="text-[20px] font-semibold"
            style={{ color: "var(--text-primary)" }}
          >
            New Simulation
          </h1>
        </div>

        {/* Stepper */}
        <div className="flex items-start justify-between">
          {STEPS.map((step, i) => {
            const isActive = step.id === currentStep;
            const isCompleted = step.id < currentStep;
            const isFuture = step.id > currentStep;

            return (
              <div key={step.id} className="flex flex-1 items-center">
                <div className="flex flex-col items-center gap-1.5">
                  {/* Circle */}
                  <div
                    className="flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-semibold transition-colors"
                    style={{
                      borderColor: isCompleted
                        ? "var(--status-success)"
                        : isActive
                          ? "var(--accent-primary)"
                          : "var(--border-default)",
                      background: isCompleted
                        ? "var(--status-success)"
                        : isActive
                          ? "var(--accent-primary)"
                          : "transparent",
                      color:
                        isCompleted || isActive
                          ? "#fff"
                          : "var(--text-tertiary)",
                    }}
                  >
                    {isCompleted ? <Check size={14} /> : step.id}
                  </div>
                  {/* Label */}
                  <span
                    className="text-xs whitespace-nowrap"
                    style={{
                      color: isActive
                        ? "var(--text-primary)"
                        : isCompleted
                          ? "var(--text-secondary)"
                          : "var(--text-tertiary)",
                    }}
                  >
                    {step.label}
                  </span>
                </div>
                {/* Connecting line */}
                {i < STEPS.length - 1 && (
                  <div
                    className="mt-4 h-[2px] flex-1 mx-2"
                    style={{
                      background: isCompleted
                        ? "var(--status-success)"
                        : "var(--border-default)",
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>

        {/* Step Content Card */}
        <div
          className="rounded-lg border p-6"
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {/* Step 1 - Basic Info */}
          {currentStep === 1 && (
            <div className="space-y-5">
              <h2
                className="text-lg font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                Basic Information
              </h2>
              <div>
                <label className={labelClass}>Name</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => updateField("name", e.target.value)}
                  className={inputClass}
                  placeholder="My Simulation"
                />
              </div>
              <div>
                <label className={labelClass}>Description</label>
                <textarea
                  value={form.description}
                  onChange={(e) => updateField("description", e.target.value)}
                  className={inputClass}
                  rows={4}
                  placeholder="Optional description..."
                  style={{ resize: "vertical" }}
                />
              </div>
            </div>
          )}

          {/* Step 2 - Geometry */}
          {currentStep === 2 && (
            <div className="space-y-5">
              <h2
                className="text-lg font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                Geometry
              </h2>
              <div>
                <label className={labelClass}>Type</label>
                <select
                  value={form.geometry_type}
                  onChange={(e) =>
                    updateField("geometry_type", e.target.value)
                  }
                  className={inputClass}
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
                    <label className={labelClass}>
                      {dim.charAt(0).toUpperCase() + dim.slice(1)} (m)
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={form.geometry_parameters?.[dim] ?? ""}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (!Number.isNaN(v)) updateGeometry(dim, v);
                      }}
                      className={numberInputClass}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Step 3 - Material */}
          {currentStep === 3 && (
            <div className="space-y-5">
              <h2
                className="text-lg font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                Material Properties
              </h2>
              <div className="grid grid-cols-2 gap-4">
                <NumberInput
                  label="Young's Modulus (Pa)"
                  value={form.material_properties.young_modulus}
                  onChange={(v) => updateMaterial("young_modulus", v)}
                  inputClass={numberInputClass}
                  labelClass={labelClass}
                />
                <NumberInput
                  label="Poisson's Ratio"
                  value={form.material_properties.poisson_ratio}
                  onChange={(v) => updateMaterial("poisson_ratio", v)}
                  inputClass={numberInputClass}
                  labelClass={labelClass}
                />
                <NumberInput
                  label="Permeability (m²)"
                  value={form.material_properties.permeability}
                  onChange={(v) => updateMaterial("permeability", v)}
                  inputClass={numberInputClass}
                  labelClass={labelClass}
                />
                <NumberInput
                  label="Biot Coefficient"
                  value={form.material_properties.biot_coefficient}
                  onChange={(v) => updateMaterial("biot_coefficient", v)}
                  inputClass={numberInputClass}
                  labelClass={labelClass}
                />
                <NumberInput
                  label="Porosity"
                  value={form.material_properties.porosity}
                  onChange={(v) => updateMaterial("porosity", v)}
                  inputClass={numberInputClass}
                  labelClass={labelClass}
                />
                <NumberInput
                  label="Fluid Viscosity (Pa.s)"
                  value={form.material_properties.fluid_viscosity}
                  onChange={(v) => updateMaterial("fluid_viscosity", v)}
                  inputClass={numberInputClass}
                  labelClass={labelClass}
                />
              </div>
            </div>
          )}

          {/* Step 4 - Solver */}
          {currentStep === 4 && (
            <div className="space-y-5">
              <h2
                className="text-lg font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                Solver Settings
              </h2>
              <div className="grid grid-cols-3 gap-4">
                <NumberInput
                  label="Time Steps"
                  value={form.solver_settings.time_steps}
                  onChange={(v) => updateSolver("time_steps", v)}
                  inputClass={numberInputClass}
                  labelClass={labelClass}
                />
                <NumberInput
                  label="Total Time (s)"
                  value={form.solver_settings.total_time}
                  onChange={(v) => updateSolver("total_time", v)}
                  inputClass={numberInputClass}
                  labelClass={labelClass}
                />
                <NumberInput
                  label="Convergence Tolerance"
                  value={form.solver_settings.convergence_tolerance}
                  onChange={(v) => updateSolver("convergence_tolerance", v)}
                  inputClass={numberInputClass}
                  labelClass={labelClass}
                />
              </div>
            </div>
          )}

          {/* Step 5 - Review */}
          {currentStep === 5 && (
            <div className="space-y-6">
              <h2
                className="text-lg font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                Review
              </h2>

              {createMutation.isError && (
                <p className="text-sm" style={{ color: "var(--status-error)" }}>
                  Failed to create simulation. Please check the inputs and try
                  again.
                </p>
              )}

              <ReviewSection title="Basic Info">
                <ReviewRow label="Name" value={form.name || "--"} />
                <ReviewRow
                  label="Description"
                  value={form.description || "--"}
                />
              </ReviewSection>

              <ReviewSection title="Geometry">
                <ReviewRow
                  label="Type"
                  value={
                    GEOMETRY_TYPES.find((g) => g.value === form.geometry_type)
                      ?.label ?? form.geometry_type
                  }
                />
                <ReviewRow
                  label="Length"
                  value={`${form.geometry_parameters?.length ?? "--"} m`}
                  mono
                />
                <ReviewRow
                  label="Width"
                  value={`${form.geometry_parameters?.width ?? "--"} m`}
                  mono
                />
                <ReviewRow
                  label="Height"
                  value={`${form.geometry_parameters?.height ?? "--"} m`}
                  mono
                />
              </ReviewSection>

              <ReviewSection title="Material Properties">
                <ReviewRow
                  label="Young's Modulus"
                  value={`${form.material_properties.young_modulus} Pa`}
                  mono
                />
                <ReviewRow
                  label="Poisson's Ratio"
                  value={`${form.material_properties.poisson_ratio}`}
                  mono
                />
                <ReviewRow
                  label="Permeability"
                  value={`${form.material_properties.permeability} m²`}
                  mono
                />
                <ReviewRow
                  label="Biot Coefficient"
                  value={`${form.material_properties.biot_coefficient}`}
                  mono
                />
                <ReviewRow
                  label="Porosity"
                  value={`${form.material_properties.porosity}`}
                  mono
                />
                <ReviewRow
                  label="Fluid Viscosity"
                  value={`${form.material_properties.fluid_viscosity} Pa.s`}
                  mono
                />
              </ReviewSection>

              <ReviewSection title="Solver Settings">
                <ReviewRow
                  label="Time Steps"
                  value={`${form.solver_settings.time_steps}`}
                  mono
                />
                <ReviewRow
                  label="Total Time"
                  value={`${form.solver_settings.total_time} s`}
                  mono
                />
                <ReviewRow
                  label="Convergence Tolerance"
                  value={`${form.solver_settings.convergence_tolerance}`}
                  mono
                />
              </ReviewSection>
            </div>
          )}
        </div>

        {/* Navigation Buttons */}
        <div className="flex items-center justify-between">
          <div>
            {currentStep > 1 && (
              <button
                type="button"
                onClick={goBack}
                className="flex items-center gap-1 rounded-md px-4 py-2 text-sm font-medium transition-colors hover:opacity-80"
                style={{
                  color: "var(--text-secondary)",
                  background: "transparent",
                }}
              >
                <ChevronLeft size={16} />
                Back
              </button>
            )}
          </div>
          <div>
            {currentStep < 5 ? (
              <button
                type="button"
                onClick={goNext}
                className="flex items-center gap-1 rounded-md px-5 py-2 text-sm font-medium text-white transition-colors hover:opacity-90"
                style={{ background: "var(--accent-primary)" }}
              >
                Next
                <ChevronRight size={16} />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={createMutation.isPending}
                className="flex items-center gap-1 rounded-md px-5 py-2 text-sm font-medium text-white transition-colors hover:opacity-90 disabled:opacity-50"
                style={{ background: "var(--accent-primary)" }}
              >
                {createMutation.isPending
                  ? "Creating..."
                  : "Create Simulation"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sub-components                                                      */
/* ------------------------------------------------------------------ */

function NumberInput({
  label,
  value,
  onChange,
  inputClass,
  labelClass,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  inputClass: string;
  labelClass: string;
}) {
  return (
    <div>
      <label className={labelClass}>{label}</label>
      <input
        type="number"
        step="any"
        value={value}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (!Number.isNaN(v)) onChange(v);
        }}
        className={inputClass}
      />
    </div>
  );
}

function ReviewSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <h3
        className="text-sm font-medium"
        style={{ color: "var(--text-secondary)" }}
      >
        {title}
      </h3>
      <div
        className="divide-y rounded-md border"
        style={{
          borderColor: "var(--border-subtle)",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function ReviewRow({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div
      className="flex items-center justify-between px-4 py-2.5 border-b last:border-b-0"
      style={{ borderColor: "var(--border-subtle)" }}
    >
      <span className="text-sm" style={{ color: "var(--text-tertiary)" }}>
        {label}
      </span>
      <span
        className={`text-sm ${mono ? "font-mono" : ""}`}
        style={{ color: "var(--text-primary)" }}
      >
        {value}
      </span>
    </div>
  );
}
