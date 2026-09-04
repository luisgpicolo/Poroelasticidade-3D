import type { NextConfig } from "next";

/**
 * Configuração do Next.js.
 *
 * A árvore `src/modules/**` — a tentativa de micro-frontends com Module
 * Federation — foi removida na Task 19 da Sala de Controle: era uma segunda
 * implementação paralela, sem nenhum consumidor vivo. Com ela saíram o alias
 * `@modules` e o bloco comentado do `NextFederationPlugin`, que expunha
 * caminhos (`./src/modules/*`) que não existem mais. Sobra do `webpack()` só
 * o que ainda tem função: o `fallback` que impede o bundle de navegador de
 * tentar resolver módulos de Node.
 */
const nextConfig: NextConfig = {
  output: 'standalone',
  eslint: {
    ignoreDuringBuilds: false,
  },
  typescript: {
    // Build will still fail on type errors in page/layout/route files,
    // but won't fail on unused component type issues
    ignoreBuildErrors: false,
  },

  webpack: (config, { isServer }) => {
    // Ensure browser builds don't try to resolve Node.js modules
    if (!isServer) {
      config.resolve = config.resolve || {};
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
      };
    }

    return config;
  },
};

export default nextConfig;
