import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const css = readFileSync(
  path.resolve(__dirname, "../../src/app/globals.css"),
  "utf8",
);

/** A §9 do `globals.css`, isolada — as asserções de movimento só valem se
 *  olharem o material, não o resto da folha. */
const material = css.slice(
  // Do `/*` que ABRE o cabeçalho da seção, não do título dentro dele: cortar
  // no meio do comentário deixa um `*/` órfão e o removedor de comentários
  // abaixo passa direto pela prosa inteira.
  css.lastIndexOf("/*", css.indexOf("9. Liquid Glass")),
);

/** As MESMAS regras sem comentário. A §9 explica por que a camada leve não
 *  abre `backdrop-filter`, então a palavra aparece na prosa; um teste que
 *  olhasse o texto cru puniria a explicação, que é o oposto do que ele existe
 *  para proteger (mesmo raciocínio do `stripComments` em `debt-report.mjs`). */
const regras = material.replace(/\/\*[\s\S]*?\*\//g, "");

describe("Liquid Glass — o material único (globals.css §9)", () => {
  it("declara os tokens do material", () => {
    for (const token of [
      "--liquid-x",
      "--liquid-y",
      "--liquid-spec",
      "--liquid-edge",
      "--liquid-tint",
      "--liquid-halo-target",
      "--liquid-halo-surface",
    ]) {
      expect(css).toContain(`${token}:`);
    }
  });

  it("tem as duas camadas: leve sem `backdrop-filter` próprio, forte com o chão de vidro", () => {
    // A camada forte compartilha a regra de `.glass` — mesmo desfoque, mesmo
    // fundo, mesma borda. É o que garante "um material só" em vez de dois.
    expect(css).toMatch(/\.glass,\s*\n\[data-liquid="surface"\]\s*\{/);
    // E a camada leve não abre desfoque nenhum: é o que permite marcá-la em
    // cada alvo pequeno sem cobrar o compositor por trás do campo 3D.
    expect(regras).not.toMatch(/backdrop-filter/);
  });

  it("move o realce por `transform`, e o faz entrar/sair por `opacity`", () => {
    expect(regras).toMatch(
      /transform:\s*translate3d\(\s*calc\(var\(--liquid-x\) - 50%\)/,
    );
    expect(regras).toMatch(/opacity:\s*0;/);
  });

  it("nunca anima propriedade de layout, de pintura ou de fundo", () => {
    // A regra do DESIGN.md §6.5 escrita como teste: o que pode aparecer numa
    // lista de `transition-property` do material é só o conjunto abaixo.
    const listas = [...regras.matchAll(/transition(?:-property)?:\s*([^;]+);/g)]
      .map((m) => m[1])
      .join(", ");
    for (const proibida of [
      "background-position",
      "filter",
      "width",
      "height",
      "clip-path",
      "left",
      "top",
    ]) {
      expect(listas).not.toContain(proibida);
    }
  });

  it("cede ao toque por `translate`, não por `transform` — senão animação de entrada mata a elasticidade", () => {
    // `animate-[slide-up_400ms_ease_both]` continua aplicando
    // `transform: translateY(0)` depois de terminar (fill both), e declaração
    // de animação vence declaração de autor. Em `transform`, o hover não
    // acontecia nesses alvos — em silêncio.
    expect(regras).toMatch(/\[data-liquid\]:hover\s*\{\s*translate:\s*0 -1px;/);
    expect(regras).toMatch(/\[data-liquid\]:active\s*\{\s*translate:\s*0 1px;/);
    expect(regras).toMatch(/transition-property:\s*translate,/);
  });

  it("mantém o material sob `prefers-reduced-motion`, sem perseguir o cursor", () => {
    const reduzido = regras.slice(
      regras.lastIndexOf("@media (prefers-reduced-motion: reduce)"),
    );
    expect(reduzido).toMatch(/\[data-liquid\]::after\s*\{\s*transform:\s*none;/);
    expect(reduzido).toMatch(/translate:\s*none;/);
    // O material continua existindo: nada aqui apaga borda, véu ou vidro.
    expect(reduzido).not.toMatch(/display:\s*none|content:\s*none/);
  });

  it("não come o anel de foco: o realce responde a `:focus-visible` e o traço do anel nunca é redefinido", () => {
    expect(regras).toMatch(/\[data-liquid\]:focus-visible::after/);
    expect(regras).toMatch(/\[data-liquid\]:focus-visible::before/);
    // O material nunca redesenha nem apaga o anel — só o desloca para dentro
    // (regra abaixo). `outline: none` aqui seria a regressão clássica.
    expect(regras).not.toMatch(/outline:\s/);
  });

  it("vira o anel de foco de descendente para dentro, senão o recorte do material o come", () => {
    // Medido em `/simulations`: 9 botões de 36px dentro de linhas de 44px —
    // 4px de folga contra os 4px que o anel global ocupa para fora.
    expect(regras).toMatch(
      /\[data-liquid\] :focus-visible\s*\{\s*outline-offset:\s*-2px;/,
    );
    // Combinador de DESCENDENTE: o anel do próprio hospedeiro segue para fora,
    // porque `outline` não é recortado pelo `overflow` do próprio elemento.
    expect(regras).not.toMatch(/\[data-liquid\]:focus-visible\s*\{\s*outline-offset/);
  });

  it("não reintroduz cor proibida", () => {
    expect(regras).not.toMatch(/#(6366f1|5b5bd6|3e63dd|8b5cf6|8b8bf5|3b82f6)\b/i);
    expect(regras).not.toMatch(
      /rgba?\(\s*(?:99\s*,\s*102\s*,\s*241|91\s*,\s*91\s*,\s*214|62\s*,\s*99\s*,\s*221|139\s*,\s*92\s*,\s*246|139\s*,\s*139\s*,\s*245|59\s*,\s*130\s*,\s*246)\s*[,)]/i,
    );
  });

  it("removeu `.card-interactive` — dois materiais de hover é o defeito que o §9 conserta", () => {
    expect(css).not.toMatch(/^\.card-interactive\s*\{/m);
  });
});
