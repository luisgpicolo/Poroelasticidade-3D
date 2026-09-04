// frontend/tests/scripts/gerar-marca.test.ts
import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { interpolateTurbo } from "d3-scale-chromatic";

import {
  MARK_BOUNDS,
  MARK_DEPTH,
  MARK_GRADIENT_STOPS,
  MARK_PATH,
  MARK_POINTS,
  MARK_SOURCE,
  MARK_TURBO_RANGE,
  MARK_VIEW,
} from "@/lib/mark-silhouette";

const raiz = path.resolve(__dirname, "../..");
const script = path.resolve(raiz, "scripts/gerar-marca.mjs");
const grade = path.resolve(raiz, "src/lib/reservoir-grids/volve.json");

/**
 * A marca é dado, e dado que vira desenho precisa de trava: se alguém mexer no
 * gerador — no ε do RDP, no raio da abertura, na ordem de varredura — o ícone
 * do produto muda em silêncio, porque nenhum outro portão olha para a forma de
 * um `path`. Estes vértices são essa trava. Quem mudar a silhueta de propósito
 * atualiza esta lista no mesmo commit, e aí a mudança fica registrada.
 *
 * Regerar tudo: `node scripts/gerar-marca.mjs`.
 */
const VERTICES_ESPERADOS: ReadonlyArray<readonly [number, number]> = [
  [22.5, 9.86],
  [21.98, 9.86],
  [21.98, 11.44],
  [21.45, 11.44],
  [21.45, 13.01],
  [19.88, 16.16],
  [5.7, 16.69],
  [5.7, 15.64],
  [4.13, 15.64],
  [3.6, 14.59],
  [3.6, 11.96],
  [1.5, 7.76],
  [1.5, 5.66],
  [4.65, 4.09],
  [6.75, 4.09],
  [6.75, 3.56],
  [15.15, 2.51],
  [16.73, 5.66],
  [20.4, 5.66],
  [20.93, 7.24],
  [22.5, 8.29],
];

interface SaidaJson {
  pontos: [number, number][];
  d: string;
  loboCelulas: number;
  contornoBruto: number;
  grade: {
    rows: number;
    cols: number;
    activeCells: number;
    activeFraction: number;
  };
}

function rodar(): SaidaJson {
  return JSON.parse(execFileSync("node", [script, "--json"], { encoding: "utf8" }));
}

