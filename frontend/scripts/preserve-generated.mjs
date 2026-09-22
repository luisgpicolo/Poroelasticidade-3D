/**
 * Guarda e devolve os arquivos VERSIONADOS que o Next REESCREVE ao rodar.
 *
 * `next dev` e `next build` regravam dois arquivos que estao no git:
 *   - `next-env.d.ts`, cuja referencia `<distDir>/types/routes.d.ts` segue o
 *     `distDir` em uso (ver `writeAppTypeDeclarations` do Next: a linha e
 *     escrita sempre, nao ha opcao que a desligue);
 *   - `tsconfig.json`, que o Next reformata e onde injeta os tipos gerados.
 *
 * Com o `distDir` padrao isso e inofensivo. Com `PORO_BUILD_DIR` apontando
 * para outro diretorio — que e como este projeto isola uma verificacao do
 * `next dev` do dono — os dois passam a apontar para um caminho que nao existe
 * na maquina de mais ninguem, e a arvore fica suja. Este modulo e o unico
 * lugar que resolve isso, para que qualquer ferramenta que mexa no `distDir`
 * use a mesma protecao.
 */
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

/** Os dois arquivos versionados que o Next regrava, relativos a `frontend/`. */
export const GENERATED_TRACKED_FILES = ["next-env.d.ts", "tsconfig.json"];

/**
 * Cura o estrago de uma execucao anterior morta a forca (SIGKILL nao da chance
 * de restaurar): se algum alvo difere do HEAD, volta ao HEAD. So toca nos
 * caminhos informados, nunca em outro arquivo da arvore.
 *
 * @param {URL} frontendDir  pasta `frontend/` do repositorio
 * @param {(message: string) => void} [log]
 */
export function healFromHead(frontendDir, log = console.error) {
  const repoRoot = new URL("..", frontendDir);
  for (const rel of GENERATED_TRACKED_FILES) {
    const tracked = `frontend/${rel}`;
    const diff = spawnSync("git", ["diff", "--quiet", "--", tracked], {
      cwd: repoRoot, stdio: "ignore",
    });
    if (diff.status === 1) {
      spawnSync("git", ["checkout", "--", tracked], { cwd: repoRoot, stdio: "ignore" });
      log(`[preserve-generated] ${rel} estava sujo de uma execucao anterior; restaurado do HEAD.`);
    }
  }
}

/**
 * Le o conteudo atual dos alvos e devolve `restore()`, que os reescreve como
 * estavam. `restore()` e sincrono de proposito: precisa funcionar dentro de um
 * handler de `process.on("exit")`, e e idempotente — chamar duas vezes nao faz
 * diferenca.
 *
 * @param {URL} frontendDir  pasta `frontend/` do repositorio
 * @param {string[]} [files] nomes relativos a `frontendDir`
 * @returns {{ restore: () => void, files: string[] }}
 */
export function preserveGenerated(frontendDir, files = GENERATED_TRACKED_FILES) {
  const targets = files.map((rel) => new URL(rel, frontendDir));
  const originals = new Map(
    targets.filter((url) => existsSync(url)).map((url) => [url, readFileSync(url, "utf8")]),
  );

  const restore = () => {
    for (const [url, content] of originals) {
      try {
        if (readFileSync(url, "utf8") !== content) writeFileSync(url, content);
      } catch {
        /* arquivo sumiu entre a leitura e a escrita: nada a restaurar */
      }
    }
  };

  return { restore, files: [...originals.keys()].map((url) => fileURLToPath(url)) };
}
