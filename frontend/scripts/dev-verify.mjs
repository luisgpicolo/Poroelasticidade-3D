/**
 * Sobe um `next dev` ISOLADO para a verificacao visual.
 *
 * Existe porque um segundo `next dev` (ou um `next build`) sobre o mesmo
 * `.next` corrompe o cache webpack do outro. O `next.config.ts` le
 * `PORO_BUILD_DIR`; aqui a variavel e definida antes de subir o servidor, de
 * forma portatil — sem `cross-env`, sem dependencia nova, sem sintaxe de shell
 * que so vale num sistema operacional.
 *
 * Porta 3300 de proposito: a 3100 e do dono do projeto.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const port = process.argv[2] ?? "3300";
const ENV_DTS = new URL("../next-env.d.ts", import.meta.url);

/* O `next dev` REESCREVE `next-env.d.ts` com o distDir em uso. Como aqui o
   distDir e outro, o arquivo — que e versionado — passa a apontar para
   `./.next-verify/types/routes.d.ts`, um diretorio que nao existe na maquina
   de mais ninguem. Guarda o conteudo original e devolve na saida, para que a
   verificacao nao suje o repositorio. */
const original = existsSync(ENV_DTS) ? readFileSync(ENV_DTS, "utf8") : null;
const restaurar = () => {
  if (original !== null && readFileSync(ENV_DTS, "utf8") !== original) {
    writeFileSync(ENV_DTS, original);
  }
};

const filho = spawn("npx", ["next", "dev", "-p", port], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, PORO_BUILD_DIR: ".next-verify" },
});

for (const sinal of ["SIGINT", "SIGTERM"]) {
  process.on(sinal, () => { restaurar(); filho.kill(sinal); process.exit(0); });
}
process.on("exit", restaurar);
filho.on("exit", (code) => { restaurar(); process.exit(code ?? 0); });
