'use client';

import { useState, useMemo, useCallback } from 'react';
import { Check, Search, Droplets } from 'lucide-react';
import { FLUID_TYPES, viscosityToCentipoise } from '@/lib/fluids-database';
import type { FluidType } from '@/lib/fluids-database';

interface FluidSelectorProps {
  selectedFluidId: string | null;
  onSelect: (fluidId: string) => void;
}

type CategoryFilter = 'all' | 'water' | 'oil' | 'gas' | 'special';

const CATEGORY_PILLS: { key: CategoryFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'water', label: 'Water' },
  { key: 'oil', label: 'Oil' },
  { key: 'gas', label: 'Gas' },
  { key: 'special', label: 'Special' },
];

function fmtBulkGPa(pa: number): string {
  const gpa = pa / 1e9;
  if (gpa < 0.1) return gpa.toFixed(3);
  if (gpa < 1) return gpa.toFixed(2);
  return gpa.toFixed(1);
}

function fmtViscCp(pas: number): string {
  const cp = viscosityToCentipoise(pas);
  if (cp < 0.1) return cp.toFixed(3);
  if (cp < 10) return cp.toFixed(1);
  if (cp < 1000) return cp.toFixed(0);
  return cp.toExponential(1);
}

export function FluidSelector({ selectedFluidId, onSelect }: FluidSelectorProps) {
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);

  const filteredFluids = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return FLUID_TYPES.filter((fluid) => {
      if (activeCategory !== 'all' && fluid.category !== activeCategory) return false;
      if (q) {
        return (
          fluid.name.toLowerCase().includes(q) ||
          fluid.description.toLowerCase().includes(q) ||
          fluid.reservoir_context.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [activeCategory, searchQuery]);

  const handleCardMouseEnter = useCallback((id: string) => setHoveredId(id), []);
  const handleCardMouseLeave = useCallback(() => setHoveredId(null), []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Category filter pills */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {CATEGORY_PILLS.map((pill) => {
          const active = activeCategory === pill.key;
          return (
            <button
              key={pill.key}
              onClick={() => setActiveCategory(pill.key)}
              style={{
                padding: '5px 14px',
                borderRadius: '9999px',
                border: 'none',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
                transition: 'all 150ms ease',
                backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-elevated)',
                color: active ? '#ffffff' : 'var(--text-tertiary)',
              }}
            >
              {pill.label}
            </button>
          );
        })}
      </div>

      {/* Search input */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '7px 10px',
          backgroundColor: 'var(--bg-elevated)',
          border: `1px solid ${searchFocused ? 'var(--border-focus)' : 'var(--border-default)'}`,
          borderRadius: '6px',
          transition: 'border-color 150ms ease, box-shadow 150ms ease',
          boxShadow: searchFocused ? '0 0 0 2px color-mix(in srgb, var(--accent-primary) 20%, transparent)' : 'none',
        }}
      >
        <Search size={14} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
        <input
          type="text"
          placeholder="Search fluids..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          style={{
            flex: 1,
            border: 'none',
            outline: 'none',
            backgroundColor: 'transparent',
            color: 'var(--text-primary)',
            fontSize: '13px',
          }}
        />
      </div>

      {/* 2-column card grid */}
      {filteredFluids.length > 0 ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          {filteredFluids.map((fluid) => {
            const isSelected = fluid.id === selectedFluidId;
            const isHovered = fluid.id === hoveredId;

            let borderColor = 'var(--border-subtle)';
            if (isSelected) borderColor = 'var(--accent-primary)';
            else if (isHovered) borderColor = 'var(--border-default)';

            return (
              <button
                key={fluid.id}
                onClick={() => onSelect(fluid.id)}
                onMouseEnter={() => handleCardMouseEnter(fluid.id)}
                onMouseLeave={handleCardMouseLeave}
                style={{
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  padding: '16px',
                  backgroundColor: isSelected ? 'var(--accent-subtle)' : 'var(--bg-elevated)',
                  border: `1px solid ${borderColor}`,
                  borderRadius: '8px',
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'all 200ms ease',
                  transform: isHovered && !isSelected ? 'translateY(-1px)' : 'none',
                  boxShadow: isHovered && !isSelected
                    ? '0 4px 6px -1px rgba(0,0,0,0.1), 0 2px 4px -2px rgba(0,0,0,0.1)'
                    : 'none',
                }}
              >
                {/* Selected checkmark badge */}
                {isSelected && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '8px',
                      right: '8px',
                      width: '20px',
                      height: '20px',
                      borderRadius: '50%',
                      backgroundColor: 'var(--accent-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Check size={12} style={{ color: '#ffffff' }} />
                  </div>
                )}

                {/* Color dot + name */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingRight: isSelected ? '24px' : 0 }}>
                  <div
                    style={{
                      width: '12px',
                      height: '12px',
                      borderRadius: '50%',
                      backgroundColor: fluid.color_hex,
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ fontSize: '14px', fontWeight: 500, color: 'var(--text-primary)' }}>
                    {fluid.name}
                  </span>
                </div>

                {/* Category badge */}
                <span
                  style={{
                    fontSize: '10px',
                    textTransform: 'uppercase',
                    color: 'var(--text-tertiary)',
                    letterSpacing: '0.05em',
                  }}
                >
                  {fluid.category}
                </span>

                {/* Description */}
                <p
                  style={{
                    fontSize: '12px',
                    color: 'var(--text-tertiary)',
                    margin: 0,
                    lineHeight: 1.4,
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {fluid.description}
                </p>

                {/* Properties */}
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '4px 10px',
                    fontFamily: 'var(--font-mono, monospace)',
                    fontSize: '11px',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span>&mu; {fmtViscCp(fluid.properties.viscosity.value)} cP</span>
                  <span>&rho; {fluid.properties.density.value.toFixed(0)} kg/m&sup3;</span>
                  <span>K {fmtBulkGPa(fluid.properties.bulk_modulus.value)} GPa</span>
                  <span style={{ color: 'var(--text-tertiary)' }}>
                    @ {fluid.reference_conditions.temperature_C}&deg;C {fluid.reference_conditions.pressure_MPa} MPa
                  </span>
                </div>

                {/* Reservoir context */}
                <p
                  style={{
                    fontSize: '11px',
                    color: 'var(--text-tertiary)',
                    fontStyle: 'italic',
                    margin: 0,
                    lineHeight: 1.3,
                    display: '-webkit-box',
                    WebkitLineClamp: 1,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {fluid.reservoir_context}
                </p>
              </button>
            );
          })}
        </div>
      ) : (
        /* Empty state */
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            padding: '32px 16px',
            color: 'var(--text-tertiary)',
          }}
        >
          <Droplets size={28} />
          <span style={{ fontSize: '13px' }}>No fluids match your search</span>
        </div>
      )}
    </div>
  );
}

export default FluidSelector;
export type { FluidSelectorProps };
