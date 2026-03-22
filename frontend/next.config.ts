import type { NextConfig } from "next";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Next.js configuration with Module Federation support.
 *
 * Module Federation enables each micro-frontend module to be independently
 * deployable while sharing common dependencies (React, Zustand, Three.js).
 *
 * Current setup uses local modules. When scaling to true remote micro-frontends,
 * enable the @module-federation/nextjs-mf plugin below.
 */
const nextConfig: NextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Build will still fail on type errors in page/layout/route files,
    // but won't fail on unused component type issues
    ignoreBuildErrors: false,
  },

  // Module Federation configuration
  // When using remote micro-frontends, install @module-federation/nextjs-mf
  // and uncomment the webpack configuration below.
  webpack: (config, { isServer }) => {
    // Module aliases for micro-frontend modules
    config.resolve = config.resolve || {};
    config.resolve.alias = {
      ...config.resolve.alias,
      '@modules': path.resolve(__dirname, 'src/modules'),
    };

    // VTK.js compatibility: handle .glsl shader imports and worker files
    config.module = config.module || {};
    config.module.rules = config.module.rules || [];
    config.module.rules.push({
      test: /\.glsl$/i,
      loader: 'raw-loader',
    });

    // Ensure vtk.js ESM modules resolve correctly
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
      };
    }

    // -----------------------------------------------------------------
    // Module Federation Plugin (uncomment when deploying as remotes)
    // -----------------------------------------------------------------
    // const { NextFederationPlugin } = require('@module-federation/nextjs-mf');
    //
    // config.plugins.push(
    //   new NextFederationPlugin({
    //     name: 'poroelasticidade3d',
    //     filename: 'static/chunks/remoteEntry.js',
    //     exposes: {
    //       './SimulationManagement': './src/modules/simulation-management/index.ts',
    //       './Visualization3D': './src/modules/visualization-3d/index.ts',
    //       './AnalyticsDashboard': './src/modules/analytics-dashboard/index.ts',
    //       './SolverPanel': './src/modules/solver-panel/index.ts',
    //       './Shared': './src/modules/shared/index.ts',
    //     },
    //     remotes: {
    //       // Add remote module URLs here when deploying independently
    //       // visualization: 'visualization@http://localhost:3001/static/chunks/remoteEntry.js',
    //       // analytics: 'analytics@http://localhost:3002/static/chunks/remoteEntry.js',
    //     },
    //     shared: {
    //       react: { singleton: true, eager: true, requiredVersion: '^19.1.0' },
    //       'react-dom': { singleton: true, eager: true, requiredVersion: '^19.1.0' },
    //       zustand: { singleton: true, eager: true, requiredVersion: '^5.0.0' },
    //       three: { singleton: true, eager: false, requiredVersion: '^0.175.0' },
    //       '@react-three/fiber': { singleton: true, eager: false },
    //       '@react-three/drei': { singleton: true, eager: false },
    //       '@tanstack/react-query': { singleton: true, eager: true },
    //       recharts: { singleton: true, eager: false },
    //     },
    //   })
    // );

    return config;
  },
};

export default nextConfig;
