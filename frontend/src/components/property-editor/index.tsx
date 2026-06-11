'use client';

import { useCallback, useMemo, useState } from 'react';
import { RotateCcw, AlertTriangle } from 'lucide-react';
import { getRockById } from '@/lib/rocks-database';
import { getFluidById } from '@/lib/fluids-database';
import type { PropertyRange } from '@/lib/rocks-database';
import type { FluidPropertyRange } from '@/lib/fluids-database';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PropertyEditorProps {
  rockId: string;
  fluidId: string;
  rockOverrides: Record<string, number>;
  fluidOverrides: Record<string, number>;
  onRockOverridesChange: (overrides: Record<string, number>) => void;
  onFluidOverridesChange: (overrides: Record<string, number>) => void;
}

interface PropertyMeta {
  key: string;
  label: string;
  unit: string;
}

// ---------------------------------------------------------------------------
// Property metadata
// ---------------------------------------------------------------------------

const ROCK_PROPERTY_META: PropertyMeta[] = [
  { key: 'youngs_modulus', label: "Young's Modulus", unit: 'Pa' },
  { key: 'poissons_ratio', label: "Poisson's Ratio", unit: '-' },
  { key: 'permeability', label: 'Permeability', unit: 'm\u00B2' },
  { key: 'biot_coefficient', label: 'Biot Coefficient', unit: '-' },
  { key: 'porosity', label: 'Porosity', unit: '-' },
  { key: 'solid_density', label: 'Solid Density', unit: 'kg/m\u00B3' },
  { key: 'grain_bulk_modulus', label: 'Grain Bulk Modulus', unit: 'Pa' },
];

const FLUID_PROPERTY_META: PropertyMeta[] = [
  { key: 'viscosity', label: 'Viscosity', unit: 'Pa.s' },
  { key: 'density', label: 'Density', unit: 'kg/m\u00B3' },
  { key: 'bulk_modulus', label: 'Bulk Modulus', unit: 'Pa' },
  { key: 'compressibility', label: 'Compressibility', unit: '1/Pa' },
];

// ---------------------------------------------------------------------------
// Value formatting — scientific notation where appropriate
// ---------------------------------------------------------------------------

function formatValue(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return '0';
  if (abs >= 1e6 || abs < 1e-3) return value.toExponential(3);
  if (abs >= 1000) return value.toFixed(1);
  if (abs >= 1) return value.toFixed(4);
  return value.toFixed(6);
}

// ---------------------------------------------------------------------------
// Slider step
// ---------------------------------------------------------------------------

function computeStep(min: number, max: number): number {
  const range = max - min;
  if (range === 0) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(range)) - 2);
  return magnitude > 0 ? magnitude : 1e-15;
}

// ---------------------------------------------------------------------------
// PropertySliderRow
// ---------------------------------------------------------------------------

interface PropertySliderRowProps {
  meta: PropertyMeta;
  range: PropertyRange | FluidPropertyRange;
  currentValue: number;
  defaultValue: number;
  onChange: (key: string, value: number) => void;
}

