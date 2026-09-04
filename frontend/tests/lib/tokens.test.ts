import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const css = readFileSync(
  path.resolve(__dirname, "../../src/app/globals.css"),
  "utf8",
);

const REQUIRED = [
  "--text-display", "--text-data-hero", "--tracking-hud",
  "--glass-bg", "--glass-border", "--glass-blur", "--glass-shadow",
  "--hud-shadow", "--spine-width", "--telemetry-height",
  "--timerail-height", "--stage-min-width",
];

describe("tokens v2", () => {
  it("declara todos os tokens da Sala de Controle", () => {
    for (const t of REQUIRED) expect(css).toContain(t + ":");
  });

  it("não reintroduz cor proibida", () => {
    expect(css).not.toMatch(/#(6366f1|5b5bd6|3e63dd|8b5cf6|8b8bf5|3b82f6)\b/i);
  });

  it("mantém o preto AMOLED verdadeiro", () => {
    expect(css).toMatch(/--bg-base:\s*#000000/);
  });

  it("mantém o reset dentro de @layer base, senão os utilitários de espaçamento morrem", () => {
    // Sem camada, `* { padding: 0 }` vence `.p-4` na cascata e todo utilitário
    // de espaçamento do Tailwind vira inócuo — falha silenciosa, medida uma vez.
    const reset = css.match(/@layer base\s*\{[\s\S]*?\*,\s*\n\s*\*::before,\s*\n\s*\*::after/);
    expect(reset).not.toBeNull();
  });
});
