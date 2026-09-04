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
/* O `next dev` REESCREVE dois arquivos VERSIONADOS com o distDir em uso:
   `next-env.d.ts` (a referencia para `<distDir>/types/routes.d.ts`) e
   `tsconfig.json` (reformata e injeta os tipos gerados sob o distDir no
   campo `include`).
   Como aqui o distDir e outro, os dois passam a apontar para `.next-verify/`,
   que nao existe na maquina de mais ninguem. Guarda os dois e devolve na
   saida, para que a verificacao nao suje o repositorio.

   A primeira versao deste script guardava so o `next-env.d.ts`; o
   `tsconfig.json` ficou sujo na arvore e foi encontrado por outro agente. */
const ALVOS = ["../next-env.d.ts", "../tsconfig.json"].map(
  (rel) => new URL(rel, import.meta.url),
);

const originais = new Map(
  ALVOS.filter((u) => existsSync(u)).map((u) => [u, readFileSync(u, "utf8")]),
);

const restaurar = () => {
  for (const [url, conteudo] of originais) {
    try {
      if (readFileSync(url, "utf8") !== conteudo) writeFileSync(url, conteudo);
    } catch {
      /* arquivo sumiu entre a leitura e a escrita: nada a restaurar */
    }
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
