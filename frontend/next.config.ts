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
  /* Diretorio de saida por variavel de ambiente, com `.next` de padrao.
     Um `next dev` e um `next build` que compartilham `.next` se corrompem: o
     build morre com "Cannot find module './NNNN.js'" vindo do webpack-runtime,
     e o sintoma nao aponta para a causa. Medido com controle na Task 19 —
     mesma fonte, mesmo minuto, so mudando o diretorio: `.next` = EXIT 1,
     isolado = EXIT 0. E um `distDir` FIXO nao resolve, porque o proprio dev
     server passa a adotar o diretorio novo; so a forma condicional separa os
     dois. Usado por `npm run dev:verify`.

     ATENCAO: qualquer execucao com `PORO_BUILD_DIR` REESCREVE dois arquivos
     VERSIONADOS — `next-env.d.ts` (a referencia `<distDir>/types/routes.d.ts`,
     que o Next grava sempre; nao ha opcao que a desligue) e o `tsconfig.json`.
     Por isso nao defina a variavel a mao: use `node scripts/dev-verify.mjs`
     (dev) ou `node scripts/dev-verify.mjs build`, que passam pela guarda de
     `scripts/preserve-generated.mjs` e devolvem os dois arquivos na saida. */
  distDir: process.env.PORO_BUILD_DIR ?? '.next',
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
