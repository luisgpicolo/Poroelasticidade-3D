import { describe, it, expect } from "vitest";
import { resampleToPlate } from "@/lib/resample";

const probe = {
  positions: [0, 0.5, 1],
  timesteps: [
    { time: 0, step: 0, displacement_z: [0, 0, 0], pressure: [1e6, 1e6, 0], von_mises: [0, 0, 0] },
    { time: 1, step: 1, displacement_z: [2e-4, 1e-4, 0], pressure: [5e5, 3e5, 0], von_mises: [1e4, 5e3, 0] },
  ],
};

describe("resampleToPlate", () => {
  it("devolve null sem dado", () => {
    expect(resampleToPlate({ positions: [], timesteps: [] }, "pressure", 8, 8)).toBeNull();
  });

  it("entrega a grade no tamanho pedido", () => {
    const g = resampleToPlate(probe, "pressure", 8, 6)!;
    expect(g.times).toHaveLength(8);
    expect(g.depths).toHaveLength(6);
    expect(g.values).toHaveLength(6);
    expect(g.values[0]).toHaveLength(8);
  });

  it("normaliza entre 0 e 1 e preserva os extremos brutos", () => {
    const g = resampleToPlate(probe, "pressure", 8, 6)!;
    const flat = g.values.flat();
    expect(Math.min(...flat)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...flat)).toBeLessThanOrEqual(1);
    expect(g.max).toBeCloseTo(1e6);
    expect(g.min).toBeCloseTo(0);
  });

  it("campo constante não vira NaN", () => {
    const flat = {
      positions: [0, 1],
      timesteps: [{ time: 0, step: 0, displacement_z: [1, 1], pressure: [1, 1], von_mises: [1, 1] }],
    };
    const g = resampleToPlate(flat, "pressure", 4, 4)!;
    expect(g.values.flat().every(Number.isFinite)).toBe(true);
  });

  // --- Rodada de conserto 1: NaN legítimo na entrada não pode contaminar o
  // vizinho de peso zero (bug reproduzido pela revisão: NaN * 0 === NaN em
  // ponto flutuante, então `a + (b - a) * t` propagava NaN mesmo com t === 0). ---

  it("NaN na origem fica contido na própria célula; vizinhos de peso zero continuam finitos", () => {
    const withNaN = {
      positions: [0, 0.5, 1], // base, meio, topo
      timesteps: [
        { time: 0, step: 0, displacement_z: [0, 0, 0], pressure: [100, 150, NaN], von_mises: [0, 0, 0] },
      ],
    };
    // nz === positions.length: grade alinhada exatamente aos pontos reais,
    // sem blend fracionário — isola o NaN estritamente na célula de origem
    // (topo), sem contaminar os vizinhos de peso zero.
    const g = resampleToPlate(withNaN, "pressure", 1, 3)!;
    expect(Number.isNaN(g.values[0][0])).toBe(true); // topo: dado de origem é NaN
    expect(g.values[1][0]).toBeCloseTo(1); // meio: valor real 150, o maior do campo
    expect(g.values[2][0]).toBeCloseTo(0); // base: valor real 100, o menor do campo
    expect(g.min).toBeCloseTo(100);
    expect(g.max).toBeCloseTo(150);
  });

  it("reproduz e fecha o caso relatado pela revisão (positions=[0,0.5,1], pressure=[100,150,NaN], 1x5)", () => {
    // Caso de controle: sob o código com o bug, isto produzia
    // values.flat() === [-4, -4, -4, 1, 0] (três células fora de 0..1).
    // Reproduzido manualmente contra a lógica antiga antes do conserto
    // (ver scratchpad da rodada) para confirmar a causa; aqui a asserção
    // trava que o código atual NÃO reproduz mais esse comportamento.
    const withNaN = {
      positions: [0, 0.5, 1],
      timesteps: [
        { time: 0, step: 0, displacement_z: [0, 0, 0], pressure: [100, 150, NaN], von_mises: [0, 0, 0] },
      ],
    };
    const g = resampleToPlate(withNaN, "pressure", 1, 5)!;
    const flat = g.values.flat();
    // nenhuma célula fica fora de [0, 1] — as não-finitas viram NaN, nunca
    // um número mentiroso como -4.
    for (const v of flat) {
      expect(Number.isNaN(v) || (v >= 0 && v <= 1)).toBe(true);
    }
    // flat[2] é exatamente a célula que a revisão flagrou contaminada (fração
    // 0.5, vizinho de peso zero era o NaN do topo): sob o bug ela virava -4;
    // travando o valor real (150, o máximo do campo -> normalizado 1) aqui
    // fecha o caso específico, não só a faixa 0..1 em geral.
    expect(flat[2]).toBeCloseTo(1);
    // a base (valor real 100, o mínimo do campo) precisa estar em 0..1.
    expect(flat[flat.length - 1]).toBeCloseTo(0);
  });

  it("Infinity na origem também fica contido, sem propagar para os vizinhos", () => {
    const withInf = {
      positions: [0, 1], // base, topo
      timesteps: [
        { time: 0, step: 0, displacement_z: [0, 0], pressure: [10, Infinity], von_mises: [0, 0] },
      ],
    };
    const g = resampleToPlate(withInf, "pressure", 1, 2)!;
    expect(Number.isNaN(g.values[0][0])).toBe(true); // topo: Infinity vira NaN (não-finito)
    expect(g.values[1][0]).toBeCloseTo(0); // base: único valor finito do campo -> span 0 -> 0
    expect(g.min).toBeCloseTo(10);
    expect(g.max).toBeCloseTo(10);
  });

  it("campo inteiramente não-finito devolve null, nunca NaN silencioso nem grade mentirosa", () => {
    const allBad = {
      positions: [0, 1],
      timesteps: [
        { time: 0, step: 0, displacement_z: [0, 0], pressure: [NaN, Infinity], von_mises: [0, 0] },
      ],
    };
    expect(resampleToPlate(allBad, "pressure", 2, 2)).toBeNull();
  });

  // --- Rodada de conserto 1: trava a orientação física e a promoção de
  // `depths` para cotas reais (não mais uma fração sintética 1..0). ---

  it("trava a orientação física: values[0]/depths[0] são o topo, não a base", () => {
    const asym = {
      positions: [0, 5, 10], // base=0, meio=5, topo=10 (cota real, como zProbe do solver)
      timesteps: [
        { time: 0, step: 0, displacement_z: [0, 0, 0], pressure: [1000, 500, 0], von_mises: [0, 0, 0] },
      ],
    };
    const g = resampleToPlate(asym, "pressure", 1, 3)!;
    // depths carrega a cota real, do topo para a base — nunca uma fração sintética
    expect(g.depths).toEqual([10, 5, 0]);
    // pressão no topo (cota 10) é 0 -> célula normalizada mínima
    expect(g.values[0][0]).toBeCloseTo(0);
    // pressão na base (cota 0) é 1000 -> célula normalizada máxima
    expect(g.values[2][0]).toBeCloseTo(1);
    // inverter a ordem das linhas trocaria os dois valores acima e quebraria o teste
  });

  it("depths interpola as cotas reais quando nz não bate com o número de posições", () => {
    const probe2 = {
      positions: [0, 10], // 2 cotas reais: base=0, topo=10
      timesteps: [
        { time: 0, step: 0, displacement_z: [0, 0], pressure: [0, 0], von_mises: [0, 0] },
      ],
    };
    const g = resampleToPlate(probe2, "pressure", 1, 3)!; // nz=3 > 2 posições reais
    expect(g.depths[0]).toBeCloseTo(10); // topo
    expect(g.depths[1]).toBeCloseTo(5); // meio, interpolado
    expect(g.depths[2]).toBeCloseTo(0); // base
  });
});
