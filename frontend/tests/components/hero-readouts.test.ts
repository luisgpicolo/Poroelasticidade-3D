import { describe, expect, it } from "vitest";

import {
  ACTIVE_CELLS_LABEL,
  activeCellPercent,
  buildReadouts,
  type ReservoirReadoutSource,
} from "@/components/hero/readouts";
import { buildVolveMesh } from "@/components/hero/volve-geometry";
import volve from "@/lib/reservoir-grids/volve.json";

/**
 * Estes testes existem por um motivo específico: a leitura de células ativas
 * precisa sair da máscara `active` que vira geometria, e nunca do campo
 * `active_fraction` do JSON, que foi calculado sobre a grade 3D original e
 * diverge em ~4 pontos percentuais. Os testes de `volve-geometry` provavam a
 * divergência, mas não guardavam a tela: trocar a fonte da leitura de volta
 * passava com todos eles verdes.
 */

function readoutValue(rows: ReturnType<typeof buildReadouts>, label: string) {
  const row = rows.find((r) => r.label === label);
  if (!row) throw new Error(`leitura ausente: ${label}`);
  return row;
}

/**
 * Armadilha: máscara 100 % ativa contra um `active_fraction` de 10 %.
 *
 * Os dois números não podem ser confundidos por acaso. Se a implementação
 * voltar a ler o campo do JSON, esta grade devolve "10,0" no lugar de "100,0" e
 * o teste falha — que é exatamente a regressão que se quer impedir.
 */
const ARMADILHA: ReservoirReadoutSource = {
  top: [
    [100, 110, 120],
    [130, 140, 150],
    [160, 170, 180],
  ],
  thickness: [
    [10, 10, 10],
    [10, 10, 10],
    [10, 10, 10],
  ],
  active: [
    [1, 1],
    [1, 1],
  ],
  length_m: 200,
  width_m: 200,
  relief_m: 80,
  mean_thickness_m: 10,
  active_fraction: 0.1,
};

describe("buildReadouts — a fonte de cada número", () => {
  it("tira a fração de células ativas da máscara, não do campo do JSON", () => {
    const linha = readoutValue(buildReadouts(ARMADILHA), ACTIVE_CELLS_LABEL);

    // A máscara está 4/4 ativa.
    expect(linha.value).toBe("100,0");
    // E explicitamente NÃO os 10 % declarados em `active_fraction`.
    expect(linha.value).not.toBe("10,0");
  });

  it("acompanha a máscara quando ela muda, com o campo do JSON parado", () => {
    const metade = buildReadouts({
      ...ARMADILHA,
      active: [
        [1, 0],
        [1, 0],
      ],
    });
    expect(readoutValue(metade, ACTIVE_CELLS_LABEL).value).toBe("50,0");

    const nenhuma = buildReadouts({
      ...ARMADILHA,
      active: [
        [0, 0],
        [0, 0],
      ],
    });
    expect(readoutValue(nenhuma, ACTIVE_CELLS_LABEL).value).toBe("0,0");
  });

  it("na grade real mostra 40,5 % — a da malha — e não os 36,5 % do JSON", () => {
    const linha = readoutValue(buildReadouts(volve), ACTIVE_CELLS_LABEL);
    expect(linha.value).toBe("40,5");
    expect(linha.value).not.toBe("36,5");
  });

  it("bate com o que a própria malha construída declara", () => {
    const mesh = buildVolveMesh(volve);
    const daMalha = (mesh.activeCells / mesh.totalCells) * 100;
    expect(activeCellPercent(volve)).toBeCloseTo(daMalha, 10);
  });

  it("rotula sem exigir inferência: o '%' está no rótulo, não na unidade", () => {
    const linha = readoutValue(buildReadouts(volve), ACTIVE_CELLS_LABEL);
    expect(ACTIVE_CELLS_LABEL).toBe("% de células ativas");
    // Sem unidade, para a linha não dizer "%" duas vezes.
    expect(linha.unit).toBeUndefined();
  });

  it("mantém as outras três leituras vindas do dado, com unidade", () => {
    const linhas = buildReadouts(volve);
    expect(linhas).toHaveLength(4);
    expect(readoutValue(linhas, "Extensão")).toMatchObject({
      value: "5.375 × 4.975",
      unit: "m",
    });
    expect(readoutValue(linhas, "Relevo do topo")).toMatchObject({
      value: "631,6",
      unit: "m",
    });
    expect(readoutValue(linhas, "Espessura média")).toMatchObject({
      value: "107,8",
      unit: "m",
    });
  });
});
