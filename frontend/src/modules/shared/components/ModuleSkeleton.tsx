/**
 * ModuleSkeleton — loading skeleton for lazy-loaded modules.
 */
'use client';

import React from 'react';
import { Spinner } from '@/components/ui/loading';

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
      <Spinner size={28} />
      {moduleName && (
        <span
          style={{
            fontSize: 12,
            color: 'var(--text-tertiary)',
            letterSpacing: '0.02em',
          }}
        >
          Carregando {moduleName}…
        </span>
      )}
    </div>
  );
}

export default ModuleSkeleton;
