import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";

const script = path.resolve(__dirname, "../../scripts/debt-report.mjs");

describe("debt-report", () => {
  let metrics: Record<string, number>;

  beforeAll(() => {
    const out = execFileSync("node", [script, "--json"], { encoding: "utf8" });
    metrics = JSON.parse(out);
  });

  it("emite as métricas de dívida em JSON", () => {
    for (const key of [
      "inlineStyles", "fixedGrids", "onMouseEnter",
      "hardcodedHex", "forbiddenHex", "canvasMounts", "moduleImports",
    ]) {
      expect(typeof metrics[key]).toBe("number");
    }
  });

  it("enxerga pelo menos um <Canvas> na árvore", () => {
    // Não congelar o número: hoje são 2, e a Task 19 leva a 1. O valor exato
    // de cada momento vive no ledger e no aceite explícito de cada tarefa.
    expect(metrics.canvasMounts).toBeGreaterThanOrEqual(1);
  });

  it("a config de lint carrega e realmente linta", async () => {
    const { ESLint } = await import("eslint");
    const eslint = new ESLint({ cwd: path.resolve(__dirname, "../..") });
    const results = await eslint.lintFiles(["src/app/layout.tsx"]);
    expect(results.length).toBeGreaterThan(0);
    // a config carregar já é o teste: uma config inerte lança antes daqui
    expect(results[0]).toHaveProperty("messages");
  }, 30000);
});