function PropertySliderRow({ meta, range, currentValue, defaultValue, onChange }: PropertySliderRowProps) {
  const isOutOfRange = currentValue < range.min || currentValue > range.max;
  const isEdited = currentValue !== defaultValue;
  const step = useMemo(() => computeStep(range.min, range.max), [range.min, range.max]);
  const [inputFocused, setInputFocused] = useState(false);

  const fillPercent = useMemo(() => {
    if (range.max === range.min) return 50;
    const clamped = Math.min(Math.max(currentValue, range.min), range.max);
    return ((clamped - range.min) / (range.max - range.min)) * 100;
  }, [currentValue, range.min, range.max]);

  const handleSliderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onChange(meta.key, parseFloat(e.target.value));
    },
    [meta.key, onChange],
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const parsed = parseFloat(e.target.value);
      if (!isNaN(parsed)) {
        onChange(meta.key, parsed);
      }
    },
    [meta.key, onChange],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {/* Label row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        <span
          style={{
            fontSize: '12px',
            color: 'var(--text-secondary, #a1a1aa)',
            lineHeight: 1,
          }}
        >
          {meta.label}
        </span>
        <span
          style={{
            fontSize: '12px',
            color: 'var(--text-tertiary, #666)',
            lineHeight: 1,
          }}
        >
          ({meta.unit})
        </span>
        {isEdited && (
          <span
            style={{
              fontSize: '9px',
              lineHeight: 1,
              padding: '2px 5px',
              borderRadius: '3px',
              backgroundColor: 'var(--accent-subtle, rgba(59,130,246,0.15))',
              color: 'var(--accent-primary, #3b82f6)',
              fontWeight: 500,
              letterSpacing: '0.02em',
            }}
          >
            edited
          </span>
        )}
      </div>

      {/* Slider + Input row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        {/* Slider */}
        <div style={{ flex: 1, position: 'relative', height: '12px', display: 'flex', alignItems: 'center' }}>
          {/* Track background */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              height: '3px',
              borderRadius: '1.5px',
              backgroundColor: 'var(--bg-elevated, #1e1e22)',
            }}
          />
          {/* Track filled */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              width: `${Math.min(Math.max(fillPercent, 0), 100)}%`,
              height: '3px',
              borderRadius: '1.5px',
              backgroundColor: 'var(--accent-primary, #3b82f6)',
              opacity: 0.5,
            }}
          />
          <input
            type="range"
            className="pe-slider"
            min={range.min}
            max={range.max}
            step={step}
            value={Math.min(Math.max(currentValue, range.min), range.max)}
            onChange={handleSliderChange}
            style={{
              position: 'relative',
              width: '100%',
              height: '12px',
              appearance: 'none',
              WebkitAppearance: 'none',
              background: 'transparent',
              outline: 'none',
              cursor: 'pointer',
              margin: 0,
            }}
          />
        </div>

        {/* Number input */}
        <input
          type="text"
          value={formatValue(currentValue)}
          onChange={handleInputChange}
          onFocus={() => setInputFocused(true)}
          onBlur={() => setInputFocused(false)}
          style={{
            width: '100px',
            textAlign: 'right',
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: '12px',
            padding: '5px 8px',
            borderRadius: '6px',
            border: `1px solid ${
              isOutOfRange
                ? 'var(--status-warning, #f59e0b)'
                : inputFocused
                  ? 'var(--border-focus, #2dd4bf)'
                  : 'var(--border-default, #2a2a2e)'
            }`,
            boxShadow: inputFocused ? '0 0 0 3px var(--accent-glow, rgba(45,212,191,0.25))' : 'none',
            backgroundColor: 'var(--bg-elevated, #1e1e22)',
            color: 'var(--text-primary, #e4e4e7)',
            outline: 'none',
            transition: 'border-color 150ms ease, box-shadow 150ms ease',
          }}
        />
      </div>

      {/* Range hints + warning */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: '10px',
            color: 'var(--text-tertiary, #666)',
            lineHeight: 1,
          }}
        >
          {formatValue(range.min)} — {formatValue(range.max)}
        </span>

        {isOutOfRange && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px',
              fontSize: '10px',
              color: 'var(--status-warning, #f59e0b)',
              lineHeight: 1,
            }}
          >
            <AlertTriangle size={10} />
            Outside range
          </span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SectionHeader
// ---------------------------------------------------------------------------

interface SectionHeaderProps {
  title: string;
  name: string;
  colorHex: string;
  onReset: () => void;
}

function SectionHeader({ title, name, colorHex, onReset }: SectionHeaderProps) {
  const [hovered, setHovered] = useState(false);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: '12px',
      }}
    >
      <h3
        style={{
          margin: 0,
          fontSize: '14px',
          fontWeight: 600,
          color: 'var(--text-primary, #e4e4e7)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          lineHeight: 1,
        }}
      >
        <span
          style={{
            width: '8px',
            height: '8px',
            borderRadius: '50%',
            backgroundColor: colorHex,
            flexShrink: 0,
          }}
        />
        {title}: {name}
      </h3>
      <button
        onClick={onReset}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        title={`Reset ${title.toLowerCase()} to defaults`}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          padding: '4px 8px',
          borderRadius: '4px',
          border: 'none',
          backgroundColor: 'transparent',
          color: hovered ? 'var(--text-primary, #e4e4e7)' : 'var(--text-tertiary, #666)',
          fontSize: '11px',
          cursor: 'pointer',
          transition: 'color 150ms ease',
        }}
      >
        <RotateCcw size={14} />
        Reset
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Slider thumb styles (injected once)
// ---------------------------------------------------------------------------

