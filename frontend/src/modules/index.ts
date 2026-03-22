/**
 * Micro-Frontend Module Registry
 *
 * This file serves as the central entry point for all micro-frontend modules.
 * Each module is independently deployable and communicates via the event bus
 * and Zustand stores.
 *
 * Architecture:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │                        App Shell                               │
 * │  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │
 * │  │  Simulation   │  │ Visualization│  │  Analytics Dashboard │  │
 * │  │  Management   │  │     3D       │  │                      │  │
 * │  │              │  │              │  │  - Sensitivity Chart  │  │
 * │  │ - List       │  │ - VtkViewer  │  │  - Optimization      │  │
 * │  │ - Card       │  │ - ThreeView  │  │  - TimeSeries        │  │
 * │  │ - Creator    │  │ - Probe      │  │                      │  │
 * │  └──────┬───────┘  └──────┬───────┘  └──────────┬───────────┘  │
 * │         │                 │                     │              │
 * │  ┌──────┴─────────────────┴─────────────────────┴──────────┐   │
 * │  │              Event Bus + Zustand Stores                 │   │
 * │  └────────────────────────────────────────────────────────┘    │
 * │                                                               │
 * │  ┌──────────────┐  ┌──────────────────────────────────────┐   │
 * │  │ Solver Panel │  │           Shared Module              │   │
 * │  │              │  │  - Components (Button, Badge, etc.)  │   │
 * │  │ - Config     │  │  - Hooks (useWebSocket, useEvent)    │   │
 * │  │ - Parameters │  │  - Lib (apiClient, utils)            │   │
 * │  │ - Boundary   │  │  - Types                             │   │
 * │  └──────────────┘  └──────────────────────────────────────┘   │
 * └─────────────────────────────────────────────────────────────────┘
 */

// Module namespaces — import specific modules by name
export * as SimulationManagement from './simulation-management';
export * as Visualization3D from './visualization-3d';
export * as AnalyticsDashboard from './analytics-dashboard';
export * as SolverPanel from './solver-panel';
export * as Shared from './shared';
