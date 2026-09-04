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
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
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

/* Cura o estrago de uma execucao anterior morta a forca (SIGKILL nao da chance
   de restaurar): se algum dos dois arquivos difere do HEAD ao INICIAR, volta
   ao HEAD antes de subir. Aconteceu duas vezes nesta onda; um revisor teve
   de restaurar a mao. So mexe nos dois alvos, nunca em outro caminho. */
for (const u of ALVOS) {
  const rel = fileURLToPath(u).replace(/\\/g, "/").split("/frontend/").pop();
  const r = spawnSync("git", ["diff", "--quiet", "--", `frontend/${rel}`], {
    cwd: new URL("../..", import.meta.url), stdio: "ignore",
  });
  if (r.status === 1) {
    spawnSync("git", ["checkout", "--", `frontend/${rel}`], {
      cwd: new URL("../..", import.meta.url), stdio: "ignore",
    });
    console.error(`[dev-verify] ${rel} estava sujo de uma execucao anterior; restaurado do HEAD.`);
  }
}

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
