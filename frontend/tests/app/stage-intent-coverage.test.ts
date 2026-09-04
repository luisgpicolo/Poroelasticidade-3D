import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Toda rota tem de declarar a própria intenção de palco.
 *
 * O `<Canvas>` do palco vive no layout raiz e nunca desmonta, e a intenção
 * (`specimen` / `hud` / `surface`) fica numa store global. Logo uma rota que
 * NÃO chama `useStageIntent` não nasce num estado neutro: ela **herda** a
 * intenção da rota anterior, e a tela muda de comportamento conforme o caminho
 * que o usuário percorreu para chegar nela.
 *
 * Isso não é teórico. O contrato do ponteiro (ver `mode-surface.tsx`) deriva de
 * `specimen`: chegando de `/simulations/[id]`, uma rota sem declaração herda
 * `transparent` + `current` e **nasce sem ponteiro** — todo botão dela morto.
 * A rota inicial já perdeu giro, rolagem e acordeões exatamente por uma
 * variação disso, e o defeito passou por revisão porque só uma das duas rotas
 * transparentes tinha sido testada.
 *
 * Este teste é estático de propósito: renderizar cada rota exigiria mock de
 * API, de router e de WebGL, e ainda assim não pegaria a rota nova que alguém
 * acrescentar amanhã. O que precisa ser garantido é a presença da declaração.
 */

const APP_DIR = join(__dirname, "..", "..", "src", "app");

/** Arquivos que o Next trata como tela e que, portanto, precisam declarar. */
const SCREEN_FILES = new Set(["page.tsx", "not-found.tsx", "error.tsx"]);

function collectScreens(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      // `api/` são route handlers, não telas.
      if (entry !== "api") collectScreens(full, found);
    } else if (SCREEN_FILES.has(entry)) {
      found.push(full);
    }
  }
  return found;
}

describe("cobertura de useStageIntent", () => {
  const screens = collectScreens(APP_DIR);

  it("encontra as telas do app (controle: se este número for 0, a varredura quebrou)", () => {
    // Sem este caso, uma varredura que não acha arquivo nenhum passaria no
    // teste seguinte por vacuidade — `[].every()` é `true`.
    expect(screens.length).toBeGreaterThanOrEqual(13);
  });

  it("toda tela declara a própria intenção de palco", () => {
    // Procura a CHAMADA, não a string: `includes("useStageIntent")` casaria com
    // a linha de `import` e daria verde numa tela que importa o hook e esquece
    // de chamá-lo. Medido — a primeira versão deste teste passava com a chamada
    // removida, e só o caso de controle abaixo revelou isso.
    const CHAMADA = /^[^\S\n]*useStageIntent\s*\(/m;

    const semDeclarar = screens
      .filter((f) => !CHAMADA.test(readFileSync(f, "utf8")))
      .map((f) => relative(APP_DIR, f).replace(/\\/g, "/"));

    expect(semDeclarar).toEqual([]);
  });

  it("controle: a regra detecta a chamada ausente mesmo com o import presente", () => {
    // Sem este caso, o teste acima pode deixar de morder e ninguém percebe.
    const CHAMADA = /^[^\S\n]*useStageIntent\s*\(/m;
    const soImport = `import { useStageIntent } from "@/hooks/use-stage-intent";
export default function Tela() {
  return null;
}`;
    const comChamada = `import { useStageIntent } from "@/hooks/use-stage-intent";
export default function Tela() {
  useStageIntent({ specimen: "none", hud: "none", surface: "glass-full" });
  return null;
}`;
    expect(CHAMADA.test(soImport)).toBe(false);
    expect(CHAMADA.test(comChamada)).toBe(true);
  });
});
