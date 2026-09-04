import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";

const script = path.resolve(__dirname, "../../scripts/debt-report.mjs");

describe("debt-report", () => {
  it("emite as métricas de dívida em JSON", () => {
    const out = execFileSync("node", [script, "--json"], { encoding: "utf8" });
    const m = JSON.parse(out);
    for (const key of [
      "inlineStyles", "fixedGrids", "onMouseEnter",
      "hardcodedHex", "forbiddenHex", "canvasMounts", "moduleImports",
    ]) {
      expect(typeof m[key]).toBe("number");
    }
  });

  it("enxerga pelo menos um <Canvas> na arvore", () => {
    const out = execFileSync("node", [script, "--json"], { encoding: "utf8" });
    // Nao congelar o numero: hoje sao 2, e a Task 19 leva a 1. O valor exato
    // de cada momento vive no ledger e no aceite explicito de cada tarefa.
    expect(JSON.parse(out).canvasMounts).toBeGreaterThanOrEqual(1);
  });
});
