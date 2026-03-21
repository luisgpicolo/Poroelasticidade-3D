'use client';

import React, { useState, useMemo } from 'react';
import {
  Droplets,
  Droplet,
  Flame,
  Fuel,
  Circle,
  Wind,
  Cloud,
  FlaskConical,
  Check,
} from 'lucide-react';
import { FLUID_TYPES, viscosityToCentipoise } from '@/lib/fluids-database';
import type { FluidType } from '@/lib/fluids-database';

interface FluidSelectorProps {
  selectedFluidId: string | null;
  onSelect: (fluidId: string) => void;
}

const CATEGORIES = ['all', 'water', 'oil', 'gas', 'special'] as const;
type Category = (typeof CATEGORIES)[number];

const CATEGORY_LABELS: Record<Category, string> = {
  all: 'All',
  water: 'Water',
  oil: 'Oil',
  gas: 'Gas',
  special: 'Special',
};

const CATEGORY_TINTS: Record<string, { bg: string; border: string }> = {
  water: {
    bg: 'rgba(33, 150, 243, 0.06)',
    border: 'rgba(33, 150, 243, 0.18)',
  },
  oil: {
    bg: 'rgba(141, 110, 60, 0.06)',
    border: 'rgba(141, 110, 60, 0.18)',
  },
  gas: {
    bg: 'rgba(120, 120, 140, 0.06)',
    border: 'rgba(120, 120, 140, 0.18)',
  },
  special: {
    bg: 'rgba(120, 144, 156, 0.06)',
    border: 'rgba(120, 144, 156, 0.18)',
  },
};

const ICON_MAP: Record<string, React.ComponentType<{ size?: number; style?: React.CSSProperties }>> = {
  droplets: Droplets,
  droplet: Droplet,
  flame: Flame,
  fuel: Fuel,
  circle: Circle,
  wind: Wind,
  cloud: Cloud,
  'flask-conical': FlaskConical,
};

function formatBulkModulusGPa(pa: number): string {
  const gpa = pa / 1e9;
  if (gpa < 0.1) return gpa.toFixed(3);
  if (gpa < 1) return gpa.toFixed(2);
  return gpa.toFixed(1);
}

function formatViscosityCp(pas: number): string {
  const cp = viscosityToCentipoise(pas);
  if (cp < 0.1) return cp.toFixed(3);
  if (cp < 10) return cp.toFixed(1);
  if (cp < 1000) return cp.toFixed(0);
  return cp.toExponential(1);
}

function formatDensity(kgm3: number): string {
  return kgm3.toFixed(0);
}

function FluidCard({
  fluid,
  selected,
  onSelect,
}: {
  fluid: FluidType;
  selected: boolean;
  onSelect: () => void;
}) {
  const tint = CATEGORY_TINTS[fluid.category] ?? CATEGORY_TINTS.special;
  const IconComp = ICON_MAP[fluid.icon] ?? Circle;

  return (
    <button
      onClick={onSelect}
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: 12,
        borderRadius: 8,
        border: selected
          ? '1.5px solid var(--accent-primary, #7c5cff)'
          : `1px solid ${tint.border}`,
        background: tint.bg,
        cursor: 'pointer',
        textAlign: 'left',
        transition: 'border-color 150ms, box-shadow 150ms',
        boxShadow: selected
          ? '0 0 0 1px var(--accent-primary, #7c5cff)'
          : 'none',
        width: '100%',
      }}
      className="fluid-card"
    >
      {/* Selected checkmark */}
      {selected && (
        <span
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            width: 20,
            height: 20,
            borderRadius: '50%',
            background: 'var(--accent-primary, #7c5cff)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Check size={12} style={{ color: '#fff' }} />
        </span>
      )}

      {/* Icon + name */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingRight: selected ? 24 : 0 }}>
        <IconComp size={16} style={{ color: fluid.color_hex, flexShrink: 0 }} />
        <span
          style={{
            fontSize: 14,
            fontWeight: 500,
            color: 'var(--text-primary)',
            lineHeight: 1.3,
          }}
        >
          {fluid.name}
        </span>
      </div>

      {/* Description */}
      <p
        style={{
          fontSize: 13,
          color: 'var(--text-tertiary)',
          lineHeight: 1.4,
          margin: 0,
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
        }}
      >
        {fluid.description}
      </p>

      {/* Properties row */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '2px 10px',
          fontFamily: 'var(--font-mono, monospace)',
          fontSize: 11,
          color: 'var(--text-secondary, var(--text-primary))',
          lineHeight: 1.5,
        }}
      >
        <span>
          <span style={{ color: 'var(--text-tertiary)' }}>&mu;</span>{' '}
          {formatViscosityCp(fluid.properties.viscosity.value)} cP
        </span>
        <span>
          <span style={{ color: 'var(--text-tertiary)' }}>&rho;</span>{' '}
          {formatDensity(fluid.properties.density.value)} kg/m&sup3;
        </span>
        <span>
          <span style={{ color: 'var(--text-tertiary)' }}>K</span>{' '}
          {formatBulkModulusGPa(fluid.properties.bulk_modulus.value)} GPa
        </span>
        <span style={{ color: 'var(--text-tertiary)' }}>
          @ {fluid.reference_conditions.temperature_C}&thinsp;&deg;C,{' '}
          {fluid.reference_conditions.pressure_MPa}&thinsp;MPa
        </span>
      </div>

      {/* Reservoir context */}
      <p
        style={{
          fontSize: 11,
          color: 'var(--text-tertiary)',
          lineHeight: 1.4,
          margin: 0,
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
        }}
      >
        {fluid.reservoir_context}
      </p>
    </button>
  );
}

export default function FluidSelector({
  selectedFluidId,
  onSelect,
}: FluidSelectorProps) {
  const [activeCategory, setActiveCategory] = useState<Category>('all');

  const filteredFluids = useMemo(() => {
    if (activeCategory === 'all') return FLUID_TYPES;
    return FLUID_TYPES.filter((f) => f.category === activeCategory);
  }, [activeCategory]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <style>{`
        .fluid-card:hover {
          border-color: var(--accent-primary, #7c5cff) !important;
        }
        .fluid-tab {
          font-size: 13px;
          font-weight: 500;
          padding: 6px 14px;
          border-radius: 6px;
          border: 1px solid transparent;
          background: none;
          color: var(--text-tertiary);
          cursor: pointer;
          transition: all 150ms;
          white-space: nowrap;
        }
        .fluid-tab:hover {
          color: var(--text-primary);
          background: var(--bg-hover);
        }
        .fluid-tab[data-active="true"] {
          color: var(--text-primary);
          background: var(--bg-hover, rgba(255,255,255,0.06));
          border-color: var(--border-subtle);
        }
      `}</style>

      {/* Category filter tabs */}
      <div
        style={{
          display: 'flex',
          gap: 4,
          flexWrap: 'wrap',
        }}
      >
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            className="fluid-tab"
            data-active={activeCategory === cat}
            onClick={() => setActiveCategory(cat)}
          >
            {CATEGORY_LABELS[cat]}
          </button>
        ))}
      </div>

      {/* Cards grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, 1fr)',
          gap: 10,
        }}
      >
        {filteredFluids.map((fluid) => (
          <FluidCard
            key={fluid.id}
            fluid={fluid}
            selected={selectedFluidId === fluid.id}
            onSelect={() => onSelect(fluid.id)}
          />
        ))}
      </div>
    </div>
  );
}

export type { FluidSelectorProps };
