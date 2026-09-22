import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  GENERATED_TRACKED_FILES,
  preserveGenerated,
} from "../../scripts/preserve-generated.mjs";

/**
 * BE-S-19 — um build com `PORO_BUILD_DIR` reescreve `next-env.d.ts` e
 * `tsconfig.json`, que são versionados: a referência
 * `<distDir>/types/routes.d.ts` passa a apontar para um diretório que não
 * existe na máquina de mais ninguém. O Next escreve essa linha sempre (não há
 * opção que a desligue), então a proteção é guardar e devolver os dois. Este
 * teste prende a guarda, não o Next.
 */

const dirs: string[] = [];

function scratchFrontend(contents: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "poro3d-preserve-"));
  dirs.push(dir);
  for (const [name, body] of Object.entries(contents)) {
    writeFileSync(path.join(dir, name), body);
  }
  // O helper resolve os alvos contra uma URL de diretório (precisa da barra).
  return { dir, url: pathToFileURL(dir + path.sep) };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("preserve-generated", () => {
  it("cobre exatamente os arquivos versionados que o Next regrava", () => {
    expect(GENERATED_TRACKED_FILES).toEqual(["next-env.d.ts", "tsconfig.json"]);
  });

  it("devolve o conteúdo original depois de uma execução que o reescreveu", () => {
    const original = '/// <reference path="./.next/types/routes.d.ts" />\n';
    const tsconfig = '{\n  "compilerOptions": {}\n}\n';
    const { dir, url } = scratchFrontend({
      "next-env.d.ts": original,
      "tsconfig.json": tsconfig,
    });

    const { restore, files } = preserveGenerated(url);
    expect(files).toHaveLength(2);

    // É isto que o `next build` com PORO_BUILD_DIR=.next-audit faz.
    writeFileSync(
      path.join(dir, "next-env.d.ts"),
      '/// <reference path="./.next-audit/types/routes.d.ts" />\n',
    );
    writeFileSync(path.join(dir, "tsconfig.json"), '{"compilerOptions":{}}');

    restore();

    expect(readFileSync(path.join(dir, "next-env.d.ts"), "utf8")).toBe(original);
    expect(readFileSync(path.join(dir, "tsconfig.json"), "utf8")).toBe(tsconfig);
  });

  it("restaurar duas vezes é inofensivo — roda em handler de saída", () => {
    const original = "a\n";
    const { dir, url } = scratchFrontend({ "next-env.d.ts": original });
    const { restore } = preserveGenerated(url);
    writeFileSync(path.join(dir, "next-env.d.ts"), "b\n");
    restore();
    restore();
    expect(readFileSync(path.join(dir, "next-env.d.ts"), "utf8")).toBe(original);
  });

  it("não cria um arquivo que não existia antes da execução", () => {
    const { dir, url } = scratchFrontend({ "next-env.d.ts": "a\n" });
    const { restore, files } = preserveGenerated(url);
    // tsconfig.json não existia: não entra na lista e não é fabricado.
    expect(files.map((f) => path.basename(f))).toEqual(["next-env.d.ts"]);
    restore();
    expect(existsSync(path.join(dir, "tsconfig.json"))).toBe(false);
  });
});
