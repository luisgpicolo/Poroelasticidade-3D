import type { NextConfig } from "next";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const nextConfig: NextConfig = {
  output: "standalone",

  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"}/api/:path*`,
      },
    ];
  },

  webpack(config, { isServer }) {
    // VTK.js requires shader files to be loaded as raw strings
    config.module.rules.push({
      test: /\.glsl$/i,
      type: "asset/source",
    });

    // Three.js / @react-three optimization — avoid duplicate instances
    if (!isServer) {
      config.resolve.alias = {
        ...config.resolve.alias,
        three: require.resolve("three"),
      };
    }

    return config;
  },
};

export default nextConfig;
