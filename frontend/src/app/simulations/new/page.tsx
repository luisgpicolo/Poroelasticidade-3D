"use client";

import React, { useState, useCallback, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useCreateSimulation } from "@/hooks/use-simulation";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Zap,
  Sparkles,
} from "lucide-react";
import type { SimulationCreate } from "@/types/simulation";
import { RockSelector } from "@/components/rock-selector";
import FluidSelector from "@/components/fluid-selector";
import { ROCK_TYPES, getRockById } from "@/lib/rocks-database";
import { FLUID_TYPES, getFluidById } from "@/lib/fluids-database";
import { SCENARIO_PRESETS } from "@/lib/scenario-presets";
import type { ScenarioPreset } from "@/lib/scenario-presets";

const STEPS = [
  { id: 1, label: "Rock Type" },
  { id: 2, label: "Fluid Type" },
  { id: 3, label: "Basic Info" },
  { id: 4, label: "Geometry" },
  { id: 5, label: "Properties" },
  { id: 6, label: "Solver" },
  { id: 7, label: "Review" },
] as const;

const TOTAL_STEPS = STEPS.length;

const GEOMETRY_TYPES = [
  { value: "cube", label: "Cube" },
  { value: "cylinder", label: "Cylinder" },
  { value: "sphere", label: "Sphere" },
] as const;

const DIFFICULTY_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  beginner: { bg: "rgba(48,164,108,0.12)", text: "#30a46c", border: "rgba(48,164,108,0.3)" },
  intermediate: { bg: "rgba(245,166,35,0.12)", text: "#f5a623", border: "rgba(245,166,35,0.3)" },
  advanced: { bg: "rgba(229,72,77,0.12)", text: "#e5484d", border: "rgba(229,72,77,0.3)" },
};

/**
 * Normalize rock/fluid ids: scenario presets use underscores, database uses hyphens.
 */
function normalizeId(id: string): string {
  return id.replace(/_/g, "-");
}

function buildMaterialFromSelections(
  rockId: string | null,
  fluidId: string | null,
  rockOverrides: Record<string, number>,
  fluidOverrides: Record<string, number>
) {
  const rock = rockId ? getRockById(normalizeId(rockId)) : null;
  const fluid = fluidId ? getFluidById(normalizeId(fluidId)) : null;

  return {
    young_modulus: rockOverrides.young_modulus ?? rock?.properties.youngs_modulus.value ?? 1e9,
    poisson_ratio: rockOverrides.poisson_ratio ?? rock?.properties.poissons_ratio.value ?? 0.3,
    permeability: rockOverrides.permeability ?? rock?.properties.permeability.value ?? 1e-12,
    biot_coefficient: rockOverrides.biot_coefficient ?? rock?.properties.biot_coefficient.value ?? 1.0,
    porosity: rockOverrides.porosity ?? rock?.properties.porosity.value ?? 0.3,
    fluid_viscosity: fluidOverrides.fluid_viscosity ?? fluid?.properties.viscosity.value ?? 1e-3,
  };
}

/* ------------------------------------------------------------------ */
/* Slide animation wrapper                                             */
/* ------------------------------------------------------------------ */

