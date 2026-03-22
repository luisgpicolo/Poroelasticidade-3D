/**
 * ModuleSkeleton — loading skeleton for lazy-loaded modules.
 */
'use client';

import React from 'react';

export interface ModuleSkeletonProps {
  /** Module name shown during loading */
  moduleName?: string;
  /** Minimum height */
  minHeight?: number;
}

export function ModuleSkeleton({ moduleName, minHeight = 200 }: ModuleSkeletonProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        minHeight,
        background: 'var(--bg-surface)',
        gap: 12,
      }}
    >
      <div
        style={{
          width: 28,
          height: 28,
          border: '3px solid var(--border-subtle)',
          borderTopColor: 'var(--accent-primary)',
          borderRadius: '50%',
          animation: 'module-spin 0.8s linear infinite',
        }}
      />
      {moduleName && (
        <span
          style={{
            fontSize: 12,
            color: 'var(--text-tertiary)',
            letterSpacing: '0.02em',
          }}
        >
          Loading {moduleName}...
        </span>
      )}
      <style>{`
        @keyframes module-spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}

export default ModuleSkeleton;
