/**
 * ResizableLayout — layout system with resizable panels using react-resizable-panels.
 *
 * Module slots: sidebar, main, bottom, right panel.
 * Layout presets: simulation-view, analytics-view, solver-view.
 * Persistent layout preferences in localStorage.
 */
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
} from 'react-resizable-panels';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type LayoutPreset = 'simulation-view' | 'analytics-view' | 'solver-view' | 'dashboard';

export interface LayoutSlots {
  /** Left sidebar content */
  sidebar?: React.ReactNode;
  /** Main center content */
  main: React.ReactNode;
  /** Bottom panel content (e.g., log panel, timeline) */
  bottom?: React.ReactNode;
  /** Right panel content (e.g., properties, charts) */
  rightPanel?: React.ReactNode;
}

export interface ResizableLayoutProps extends LayoutSlots {
  /** Active layout preset */
  preset?: LayoutPreset;
  /** Whether sidebar is visible */
  showSidebar?: boolean;
  /** Whether bottom panel is visible */
  showBottom?: boolean;
  /** Whether right panel is visible */
  showRightPanel?: boolean;
}

// ---------------------------------------------------------------------------
// Storage key
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'poro3d-layout-sizes';

interface LayoutSizes {
  sidebar: number;
  main: number;
  rightPanel: number;
  bottom: number;
}

const DEFAULT_SIZES: Record<LayoutPreset, LayoutSizes> = {
  'simulation-view': { sidebar: 15, main: 55, rightPanel: 30, bottom: 25 },
  'analytics-view': { sidebar: 0, main: 70, rightPanel: 30, bottom: 0 },
  'solver-view': { sidebar: 20, main: 50, rightPanel: 30, bottom: 25 },
  'dashboard': { sidebar: 0, main: 100, rightPanel: 0, bottom: 0 },
};

function loadSizes(preset: LayoutPreset): LayoutSizes {
  if (typeof window === 'undefined') return DEFAULT_SIZES[preset];
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed[preset]) return parsed[preset];
    }
  } catch {
    // ignore
  }
  return DEFAULT_SIZES[preset];
}

function saveSizes(preset: LayoutPreset, sizes: Partial<LayoutSizes>) {
  if (typeof window === 'undefined') return;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const all = stored ? JSON.parse(stored) : {};
    all[preset] = { ...(all[preset] ?? DEFAULT_SIZES[preset]), ...sizes };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Resize handle component
// ---------------------------------------------------------------------------

function ResizeHandle({
  direction = 'horizontal',
}: {
  direction?: 'horizontal' | 'vertical';
}) {
  const [isDragging, setIsDragging] = useState(false);

  const isVertical = direction === 'vertical';

  return (
    <PanelResizeHandle
      onDragging={setIsDragging}
      style={{
        [isVertical ? 'height' : 'width']: 4,
        [isVertical ? 'width' : 'height']: '100%',
        background: isDragging
          ? 'var(--accent-primary)'
          : 'var(--border-subtle)',
        transition: isDragging ? 'none' : 'background 150ms ease',
        cursor: isVertical ? 'row-resize' : 'col-resize',
        flexShrink: 0,
        position: 'relative',
      }}
    >
      {/* Wider hit target */}
      <div
        style={{
          position: 'absolute',
          [isVertical ? 'top' : 'left']: -4,
          [isVertical ? 'bottom' : 'right']: -4,
          [isVertical ? 'left' : 'top']: 0,
          [isVertical ? 'right' : 'bottom']: 0,
          zIndex: 1,
        }}
      />
    </PanelResizeHandle>
  );
}

// ---------------------------------------------------------------------------
// Main layout component
// ---------------------------------------------------------------------------

export function ResizableLayout({
  preset = 'dashboard',
  sidebar,
  main,
  bottom,
  rightPanel,
  showSidebar = !!sidebar,
  showBottom = !!bottom,
  showRightPanel = !!rightPanel,
}: ResizableLayoutProps) {
  const [sizes, setSizes] = useState(() => loadSizes(preset));

  // Update sizes when preset changes
  useEffect(() => {
    setSizes(loadSizes(preset));
  }, [preset]);

  const handleHorizontalLayout = useCallback(
    (newSizes: number[]) => {
      const update: Partial<LayoutSizes> = {};
      let idx = 0;
      if (showSidebar) update.sidebar = newSizes[idx++];
      update.main = newSizes[idx++];
      if (showRightPanel) update.rightPanel = newSizes[idx++];
      saveSizes(preset, update);
    },
    [preset, showSidebar, showRightPanel],
  );

  const handleVerticalLayout = useCallback(
    (newSizes: number[]) => {
      saveSizes(preset, { bottom: newSizes[1] });
    },
    [preset],
  );

  const hasVerticalSplit = showBottom && bottom;

  const mainContent = hasVerticalSplit ? (
    <PanelGroup
      direction="vertical"
      onLayout={handleVerticalLayout}
    >
      <Panel defaultSize={100 - sizes.bottom} minSize={30}>
        {main}
      </Panel>
      <ResizeHandle direction="vertical" />
      <Panel defaultSize={sizes.bottom} minSize={10} maxSize={50}>
        {bottom}
      </Panel>
    </PanelGroup>
  ) : (
    main
  );

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <PanelGroup
        direction="horizontal"
        onLayout={handleHorizontalLayout}
        style={{ flex: 1 }}
      >
        {showSidebar && sidebar && (
          <>
            <Panel
              defaultSize={sizes.sidebar}
              minSize={10}
              maxSize={30}
              collapsible
            >
              {sidebar}
            </Panel>
            <ResizeHandle />
          </>
        )}

        <Panel
          defaultSize={
            showSidebar && showRightPanel
              ? sizes.main
              : showSidebar
                ? 100 - sizes.sidebar
                : showRightPanel
                  ? 100 - sizes.rightPanel
                  : 100
          }
          minSize={30}
        >
          {mainContent}
        </Panel>

        {showRightPanel && rightPanel && (
          <>
            <ResizeHandle />
            <Panel
              defaultSize={sizes.rightPanel}
              minSize={15}
              maxSize={45}
              collapsible
            >
              {rightPanel}
            </Panel>
          </>
        )}
      </PanelGroup>
    </div>
  );
}

export default ResizableLayout;
