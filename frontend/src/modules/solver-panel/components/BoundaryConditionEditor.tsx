/**
 * BoundaryConditionEditor — visual boundary condition configuration.
 * Placeholder that delegates to PropertiesPanel for now.
 */
'use client';

import React from 'react';
import type { BoundaryCondition } from '../types';

export interface BoundaryConditionEditorProps {
  conditions: BoundaryCondition[];
  onChange: (conditions: BoundaryCondition[]) => void;
}

export function BoundaryConditionEditor({ conditions, onChange }: BoundaryConditionEditorProps) {
  return (
    <div
      style={{
        padding: '16px',
        background: 'var(--bg-surface)',
        borderRadius: 8,
        border: '1px solid var(--border-subtle)',
      }}
    >
      <div
        style={{
          fontSize: 13,
          fontWeight: 600,
          color: 'var(--text-primary)',
          marginBottom: 12,
        }}
      >
        Boundary Conditions
      </div>
      {conditions.length === 0 ? (
        <div
          style={{
            fontSize: 12,
            color: 'var(--text-tertiary)',
            fontStyle: 'italic',
          }}
        >
          No boundary conditions defined.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {conditions.map((bc, i) => (
            <div
              key={i}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '8px 12px',
                background: 'var(--bg-elevated)',
                borderRadius: 6,
                fontSize: 12,
              }}
            >
              <span
                style={{
                  fontWeight: 500,
                  color: 'var(--text-primary)',
                  textTransform: 'capitalize',
                }}
              >
                {bc.type}
              </span>
              <span style={{ color: 'var(--text-tertiary)' }}>
                Face: {bc.face}
              </span>
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--text-secondary)',
                  marginLeft: 'auto',
                }}
              >
                {Array.isArray(bc.value) ? bc.value.join(', ') : bc.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default BoundaryConditionEditor;
