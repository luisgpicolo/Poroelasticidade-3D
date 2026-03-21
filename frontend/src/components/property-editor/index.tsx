'use client';

import { useCallback, useMemo } from 'react';
import { RotateCcw, AlertTriangle } from 'lucide-react';
import { getRockById } from '@/lib/rocks-database';
import { getFluidById } from '@/lib/fluids-database';
import type { PropertyRange } from '@/lib/rocks-database';
import type { FluidPropertyRange } from '@/lib/fluids-database';

interface PropertyEditorProps {
  rockId: string;
  fluidId: string;
  rockOverrides: Record<string, number>;
  fluidOverrides: Record<string, number>;
  onRockOverridesChange: (overrides: Record<string, number>) => void;
  onFluidOverridesChange: (overrides: Record<string, number>) => void;
}

// ---------------------------------------------------------------------------
// Property metadata
// ---------------------------------------------------------------------------

interface PropertyMeta {
  key: string;
  label: string;
  unit: string;
}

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
// Value formatting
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
// Slider step calculation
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
  onChange: (key: string, value: number) => void;
}

function PropertySliderRow({ meta, range, currentValue, onChange }: PropertySliderRowProps) {
  const isOutOfRange = currentValue < range.min || currentValue > range.max;
  const step = useMemo(() => computeStep(range.min, range.max), [range.min, range.max]);

  // Percentage of the filled region for custom track styling
  const fillPercent = useMemo(() => {
    if (range.max === range.min) return 50;
    return ((currentValue - range.min) / (range.max - range.min)) * 100;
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
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        padding: '8px 0',
        borderBottom: '1px solid var(--border-default, #2a2a2e)',
      }}
    >
      {/* Label row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span
          style={{
            fontSize: '13px',
            color: 'var(--text-secondary, #a1a1aa)',
            userSelect: 'none',
          }}
        >
          {meta.label}{' '}
          <span style={{ fontSize: '11px', opacity: 0.7 }}>({meta.unit})</span>
        </span>

        {isOutOfRange && (
          <span
            title="Value is outside the typical literature range for this material"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '11px',
              color: '#f59e0b',
              cursor: 'help',
            }}
          >
            <AlertTriangle size={12} />
            Outside range
          </span>
        )}
      </div>

      {/* Slider */}
      <div style={{ position: 'relative', height: '20px' }}>
        <input
          type="range"
          min={range.min}
          max={range.max}
          step={step}
          value={Math.min(Math.max(currentValue, range.min), range.max)}
          onChange={handleSliderChange}
          style={{
            width: '100%',
            height: '4px',
            appearance: 'none',
            WebkitAppearance: 'none',
            outline: 'none',
            borderRadius: '2px',
            cursor: 'pointer',
            background: `linear-gradient(to right, var(--accent-primary, #3b82f6) 0%, color-mix(in srgb, var(--accent-primary, #3b82f6) 50%, transparent) ${fillPercent}%, var(--border-default, #2a2a2e) ${fillPercent}%, var(--border-default, #2a2a2e) 100%)`,
            marginTop: '8px',
          }}
        />
      </div>

      {/* Value input + range hints */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span
          style={{
            fontSize: '10px',
            color: 'var(--text-secondary, #a1a1aa)',
            opacity: 0.6,
            fontFamily: 'var(--font-mono, monospace)',
            whiteSpace: 'nowrap',
            minWidth: '60px',
          }}
        >
          {formatValue(range.min)}
        </span>

        <input
          type="text"
          value={formatValue(currentValue)}
          onChange={handleInputChange}
          style={{
            flex: 1,
            textAlign: 'center',
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: '13px',
            padding: '4px 6px',
            borderRadius: '4px',
            border: isOutOfRange
              ? '1px solid #f59e0b'
              : '1px solid var(--border-default, #2a2a2e)',
            backgroundColor: 'var(--bg-elevated, #1e1e22)',
            color: 'var(--text-primary, #e4e4e7)',
            outline: 'none',
            minWidth: 0,
          }}
        />

        <span
          style={{
            fontSize: '10px',
            color: 'var(--text-secondary, #a1a1aa)',
            opacity: 0.6,
            fontFamily: 'var(--font-mono, monospace)',
            whiteSpace: 'nowrap',
            minWidth: '60px',
            textAlign: 'right',
          }}
        >
          {formatValue(range.max)}
        </span>
      </div>
    </div>
  );
}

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

  // Resolve current value: override takes precedence, then default from database
  const getRockValue = useCallback(
    (key: string): number => {
      if (key in rockOverrides) return rockOverrides[key];
      if (!rock) return 0;
      const prop = rock.properties[key as keyof typeof rock.properties];
      return prop?.value ?? 0;
    },
    [rock, rockOverrides],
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* ---- Rock Properties ---- */}
      <section>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '8px',
          }}
        >
          <h3
            style={{
              margin: 0,
              fontSize: '14px',
              fontWeight: 600,
              color: 'var(--text-primary, #e4e4e7)',
            }}
          >
            Rock Properties:{' '}
            <span style={{ color: rock.color_hex, fontWeight: 500 }}>{rock.name}</span>
          </h3>
          <button
            onClick={handleResetRock}
            title="Reset rock properties to defaults"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 8px',
              borderRadius: '4px',
              border: '1px solid var(--border-default, #2a2a2e)',
              backgroundColor: 'transparent',
              color: 'var(--text-secondary, #a1a1aa)',
              fontSize: '11px',
              cursor: 'pointer',
              transition: 'all 150ms ease',
            }}
          >
            <RotateCcw size={12} />
            Reset to defaults
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {ROCK_PROPERTY_META.map((meta) => {
            const range = rock.properties[meta.key as keyof typeof rock.properties];
            return (
              <PropertySliderRow
                key={meta.key}
                meta={{ ...meta, unit: range.unit }}
                range={range}
                currentValue={getRockValue(meta.key)}
                onChange={handleRockPropertyChange}
              />
            );
          })}
        </div>
      </section>

      {/* ---- Fluid Properties ---- */}
      <section>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '8px',
          }}
        >
          <h3
            style={{
              margin: 0,
              fontSize: '14px',
              fontWeight: 600,
              color: 'var(--text-primary, #e4e4e7)',
            }}
          >
            Fluid Properties:{' '}
            <span style={{ color: fluid.color_hex, fontWeight: 500 }}>{fluid.name}</span>
          </h3>
          <button
            onClick={handleResetFluid}
            title="Reset fluid properties to defaults"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 8px',
              borderRadius: '4px',
              border: '1px solid var(--border-default, #2a2a2e)',
              backgroundColor: 'transparent',
              color: 'var(--text-secondary, #a1a1aa)',
              fontSize: '11px',
              cursor: 'pointer',
              transition: 'all 150ms ease',
            }}
          >
            <RotateCcw size={12} />
            Reset to defaults
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {FLUID_PROPERTY_META.map((meta) => {
            const range = fluid.properties[meta.key as keyof typeof fluid.properties];
            return (
              <PropertySliderRow
                key={meta.key}
                meta={{ ...meta, unit: range.unit }}
                range={range}
                currentValue={getFluidValue(meta.key)}
                onChange={handleFluidPropertyChange}
              />
            );
          })}
        </div>
      </section>
    </div>
  );
}