function SlideTransition({
  stepKey,
  direction,
  children,
}: {
  stepKey: number;
  direction: "left" | "right";
  children: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const translateFrom = direction === "left" ? "-16px" : "16px";
    el.style.opacity = "0";
    el.style.transform = `translateX(${translateFrom})`;
    requestAnimationFrame(() => {
      el.style.transition = "opacity 200ms ease, transform 200ms ease";
      el.style.opacity = "1";
      el.style.transform = "translateX(0)";
    });
  }, [stepKey, direction]);

  return (
    <div ref={containerRef} key={stepKey}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main page                                                           */
/* ------------------------------------------------------------------ */

export default function NewSimulationPage() {
  const router = useRouter();
  const createMutation = useCreateSimulation();
  const [currentStep, setCurrentStep] = useState(1);
  const [showPresets, setShowPresets] = useState(true);
  const [slideDirection, setSlideDirection] = useState<"left" | "right">("right");

  // Rock / Fluid selection state
  const [selectedRockId, setSelectedRockId] = useState<string | null>(null);
  const [selectedFluidId, setSelectedFluidId] = useState<string | null>(null);
  const [rockOverrides, setRockOverrides] = useState<Record<string, number>>({});
  const [fluidOverrides, setFluidOverrides] = useState<Record<string, number>>({});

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
      mesh_elements: 1000,
    },
  });

  const updateField = <K extends keyof SimulationCreate>(
    field: K,
    value: SimulationCreate[K]
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }));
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

  // Sync material properties whenever rock/fluid/overrides change
  const syncMaterial = useCallback(
    (rId: string | null, fId: string | null, rOver: Record<string, number>, fOver: Record<string, number>) => {
      const mat = buildMaterialFromSelections(rId, fId, rOver, fOver);
      setForm((prev) => ({ ...prev, material_properties: mat }));
    },
    []
  );

  const handleRockSelect = (rockId: string) => {
    setSelectedRockId(rockId);
    setRockOverrides({});
    syncMaterial(rockId, selectedFluidId, {}, fluidOverrides);
  };

  const handleFluidSelect = (fluidId: string) => {
    setSelectedFluidId(fluidId);
    setFluidOverrides({});
    syncMaterial(selectedRockId, fluidId, rockOverrides, {});
  };

  const handlePropertyOverride = (key: string, value: number) => {
    const rockKeys = ["young_modulus", "poisson_ratio", "permeability", "biot_coefficient", "porosity"];
    if (rockKeys.includes(key)) {
      const newOverrides = { ...rockOverrides, [key]: value };
      setRockOverrides(newOverrides);
      syncMaterial(selectedRockId, selectedFluidId, newOverrides, fluidOverrides);
    } else {
      const newOverrides = { ...fluidOverrides, [key]: value };
      setFluidOverrides(newOverrides);
      syncMaterial(selectedRockId, selectedFluidId, rockOverrides, newOverrides);
    }
  };

  const applyPreset = (preset: ScenarioPreset) => {
    const rockId = normalizeId(preset.rock_id);
    const fluidId = normalizeId(preset.fluid_id);
    setSelectedRockId(rockId);
    setSelectedFluidId(fluidId);
    setRockOverrides({});
    setFluidOverrides({});

    const mat = buildMaterialFromSelections(rockId, fluidId, {}, {});
    setForm({
      name: preset.name,
      description: preset.description,
      geometry_type: preset.geometry.type,
      geometry_parameters: {
        length: preset.geometry.dims[0],
        width: preset.geometry.dims[1],
        height: preset.geometry.dims[2],
      },
      material_properties: mat,
      boundary_conditions: { displacement: [], pressure: [] },
      solver_settings: {
        time_steps: preset.solver.time_steps,
        total_time: preset.solver.total_time,
        convergence_tolerance: preset.solver.tolerance,
        mesh_elements: 1000,
      },
    });
    setShowPresets(false);
    setSlideDirection("right");
    setCurrentStep(TOTAL_STEPS); // Jump to Review
  };

  const handleSubmit = async () => {
    try {
      const payload = {
        ...form,
        ...(selectedRockId ? { rock_id: normalizeId(selectedRockId) } : {}),
        ...(selectedFluidId ? { fluid_id: normalizeId(selectedFluidId) } : {}),
        ...(Object.keys(rockOverrides).length > 0 || Object.keys(fluidOverrides).length > 0
          ? { property_overrides: { ...rockOverrides, ...fluidOverrides } }
          : {}),
      };
      const result = await createMutation.mutateAsync(payload as SimulationCreate);
      router.push(`/simulations/${result.id}`);
    } catch {
      // Error is already captured in createMutation.isError / createMutation.error
      // and displayed in the Review step UI -- no further action needed.
    }
  };

  const goNext = () => {
    setSlideDirection("right");
    setCurrentStep((s) => Math.min(s + 1, TOTAL_STEPS));
  };
  const goBack = () => {
    setSlideDirection("left");
    setCurrentStep((s) => Math.max(s - 1, 1));
  };

  const selectedRock = selectedRockId ? getRockById(normalizeId(selectedRockId)) : null;
  const selectedFluid = selectedFluidId ? getFluidById(normalizeId(selectedFluidId)) : null;

  const inputClass =
    "w-full rounded-md border px-3 py-2 text-sm outline-none " +
    "bg-[var(--bg-elevated)] border-[var(--border-default)] text-[var(--text-primary)] " +
    "placeholder:text-[var(--text-tertiary)] " +
    "focus:border-[var(--border-focus)] focus:shadow-[var(--shadow-glow)] " +
    "transition-all duration-200";

  const numberInputClass = inputClass + " font-mono";

  const labelClass = "block text-xs text-[var(--text-primary)] mb-1 font-medium";

  return (
    <div
      className="min-h-screen w-full px-6 py-8"
      style={{ background: "var(--bg-base)" }}
    >
      <div className="w-full space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Link
            href="/simulations"
            className="flex items-center justify-center rounded-md p-1.5 transition-colors duration-200"
            style={{ color: "var(--text-secondary)" }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.color = "var(--text-primary)";
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.color = "var(--text-secondary)";
            }}
          >
            <ArrowLeft size={18} />
          </Link>
          <h1
            className="text-[20px] font-semibold"
            style={{ color: "var(--text-primary)" }}
          >
            New Simulation
          </h1>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => setShowPresets((p) => !p)}
            className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-200"
            style={{
              background: "var(--accent-subtle, rgba(99,102,241,0.1))",
              color: "var(--accent-primary)",
              border: "1px solid var(--accent-primary)",
            }}
          >
            <Zap size={13} />
            Quick Start
          </button>
        </div>

        {/* Scenario Presets */}
        {showPresets && (
          <div
            className="rounded-lg border p-4"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex items-center gap-2 mb-3">
              <Sparkles size={16} style={{ color: "var(--accent-primary)" }} />
              <h2
                className="text-sm font-semibold"
                style={{ color: "var(--text-primary)" }}
              >
                Scenario Presets
              </h2>
              <span
                className="text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                Click a preset to auto-fill everything
              </span>
            </div>
            <div
              className="flex gap-3 overflow-x-auto pb-2"
              style={{ scrollbarWidth: "thin" }}
            >
              {SCENARIO_PRESETS.map((preset) => {
                const diff = DIFFICULTY_COLORS[preset.difficulty];
                const rock = getRockById(normalizeId(preset.rock_id));
                const fluid = getFluidById(normalizeId(preset.fluid_id));
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="flex-shrink-0 text-left rounded-lg border p-3 transition-all duration-200"
                    style={{
                      width: 220,
                      background: "var(--bg-elevated)",
                      borderColor: "var(--border-subtle)",
                      cursor: "pointer",
                    }}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLElement).style.borderColor = "var(--border-default)";
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLElement).style.borderColor = "var(--border-subtle)";
                    }}
                  >
                    <div className="flex items-start justify-between gap-1 mb-1.5">
                      <span
                        className="text-[13px] font-medium leading-tight"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {preset.name}
                      </span>
                    </div>
                    <span
                      className="inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase mb-1.5"
                      style={{
                        background: diff.bg,
                        color: diff.text,
                        border: `1px solid ${diff.border}`,
                      }}
                    >
                      {preset.difficulty}
                    </span>
                    <p
                      className="text-[11px] leading-snug mb-1.5"
                      style={{
                        color: "var(--text-secondary)",
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {preset.description}
                    </p>
                    <div
                      className="text-[10px] space-y-0.5"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {rock && <div>Rock: {rock.name}</div>}
                      {fluid && <div>Fluid: {fluid.name}</div>}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Horizontal Stepper */}
        <div className="flex items-start justify-between px-2">
          {STEPS.map((step, i) => {
            const isActive = step.id === currentStep;
            const isCompleted = step.id < currentStep;

            return (
              <div key={step.id} className="flex flex-1 items-center">
                <div className="flex flex-col items-center gap-1.5">
                  {/* Circle */}
                  <div
                    className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold transition-all duration-200 cursor-pointer"
                    style={{
                      border: isCompleted
                        ? "none"
                        : isActive
                          ? "2px solid var(--accent-primary)"
                          : "2px solid var(--border-default)",
                      background: isCompleted
                        ? "var(--accent-primary)"
                        : "transparent",
                      color: isCompleted
                        ? "#fff"
                        : isActive
                          ? "var(--accent-primary)"
                          : "var(--text-secondary)",
                      boxShadow: isActive
                        ? "0 0 0 4px var(--accent-subtle, rgba(99,102,241,0.15))"
                        : "none",
                    }}
                    onClick={() => {
                      if (isCompleted) {
                        setSlideDirection("left");
                        setCurrentStep(step.id);
                      }
                    }}
                  >
                    {isCompleted ? <Check size={14} strokeWidth={3} /> : step.id}
                  </div>
                  {/* Label */}
                  <span
                    className="text-[10px] whitespace-nowrap font-medium"
                    style={{
                      color: isActive || isCompleted
                        ? "var(--text-primary)"
                        : "var(--text-secondary)",
                    }}
                  >
                    {step.label}
                  </span>
                </div>
                {/* Connecting line */}
                {i < STEPS.length - 1 && (
                  <div
                    className="mt-4 h-[2px] flex-1 mx-2 rounded-full transition-colors duration-200"
                    style={{
                      background: isCompleted
                        ? "var(--accent-primary)"
                        : "var(--border-subtle)",
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>

        {/* Step Content Card */}
        <div
          className="rounded-lg border"
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
            padding: 24,
          }}
        >
          <SlideTransition stepKey={currentStep} direction={slideDirection}>
            {/* Step 1 - Rock Type */}
            {currentStep === 1 && (
              <div className="space-y-5">
                <h2
                  className="text-lg font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  Select Rock Type
                </h2>
                <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
                  Choose a rock type to pre-fill material properties. You can customize values later.
                </p>
                <RockSelector
                  selectedRockId={selectedRockId ? normalizeId(selectedRockId) : null}
                  onSelect={handleRockSelect}
                />
              </div>
            )}

            {/* Step 2 - Fluid Type */}
            {currentStep === 2 && (
              <div className="space-y-5">
                <h2
                  className="text-lg font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  Select Fluid Type
                </h2>
                <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
                  Choose a pore fluid to set viscosity and other fluid properties.
                </p>
                <FluidSelector
                  selectedFluidId={selectedFluidId ? normalizeId(selectedFluidId) : null}
                  onSelect={handleFluidSelect}
                />
              </div>
            )}

            {/* Step 3 - Basic Info */}
            {currentStep === 3 && (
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

            {/* Step 4 - Geometry */}
            {currentStep === 4 && (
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

            {/* Step 5 - Property Editor (Material) */}
            {currentStep === 5 && (
              <div className="space-y-5">
                <h2
                  className="text-lg font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  Material Properties
                </h2>
                {(selectedRock || selectedFluid) && (
                  <div
                    className="flex items-center gap-3 rounded-md p-3 text-sm"
                    style={{
                      background: "var(--accent-subtle, rgba(99,102,241,0.06))",
                      border: "1px solid var(--accent-primary)",
                    }}
                  >
                    <span style={{ color: "var(--text-secondary)" }}>
                      Pre-filled from:
                    </span>
                    {selectedRock && (
                      <span
                        className="rounded-full px-2 py-0.5 text-xs font-medium"
                        style={{
                          background: selectedRock.color_hex + "22",
                          color: "var(--text-primary)",
                          border: `1px solid ${selectedRock.color_hex}66`,
                        }}
                      >
                        {selectedRock.name}
                      </span>
                    )}
                    {selectedFluid && (
                      <span
                        className="rounded-full px-2 py-0.5 text-xs font-medium"
                        style={{
                          background: selectedFluid.color_hex + "22",
                          color: "var(--text-primary)",
                          border: `1px solid ${selectedFluid.color_hex}66`,
                        }}
                      >
                        {selectedFluid.name}
                      </span>
                    )}
                  </div>
                )}
                <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                  Adjust any value below. Edited fields override the rock/fluid defaults.
                </p>

                {/* Rock properties */}
                <div>
                  <h3
                    className="text-sm font-medium mb-3"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    Rock Properties
                  </h3>
                  <div className="grid grid-cols-2 gap-4">
                    <PropertyInput
                      label="Young's Modulus (Pa)"
                      value={form.material_properties.young_modulus}
                      defaultValue={selectedRock?.properties.youngs_modulus.value}
                      range={selectedRock ? { min: selectedRock.properties.youngs_modulus.min, max: selectedRock.properties.youngs_modulus.max } : undefined}
                      onChange={(v) => handlePropertyOverride("young_modulus", v)}
                      inputClass={numberInputClass}
                      labelClass={labelClass}
                    />
                    <PropertyInput
                      label="Poisson's Ratio"
                      value={form.material_properties.poisson_ratio}
                      defaultValue={selectedRock?.properties.poissons_ratio.value}
                      range={selectedRock ? { min: selectedRock.properties.poissons_ratio.min, max: selectedRock.properties.poissons_ratio.max } : undefined}
                      onChange={(v) => handlePropertyOverride("poisson_ratio", v)}
                      inputClass={numberInputClass}
                      labelClass={labelClass}
                    />
                    <PropertyInput
                      label="Permeability (m2)"
                      value={form.material_properties.permeability}
                      defaultValue={selectedRock?.properties.permeability.value}
                      range={selectedRock ? { min: selectedRock.properties.permeability.min, max: selectedRock.properties.permeability.max } : undefined}
                      onChange={(v) => handlePropertyOverride("permeability", v)}
                      inputClass={numberInputClass}
                      labelClass={labelClass}
                    />
                    <PropertyInput
                      label="Biot Coefficient"
                      value={form.material_properties.biot_coefficient}
                      defaultValue={selectedRock?.properties.biot_coefficient.value}
                      range={selectedRock ? { min: selectedRock.properties.biot_coefficient.min, max: selectedRock.properties.biot_coefficient.max } : undefined}
                      onChange={(v) => handlePropertyOverride("biot_coefficient", v)}
                      inputClass={numberInputClass}
                      labelClass={labelClass}
                    />
                    <PropertyInput
                      label="Porosity"
                      value={form.material_properties.porosity}
                      defaultValue={selectedRock?.properties.porosity.value}
                      range={selectedRock ? { min: selectedRock.properties.porosity.min, max: selectedRock.properties.porosity.max } : undefined}
                      onChange={(v) => handlePropertyOverride("porosity", v)}
                      inputClass={numberInputClass}
                      labelClass={labelClass}
                    />
                  </div>
                </div>

                {/* Fluid properties */}
                <div>
                  <h3
                    className="text-sm font-medium mb-3"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    Fluid Properties
                  </h3>
                  <div className="grid grid-cols-2 gap-4">
                    <PropertyInput
                      label="Fluid Viscosity (Pa.s)"
                      value={form.material_properties.fluid_viscosity}
                      defaultValue={selectedFluid?.properties.viscosity.value}
                      range={selectedFluid ? { min: selectedFluid.properties.viscosity.min, max: selectedFluid.properties.viscosity.max } : undefined}
                      onChange={(v) => handlePropertyOverride("fluid_viscosity", v)}
                      inputClass={numberInputClass}
                      labelClass={labelClass}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Step 6 - Solver */}
            {currentStep === 6 && (
              <div className="space-y-5">
                <h2
                  className="text-lg font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  Solver Settings
                </h2>
                <div className="grid grid-cols-2 gap-4">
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
                  <div>
                    <label className={labelClass}>Mesh Elements</label>
                    <input
                      type="number"
                      min={100}
                      max={100000}
                      step={100}
                      value={form.solver_settings.mesh_elements ?? 1000}
                      onChange={(e) => {
                        const v = parseInt(e.target.value, 10);
                        if (!Number.isNaN(v)) {
                          const clamped = Math.max(100, Math.min(100000, v));
                          updateSolver("mesh_elements", clamped);
                        }
                      }}
                      className={numberInputClass}
                    />
                    <span
                      className="block mt-0.5 text-[10px] font-mono"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      range: 100 ... 100000
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Step 7 - Review */}
            {currentStep === 7 && (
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

                <ReviewSection title="Rock & Fluid Selection">
                  <ReviewRow
                    label="Rock Type"
                    value={selectedRock?.name ?? "Not selected (using defaults)"}
                  />
                  <ReviewRow
                    label="Fluid Type"
                    value={selectedFluid?.name ?? "Not selected (using defaults)"}
                  />
                  {Object.keys(rockOverrides).length > 0 && (
                    <ReviewRow
                      label="Rock Overrides"
                      value={`${Object.keys(rockOverrides).length} properties customized`}
                    />
                  )}
                  {Object.keys(fluidOverrides).length > 0 && (
                    <ReviewRow
                      label="Fluid Overrides"
                      value={`${Object.keys(fluidOverrides).length} properties customized`}
                    />
                  )}
                </ReviewSection>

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
                    value={`${form.material_properties.young_modulus.toExponential(2)} Pa`}
                    mono
                  />
                  <ReviewRow
                    label="Poisson's Ratio"
                    value={`${form.material_properties.poisson_ratio}`}
                    mono
                  />
                  <ReviewRow
                    label="Permeability"
                    value={`${form.material_properties.permeability.toExponential(2)} m2`}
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
                    value={`${form.material_properties.fluid_viscosity.toExponential(2)} Pa.s`}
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
                  <ReviewRow
                    label="Mesh Elements"
                    value={`${form.solver_settings.mesh_elements ?? 1000}`}
                    mono
                  />
                </ReviewSection>
              </div>
            )}
          </SlideTransition>
        </div>

        {/* Navigation Buttons */}
        <div className="flex items-center justify-between">
          <div>
            {currentStep > 1 && (
              <button
                type="button"
                onClick={goBack}
                className="flex items-center gap-1 rounded-md px-4 py-2 text-sm font-medium transition-colors duration-200"
                style={{
                  color: "var(--text-secondary)",
                  background: "transparent",
                }}
                onMouseEnter={(e) => {
                  (e.currentTarget as HTMLElement).style.color = "var(--text-primary)";
                }}
                onMouseLeave={(e) => {
                  (e.currentTarget as HTMLElement).style.color = "var(--text-secondary)";
                }}
              >
                <ChevronLeft size={16} />
                Back
              </button>
            )}
          </div>
          <div>
            {currentStep < TOTAL_STEPS ? (
              <button
                type="button"
                onClick={goNext}
                className="flex items-center gap-1 rounded-md px-5 py-2 text-sm font-medium text-white transition-colors duration-200 hover:opacity-90"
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
                className="flex items-center gap-1 rounded-md px-5 py-2 text-sm font-medium text-white transition-colors duration-200 hover:opacity-90 disabled:opacity-50"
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

function PropertyInput({
  label,
  value,
  defaultValue,
  range,
  onChange,
  inputClass,
  labelClass,
}: {
  label: string;
  value: number;
  defaultValue?: number;
  range?: { min: number; max: number };
  onChange: (v: number) => void;
  inputClass: string;
  labelClass: string;
}) {
  const isOverridden = defaultValue !== undefined && value !== defaultValue;

  return (
    <div>
      <label className={labelClass}>
        {label}
        {isOverridden && (
          <span
            className="ml-1.5 text-[10px] font-medium rounded px-1 py-0.5"
            style={{
              background: "rgba(245,166,35,0.15)",
              color: "#f5a623",
            }}
          >
            edited
          </span>
        )}
      </label>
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
      {range && (
        <span
          className="block mt-0.5 text-[10px] font-mono"
          style={{ color: "var(--text-secondary)" }}
        >
          range: {range.min.toExponential(1)} ... {range.max.toExponential(1)}
        </span>
      )}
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
        className="rounded-md overflow-hidden"
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-subtle)",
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
      className="flex items-center justify-between px-4 py-2.5"
      style={{ borderBottom: "1px solid var(--border-subtle)" }}
    >
      <span className="text-sm" style={{ color: "var(--text-secondary)" }}>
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