describe("gerar-marca — o gerador da silhueta", () => {
  let saida: SaidaJson;

  beforeAll(() => {
    saida = rodar();
  }, 30000);

  it("é determinístico: duas execuções dão exatamente o mesmo desenho", () => {
    const outra = rodar();
    expect(outra.pontos).toEqual(saida.pontos);
    expect(outra.d).toEqual(saida.d);
  }, 30000);

  it("as saídas no disco estão em dia com o gerador", () => {
    // Sai 1 se `mark-silhouette.ts` ou `icon.svg` divergirem do que o script
    // produziria agora — inclusive se alguém editar um dos dois à mão.
    const out = execFileSync("node", [script, "--check"], { encoding: "utf8" });
    expect(out).toContain("ok");
  }, 30000);

  it("o módulo gerado carrega os mesmos pontos que o script emite", () => {
    expect(MARK_POINTS.map((p) => [...p])).toEqual(saida.pontos);
    expect(MARK_PATH).toBe(saida.d);
  });

  it("a silhueta tem 21 vértices, e são estes", () => {
    expect(MARK_POINTS).toHaveLength(21);
    expect(MARK_POINTS.map((p) => [...p])).toEqual(
      VERTICES_ESPERADOS.map((p) => [...p]),
    );
  });

  it("o `path` é fechado e reconstrói exatamente os vértices", () => {
    expect(MARK_PATH.startsWith("M")).toBe(true);
    expect(MARK_PATH.endsWith("Z")).toBe(true);
    const lidos = MARK_PATH.slice(1, -1)
      .split("L")
      .map((par) => par.trim().split(/\s+/).map(Number));
    expect(lidos).toEqual(MARK_POINTS.map((p) => [...p]));
  });

  it("a silhueta vem MESMO da máscara de Volve, não de um desenho à mão", () => {
    const json = JSON.parse(readFileSync(grade, "utf8"));
    const linhas: number[][] = json.active;
    const ativas = linhas.reduce(
      (n, linha) => n + linha.reduce((m, v) => m + (v ? 1 : 0), 0),
      0,
    );
    expect(MARK_SOURCE.field).toBe("Volve");
    expect(MARK_SOURCE.rows).toBe(linhas.length);
    expect(MARK_SOURCE.cols).toBe(linhas[0].length);
    expect(MARK_SOURCE.activeCells).toBe(ativas);
    expect(ativas).toBe(931);
    // Os mesmos 40,5% que o herói anuncia em tela.
    expect(MARK_SOURCE.activeFraction).toBeCloseTo(0.405, 3);
    // O lobo é a maior parte da máscara, mas não a máscara inteira: a abertura
    // morfológica come a cauda e a franja de 1–2 células.
    expect(MARK_SOURCE.lobeCells).toBeLessThan(ativas);
    expect(MARK_SOURCE.lobeCells / ativas).toBeGreaterThan(0.8);
  });

  it("o bloco extrudado inteiro cabe no viewBox, centrado", () => {
    const xs = MARK_POINTS.map((p) => p[0]);
    const ys = MARK_POINTS.map((p) => p[1]);
    expect(Math.min(...xs)).toBeCloseTo(MARK_BOUNDS.x, 2);
    expect(Math.min(...ys)).toBeCloseTo(MARK_BOUNDS.y, 2);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(MARK_BOUNDS.width, 2);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(MARK_BOUNDS.height, 2);

    const topo = MARK_BOUNDS.y;
    const base = MARK_BOUNDS.y + MARK_BOUNDS.height + 2 * MARK_DEPTH;
    expect(topo).toBeGreaterThanOrEqual(0);
    expect(base).toBeLessThanOrEqual(MARK_VIEW);
    // Centrado: a folga de cima é a de baixo.
    expect(topo).toBeCloseTo(MARK_VIEW - base, 1);
  });

  it("a extrusão ainda lê a 18px — cada camada vale ao menos 1,5px", () => {
    expect((MARK_DEPTH / MARK_VIEW) * 18).toBeGreaterThanOrEqual(1.5);
  });

  it("o favicon é a mesma silhueta, com as mesmas camadas", () => {
    const svg = readFileSync(path.resolve(raiz, "src/app/icon.svg"), "utf8");
    expect(svg).toContain(`viewBox="0 0 ${MARK_VIEW} ${MARK_VIEW}"`);
    // Três vezes o MESMO `d`: sombra, lateral e topo são uma extrusão.
    expect(svg.split(MARK_PATH).length - 1).toBe(3);
    expect(svg).toContain(`translate(0 ${MARK_DEPTH.toFixed(2)})`);
    expect(svg).toContain(`translate(0 ${(MARK_DEPTH * 2).toFixed(2)})`);
    expect(svg.match(/<stop /g) ?? []).toHaveLength(MARK_GRADIENT_STOPS);
  });

  it("o favicon usa os literais dos tokens, não cores inventadas", () => {
    const svg = readFileSync(path.resolve(raiz, "src/app/icon.svg"), "utf8");
    const css = readFileSync(path.resolve(raiz, "src/app/globals.css"), "utf8");
    const tokenDe = (nome: string) =>
      new RegExp(`--${nome}\\s*:\\s*([^;]+);`).exec(css)?.[1].trim() ?? "";
    // O cromo do navegador não resolve `var(--...)`; o valor é literal, mas sai
    // de globals.css — se o teal mudar lá, `--check` acusa o favicon fora de dia.
    expect(svg).toContain(`fill="${tokenDe("accent-pressed")}"`);
    expect(svg).toContain(`fill="${tokenDe("bg-base")}"`);
  });

  it("nenhuma cor proibida em lugar nenhum da marca", () => {
    const proibidas =
      /#(6366f1|5b5bd6|3e63dd|8b5cf6|8b8bf5|3b82f6)\b|rgba?\(\s*(?:99\s*,\s*102\s*,\s*241|91\s*,\s*91\s*,\s*214|62\s*,\s*99\s*,\s*221|139\s*,\s*92\s*,\s*246|139\s*,\s*139\s*,\s*245|59\s*,\s*130\s*,\s*246)\s*[,)]/i;
    for (const arquivo of [
      "src/app/icon.svg",
      "src/lib/mark-silhouette.ts",
      "src/components/ui/mark.tsx",
      "scripts/gerar-marca.mjs",
    ]) {
      expect(readFileSync(path.resolve(raiz, arquivo), "utf8")).not.toMatch(proibidas);
    }
    // E a faixa do Turbo escolhida também não passa por elas.
    for (let i = 0; i < MARK_GRADIENT_STOPS; i += 1) {
      const u = i / (MARK_GRADIENT_STOPS - 1);
      const t = MARK_TURBO_RANGE.from + u * (MARK_TURBO_RANGE.to - MARK_TURBO_RANGE.from);
      expect(interpolateTurbo(t)).not.toMatch(proibidas);
    }
  });

  it("o hexágono genérico saiu do produto, e a marca ocupou os dois lugares", () => {
    const antigo = "M12 2L21.5 7.5V16.5L12 22L2.5 16.5V7.5L12 2Z";
    const espinha = readFileSync(
      path.resolve(raiz, "src/components/layout/spine.tsx"),
      "utf8",
    );
    const telemetria = readFileSync(
      path.resolve(raiz, "src/components/layout/telemetry-bar.tsx"),
      "utf8",
    );
    expect(espinha).not.toContain(antigo);
    expect(telemetria).not.toContain(antigo);
    // `SpineMark` não existe mais: a marca é um primitivo de `components/ui`,
    // não uma função privada de um arquivo de layout (DESIGN.md §6.3).
    expect(espinha).not.toContain("SpineMark");
    expect(espinha).toContain("<Mark size={18} />");
    // A barra de telemetria acompanha o wordmark "Poro3D" com a marca.
    // The telemetry uses this same 24px mark in static and projected-solid
    // modes; the dynamic `rotating` flag must not reintroduce another logo.
    expect(telemetria).toContain("<Mark size={24} rotating={rotating} />");
    expect(telemetria).toContain("Poro3D");
  });
});
