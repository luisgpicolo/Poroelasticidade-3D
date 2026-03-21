'use client';

import { useState, useMemo, useCallback } from 'react';
import { Check, Search, Layers } from 'lucide-react';
import { ROCK_TYPES, permeabilityToMillidarcy } from '@/lib/rocks-database';
import type { RockType } from '@/lib/rocks-database';

interface RockSelectorProps {
  selectedRockId: string | null;
  onSelect: (rockId: string) => void;
}

type CategoryFilter = 'all' | 'sandstone' | 'carbonate' | 'shale' | 'other';

const CATEGORY_PILLS: { key: CategoryFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'sandstone', label: 'Sandstone' },
  { key: 'carbonate', label: 'Carbonate' },
  { key: 'shale', label: 'Shale' },
  { key: 'other', label: 'Other' },
];

function matchesCategory(rock: RockType, filter: CategoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'other') return rock.category === 'crystalline' || rock.category === 'evaporite';
  return rock.category === filter;
}

function fmtVal(v: number, dec = 2): string {
  if (v >= 1000) return v.toFixed(0);
  if (v >= 100) return v.toFixed(1);
  if (v >= 0.01) return v.toFixed(dec);
  return v.toExponential(1);
}

export function RockSelector({ selectedRockId, onSelect }: RockSelectorProps) {
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);

  const filteredRocks = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return ROCK_TYPES.filter((rock) => {
      if (!matchesCategory(rock, activeCategory)) return false;
      if (q) {
        return (
          rock.name.toLowerCase().includes(q) ||
          rock.description.toLowerCase().includes(q) ||
          rock.geological_context.toLowerCase().includes(q)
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
          placeholder="Search rocks..."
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
      {filteredRocks.length > 0 ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          {filteredRocks.map((rock) => {
            const isSelected = rock.id === selectedRockId;
            const isHovered = rock.id === hoveredId;
            const E = rock.properties.youngs_modulus.value / 1e9;
            const nu = rock.properties.poissons_ratio.value;
            const kMd = permeabilityToMillidarcy(rock.properties.permeability.value);
            const alpha = rock.properties.biot_coefficient.value;
            const phi = rock.properties.porosity.value * 100;

            let borderColor = 'var(--border-subtle)';
            if (isSelected) borderColor = 'var(--accent-primary)';
            else if (isHovered) borderColor = 'var(--border-default)';

            return (
              <button
                key={rock.id}
                onClick={() => onSelect(rock.id)}
                onMouseEnter={() => handleCardMouseEnter(rock.id)}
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
                      backgroundColor: rock.color_hex,
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ fontSize: '14px', fontWeight: 500, color: 'var(--text-primary)' }}>
                    {rock.name}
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
                  {rock.category}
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
                  {rock.description}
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
                  <span>E {fmtVal(E)} GPa</span>
                  <span>&nu; {nu.toFixed(2)}</span>
                  <span>k {fmtVal(kMd)} mD</span>
                  <span>&alpha; {alpha.toFixed(2)}</span>
                  <span>&phi; {phi.toFixed(1)}%</span>
                </div>

                {/* Geological context */}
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
                  {rock.geological_context}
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
          <Layers size={28} />
          <span style={{ fontSize: '13px' }}>No rocks match your search</span>
        </div>
      )}
    </div>
  );
}

export default RockSelector;
