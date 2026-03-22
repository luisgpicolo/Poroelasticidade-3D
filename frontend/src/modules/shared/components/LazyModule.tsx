/**
 * LazyModule — wraps React.lazy() + Suspense + ErrorBoundary for micro-frontend modules.
 * Each heavy module (Visualization, Analytics) loads on demand with loading skeletons.
 */
'use client';

import React, { Suspense, lazy, type ComponentType } from 'react';
import { ModuleErrorBoundary } from './ModuleErrorBoundary';
import { ModuleSkeleton } from './ModuleSkeleton';

interface LazyModuleProps<P> {
  /** Module name for error/loading display */
  moduleName: string;
  /** Lazy import factory */
  factory: () => Promise<{ default: ComponentType<P> }>;
  /** Props to pass through to the loaded component */
  props: P;
  /** Minimum height for the loading skeleton */
  minHeight?: number;
  /** Custom fallback component */
  fallback?: React.ReactNode;
}

/**
 * Generic lazy module loader with error boundary and suspense.
 *
 * @example
 * <LazyModule
 *   moduleName="Visualization"
 *   factory={() => import('@/modules/visualization-3d/components/VtkViewer')}
 *   props={{ simulationId: 'abc' }}
 * />
 */
export function LazyModule<P extends Record<string, unknown>>({
  moduleName,
  factory,
  props,
  minHeight,
  fallback,
}: LazyModuleProps<P>) {
  const LazyComponent = React.useMemo(() => lazy(factory), [factory]);

  return (
    <ModuleErrorBoundary moduleName={moduleName}>
      <Suspense
        fallback={
          fallback ?? <ModuleSkeleton moduleName={moduleName} minHeight={minHeight} />
        }
      >
        <LazyComponent {...(props as any)} />
      </Suspense>
    </ModuleErrorBoundary>
  );
}

/**
 * Create a lazy-loadable module component with built-in error boundary and suspense.
 *
 * @example
 * const LazyVisualization = createLazyModule(
 *   'Visualization',
 *   () => import('@/modules/visualization-3d/components/VtkViewer')
 * );
 *
 * // Usage:
 * <LazyVisualization simulationId="abc" />
 */
export function createLazyModule<P extends Record<string, unknown>>(
  moduleName: string,
  factory: () => Promise<{ default: ComponentType<P> }>,
  options?: { minHeight?: number },
) {
  const LazyComponent = lazy(factory);

  function ModuleWrapper(props: P) {
    return (
      <ModuleErrorBoundary moduleName={moduleName}>
        <Suspense
          fallback={<ModuleSkeleton moduleName={moduleName} minHeight={options?.minHeight} />}
        >
          <LazyComponent {...(props as any)} />
        </Suspense>
      </ModuleErrorBoundary>
    );
  }

  ModuleWrapper.displayName = `LazyModule(${moduleName})`;
  return ModuleWrapper;
}

export default LazyModule;
