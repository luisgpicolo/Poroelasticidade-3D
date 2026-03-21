import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Build will still fail on type errors in page/layout/route files,
    // but won't fail on unused component type issues
    ignoreBuildErrors: false,
  },
};

export default nextConfig;
