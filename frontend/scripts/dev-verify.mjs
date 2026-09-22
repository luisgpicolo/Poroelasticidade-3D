/**
 * Sobe um `next dev` ISOLADO para a verificacao visual — ou, com `build`, roda
 * um `next build` no mesmo diretorio isolado.
 *
 * Existe porque um segundo `next dev` (ou um `next build`) sobre o mesmo
 * `.next` corrompe o cache webpack do outro. O `next.config.ts` le
 * `PORO_BUILD_DIR`; aqui a variavel e definida antes de subir o processo, de
 * forma portatil — sem `cross-env`, sem dependencia nova, sem sintaxe de shell
 * que so vale num sistema operacional.
 *
 * Uso:
 *   node scripts/dev-verify.mjs [porta]   # next dev isolado (padrao 3300)
 *   node scripts/dev-verify.mjs build     # next build isolado
 *
 * Porta 3300 de proposito: a 3100 e do dono do projeto.
 *
 * Qualquer execucao com `PORO_BUILD_DIR` REESCREVE `next-env.d.ts` e
 * `tsconfig.json`, que sao versionados; por isso tudo aqui passa por
 * `preserve-generated.mjs`, que guarda os dois e os devolve na saida. Rodar
 * `next build` com a variavel NA MAO, fora deste script, continua sujando a
 * arvore — use este caminho.
 */
import { spawn } from "node:child_process";
import { healFromHead, preserveGenerated } from "./preserve-generated.mjs";

const FRONTEND_DIR = new URL("../", import.meta.url);
const BUILD_DIR = ".next-verify";

const arg = process.argv[2];
const isBuild = arg === "build";
const port = isBuild ? null : (arg ?? "3300");

healFromHead(FRONTEND_DIR);
const { restore } = preserveGenerated(FRONTEND_DIR);

const args = isBuild ? ["next", "build"] : ["next", "dev", "-p", port];
const filho = spawn("npx", args, {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, PORO_BUILD_DIR: BUILD_DIR },
});

for (const sinal of ["SIGINT", "SIGTERM"]) {
  process.on(sinal, () => { restore(); filho.kill(sinal); process.exit(0); });
}
process.on("exit", restore);
filho.on("exit", (code) => { restore(); process.exit(code ?? 0); });