const SLIDER_THUMB_CSS = `
  .pe-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--accent-primary, #3b82f6);
    border: none;
    cursor: pointer;
    position: relative;
    z-index: 1;
  }
  .pe-slider::-moz-range-thumb {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--accent-primary, #3b82f6);
    border: none;
    cursor: pointer;
  }
  .pe-slider::-moz-range-track {
    background: transparent;
    border: none;
    height: 3px;
  }
`;

// ---------------------------------------------------------------------------
// PropertyEditor
// ---------------------------------------------------------------------------

export function PropertyEditor({
  rockId,
  fluidId,
  rockOverrides,
  fluidOverrides,
  onRockOverridesChange,
  onFluidOverridesChange,
}: PropertyEditorProps) {
  const rock = useMemo(() => getRockById(rockId), [rockId]);
  const fluid = useMemo(() => getFluidById(fluidId), [fluidId]);

  const getRockValue = useCallback(
    (key: string): number => {
      if (key in rockOverrides) return rockOverrides[key];
      if (!rock) return 0;
      const prop = rock.properties[key as keyof typeof rock.properties];
      return prop?.value ?? 0;
    },
    [rock, rockOverrides],
  );

  const getRockDefault = useCallback(
    (key: string): number => {
      if (!rock) return 0;
      const prop = rock.properties[key as keyof typeof rock.properties];
      return prop?.value ?? 0;
    },
    [rock],
  );

  const getFluidValue = useCallback(
    (key: string): number => {
      if (key in fluidOverrides) return fluidOverrides[key];
      if (!fluid) return 0;
      const prop = fluid.properties[key as keyof typeof fluid.properties];
      return prop?.value ?? 0;
    },
    [fluid, fluidOverrides],
  );

  const getFluidDefault = useCallback(
    (key: string): number => {
      if (!fluid) return 0;
      const prop = fluid.properties[key as keyof typeof fluid.properties];
      return prop?.value ?? 0;
    },
    [fluid],
  );

  const handleRockPropertyChange = useCallback(
    (key: string, value: number) => {
      onRockOverridesChange({ ...rockOverrides, [key]: value });
    },
    [rockOverrides, onRockOverridesChange],
  );

  const handleFluidPropertyChange = useCallback(
    (key: string, value: number) => {
      onFluidOverridesChange({ ...fluidOverrides, [key]: value });
    },
    [fluidOverrides, onFluidOverridesChange],
  );

  const handleResetRock = useCallback(() => {
    onRockOverridesChange({});
  }, [onRockOverridesChange]);

  const handleResetFluid = useCallback(() => {
    onFluidOverridesChange({});
  }, [onFluidOverridesChange]);

  if (!rock || !fluid) {
    return (
      <div
        style={{
          padding: '24px',
          textAlign: 'center',
          color: 'var(--text-secondary, #a1a1aa)',
          fontSize: '13px',
        }}
      >
        Select a rock and fluid type to edit properties.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Inject slider thumb styles */}
      <style dangerouslySetInnerHTML={{ __html: SLIDER_THUMB_CSS }} />

      {/* Rock Properties */}
      <section>
        <SectionHeader
          title="Rock Properties"
          name={rock.name}
          colorHex={rock.color_hex}
          onReset={handleResetRock}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {ROCK_PROPERTY_META.map((meta) => {
            const range = rock.properties[meta.key as keyof typeof rock.properties];
            return (
              <PropertySliderRow
                key={meta.key}
                meta={{ ...meta, unit: range.unit }}
                range={range}
                currentValue={getRockValue(meta.key)}
                defaultValue={getRockDefault(meta.key)}
                onChange={handleRockPropertyChange}
              />
            );
          })}
        </div>
      </section>

      {/* Fluid Properties */}
      <section>
        <SectionHeader
          title="Fluid Properties"
          name={fluid.name}
          colorHex={fluid.color_hex}
          onReset={handleResetFluid}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {FLUID_PROPERTY_META.map((meta) => {
            const range = fluid.properties[meta.key as keyof typeof fluid.properties];
            return (
              <PropertySliderRow
                key={meta.key}
                meta={{ ...meta, unit: range.unit }}
                range={range}
                currentValue={getFluidValue(meta.key)}
                defaultValue={getFluidDefault(meta.key)}
                onChange={handleFluidPropertyChange}
              />
            );
          })}
        </div>
      </section>
    </div>
  );
}
