'use client';

import { useState, useMemo } from 'react';
import { Check, Search, Layers } from 'lucide-react';
import { ROCK_TYPES, permeabilityToMillidarcy } from '@/lib/rocks-database';
import type { RockType } from '@/lib/rocks-database';

interface RockSelectorProps {
  selectedRockId: string | null;
  onSelect: (rockId: string) => void;
}

type CategoryFilter = 'all' | 'sandstone' | 'carbonate' | 'shale' | 'other';

const CATEGORY_TABS: { key: CategoryFilter; label: string }[] = [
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

function formatValue(value: number, decimals: number = 2): string {
  if (value >= 1000) return value.toFixed(0);
  if (value >= 100) return value.toFixed(1);
  if (value >= 1) return value.toFixed(decimals);
  if (value >= 0.01) return value.toFixed(decimals);
  return value.toExponential(1);
}

export function RockSelector({ selectedRockId, onSelect }: RockSelectorProps) {
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredRocks = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    return ROCK_TYPES.filter((rock) => {
      if (!matchesCategory(rock, activeCategory)) return false;
      if (query) {
        return (
          rock.name.toLowerCase().includes(query) ||
          rock.description.toLowerCase().includes(query)
        );
      }
      return true;
    });
  }, [activeCategory, searchQuery]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Category filter tabs */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {CATEGORY_TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveCategory(tab.key)}
            style={{
              padding: '4px 12px',
              borderRadius: '9999px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 500,
              cursor: 'pointer',
              transition: 'all 150ms ease',
              backgroundColor: activeCategory === tab.key ? 'var(--accent-primary)' : 'transparent',
              color: activeCategory === tab.key ? '#ffffff' : 'var(--text-secondary)',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Search bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '6px 10px',
          backgroundColor: 'var(--bg-elevated)',
          border: '1px solid var(--border-default)',
          borderRadius: '6px',
        }}
      >
        <Search size={14} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
        <input
          type="text"
          placeholder="Search rocks..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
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

      {/* Grid of cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '8px',
        }}
      >
        {filteredRocks.map((rock) => {
          const isSelected = rock.id === selectedRockId;
          const E = rock.properties.youngs_modulus.value / 1e9;
          const nu = rock.properties.poissons_ratio.value;
          const kMd = permeabilityToMillidarcy(rock.properties.permeability.value);
          const alpha = rock.properties.biot_coefficient.value;
          const phi = rock.properties.porosity.value * 100;

          return (
            <button
              key={rock.id}
              onClick={() => onSelect(rock.id)}
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                padding: '16px',
                backgroundColor: isSelected ? 'var(--accent-subtle)' : 'var(--bg-surface)',
                border: `1px solid ${isSelected ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                borderRadius: '8px',
                cursor: 'pointer',
                textAlign: 'left',
                transition: 'border-color 200ms ease',
              }}
              onMouseEnter={(e) => {
                if (!isSelected) {
                  (e.currentTarget as HTMLElement).style.borderColor = 'var(--border-default)';
                }
              }}
              onMouseLeave={(e) => {
                if (!isSelected) {
                  (e.currentTarget as HTMLElement).style.borderColor = 'var(--border-subtle)';
                }
              }}
            >
              {/* Selected checkmark */}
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

              {/* Header: color dot + name */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div
                  style={{
                    width: '16px',
                    height: '16px',
                    borderRadius: '50%',
                    backgroundColor: rock.color_hex,
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: '14px',
                    fontWeight: 500,
                    color: 'var(--text-primary)',
                  }}
                >
                  {rock.name}
                </span>
              </div>

              {/* Category badge */}
              <span
                style={{
                  fontSize: '11px',
                  textTransform: 'uppercase',
                  color: 'var(--text-tertiary)',
                  letterSpacing: '0.5px',
                }}
              >
                {rock.category}
              </span>

              {/* Description */}
              <p
                style={{
                  fontSize: '13px',
                  color: 'var(--text-tertiary)',
                  margin: 0,
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  lineHeight: '1.4',
                }}
              >
                {rock.description}
              </p>

              {/* Key properties row */}
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '6px 10px',
                  fontFamily: 'var(--font-mono, monospace)',
                  fontSize: '11px',
                  color: 'var(--text-secondary)',
                }}
              >
                <span>E {formatValue(E)} GPa</span>
                <span>&nu; {nu.toFixed(2)}</span>
                <span>k {formatValue(kMd)} mD</span>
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
                  lineHeight: '1.3',
                }}
              >
                {rock.geological_context}
              </p>
            </button>
          );
        })}
      </div>

      {filteredRocks.length === 0 && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '8px',
            padding: '24px',
            color: 'var(--text-tertiary)',
            fontSize: '13px',
          }}
        >
          <Layers size={24} />
          <span>No rocks found</span>
        </div>
      )}
    </div>
  );
}

export default RockSelector;
