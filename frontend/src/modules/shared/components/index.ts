/**
 * Shared UI components — re-exported from the original component paths
 * plus new micro-frontend infrastructure components.
 */

// Original components
export { Button } from '@/components/ui/button';
export type { ButtonProps, ButtonVariant, ButtonSize } from '@/components/ui/button';

export { StatusBadge } from '@/components/status-badge';
export type { StatusBadgeProps } from '@/components/status-badge';

export { CommandPalette, useCommandPalette } from '@/components/command-palette';

// Layout components
export { AppShell } from '@/components/layout/app-shell';
export { Sidebar } from '@/components/layout/sidebar';
export { Header } from '@/components/layout/header';
export { Footer } from '@/components/layout/footer';

// Micro-frontend infrastructure
export { ModuleErrorBoundary } from './ModuleErrorBoundary';
export { ModuleSkeleton } from './ModuleSkeleton';
export type { ModuleSkeletonProps } from './ModuleSkeleton';
export { LazyModule, createLazyModule } from './LazyModule';
export { ResizableLayout } from './ResizableLayout';
export type { LayoutPreset, LayoutSlots, ResizableLayoutProps } from './ResizableLayout';
