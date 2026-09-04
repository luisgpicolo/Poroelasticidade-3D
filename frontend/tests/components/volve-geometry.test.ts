import { describe, expect, it } from "vitest";

import {
  HERO_VOLVE_MESH_OPTIONS,
  NORMALIZED_SPAN,
  buildVolveMesh,
  countActiveCells,
  createFacetSeeds,
  createVolveGeometry,
  type VolveGrid,
} from "@/components/hero/volve-geometry";
import { HERO_FIELDS } from "@/components/hero/fields";
import volve from "@/lib/reservoir-grids/volve.json";

/* ═══════════════════════════════════════════════════════════════════════════
   Grades sintéticas
   ═══════════════════════════════════════════════════════════════════════════ */

/** 2×2 cantos = 1 célula. `active` decide se ela é emitida. */
function tinyGrid(active: number): VolveGrid {
  return {
    top: [
      [100, 110],
      [120, 130],
    ],
    thickness: [
      [10, 12],
      [14, 16],
    ],
    active: [[active]],
    length_m: 200,
    width_m: 100,
    relief_m: 30,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   Dado real
   ═══════════════════════════════════════════════════════════════════════════ */

describe("buildVolveMesh — grade real de Volve", () => {
  const mesh = buildVolveMesh(volve);

  it("emite triângulos e um vértice por canto de triângulo", () => {
    expect(mesh.triangleCount).toBeGreaterThan(0);
    expect(mesh.positions.length / 3).toBe(mesh.triangleCount * 3);
  });

  it("dimensiona os três atributos de forma coerente", () => {
    expect(mesh.positions.length).toBe(mesh.triangleCount * 9);
    expect(mesh.barycentric.length).toBe(mesh.triangleCount * 9);
    expect(mesh.depth.length).toBe(mesh.triangleCount * 3);
  });

  it("mantém toda profundidade normalizada em [0, 1]", () => {
    let min = Infinity;
    let max = -Infinity;
    for (const d of mesh.depth) {
      expect(Number.isFinite(d)).toBe(true);
      if (d < min) min = d;
      if (d > max) max = d;
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThanOrEqual(1);
    // A rampa Turbo precisa ir de ponta a ponta, senão a cor mente sobre o dado.
    expect(min).toBeCloseTo(0, 6);
    expect(max).toBeCloseTo(1, 6);
  });

  it("dá a cada triângulo a base canônica de baricêntricos", () => {
    for (let t = 0; t < mesh.triangleCount; t += 1) {
      const base = t * 9;
      for (let component = 0; component < 3; component += 1) {
        const sum =
          mesh.barycentric[base + component] +
          mesh.barycentric[base + 3 + component] +
          mesh.barycentric[base + 6 + component];
        expect(sum).toBe(1);
      }
    }
  });

  it("normaliza a maior dimensão horizontal para 2 e centra na origem", () => {
    const { min, max } = mesh.bounds;
    for (const v of [...min, ...max]) expect(Number.isFinite(v)).toBe(true);

    const spanX = max[0] - min[0];
    const spanZ = max[2] - min[2];
    expect(Math.max(spanX, spanZ)).toBeCloseTo(NORMALIZED_SPAN, 6);
    expect((min[0] + max[0]) / 2).toBeCloseTo(0, 6);
    expect((min[1] + max[1]) / 2).toBeCloseTo(0, 6);
    expect((min[2] + max[2]) / 2).toBeCloseTo(0, 6);
  });

  it("respeita a máscara: emite menos que a grade cheia", () => {
    const cellRows = volve.active.length;
    const cellCols = volve.active[0].length;
    const activeCells = volve.active
      .flat()
      .reduce<number>((n, v) => n + (v !== 0 ? 1 : 0), 0);

    // Se a máscara fosse ignorada, todas as células virariam sólido; a
    // silhueta lascada depende de emitir só as ativas.
    expect(activeCells).toBeLessThan(cellRows * cellCols);
    // 4 triângulos de topo/base por célula ativa, mais as paredes de fronteira.
    expect(mesh.triangleCount).toBeGreaterThan(activeCells * 4);
    expect(mesh.triangleCount).toBeLessThan(activeCells * 12);
  });

  it("aplica o exagero vertical depois de normalizar", () => {
    const flat = buildVolveMesh(volve, { zExaggeration: 1 });
    const tall = buildVolveMesh(volve, { zExaggeration: 3 });

    const flatHeight = flat.bounds.max[1] - flat.bounds.min[1];
    const tallHeight = tall.bounds.max[1] - tall.bounds.min[1];
    expect(tallHeight).toBeCloseTo(flatHeight * 3, 5);

    // O horizontal não se mexe.
    expect(tall.bounds.max[0] - tall.bounds.min[0]).toBeCloseTo(
      flat.bounds.max[0] - flat.bounds.min[0],
      6,
    );
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Grades sintéticas
   ═══════════════════════════════════════════════════════════════════════════ */

describe("buildVolveMesh — contagem exata", () => {
  it("uma célula ativa isolada fecha o sólido com 12 triângulos", () => {
    // 2 (topo) + 2 (base) + 4 paredes × 2 = 12.
    expect(buildVolveMesh(tinyGrid(1)).triangleCount).toBe(12);
  });

  it("uma célula ativa isolada gera 36 vértices e 36 profundidades", () => {
    const mesh = buildVolveMesh(tinyGrid(1));
    expect(mesh.positions.length).toBe(12 * 9);
    expect(mesh.depth.length).toBe(12 * 3);
  });

  it("subdivide cada aresta em duas e cada triângulo em quatro sem mudar o sólido", () => {
    const base = buildVolveMesh(tinyGrid(1));
    const dense = buildVolveMesh(tinyGrid(1), { edgeSubdivisions: 2 });

    expect(dense.triangleCount).toBe(base.triangleCount * 4);
    expect(dense.activeCells).toBe(base.activeCells);
    expect(dense.totalCells).toBe(base.totalCells);
    expect(dense.bounds).toEqual(base.bounds);
    expect(Math.min(...dense.depth)).toBeCloseTo(Math.min(...base.depth), 6);
    expect(Math.max(...dense.depth)).toBeCloseTo(Math.max(...base.depth), 6);
  });

  it("vizinha ativa suprime a parede compartilhada", () => {
    // 1×2 células, ambas ativas: 8 triângulos de topo/base e 6 paredes
    // (a fronteira interna some) → 8 + 12 = 20.
    const grid: VolveGrid = {
      top: [
        [100, 110, 120],
        [130, 140, 150],
      ],
      thickness: [
        [10, 11, 12],
        [13, 14, 15],
      ],
      active: [[1, 1]],
      length_m: 200,
      width_m: 100,
      relief_m: 50,
    };
    expect(buildVolveMesh(grid).triangleCount).toBe(20);
  });

  it("grade sem célula ativa devolve zero, sem lançar", () => {
    const mesh = buildVolveMesh(tinyGrid(0));
    expect(mesh.triangleCount).toBe(0);
    expect(mesh.positions.length).toBe(0);
    expect(mesh.barycentric.length).toBe(0);
    expect(mesh.depth.length).toBe(0);
    for (const v of [...mesh.bounds.min, ...mesh.bounds.max]) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("máscara vazia também não lança", () => {
    const grid = tinyGrid(0);
    expect(() => buildVolveMesh({ ...grid, active: [] })).not.toThrow();
    expect(buildVolveMesh({ ...grid, active: [] }).triangleCount).toBe(0);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Regressão da contagem
   ═══════════════════════════════════════════════════════════════════════════ */

describe("countActiveCells — a fração que vai para a tela", () => {
  it("conta 931 de 2300 células na máscara real", () => {
    const { activeCells, totalCells } = countActiveCells(volve);
    expect(activeCells).toBe(931);
    expect(totalCells).toBe(46 * 50);
    expect(totalCells).toBe(2300);
  });

  it("diverge do campo active_fraction do JSON — e é essa a que exibimos", () => {
    const { activeCells, totalCells } = countActiveCells(volve);
    const daMascara = (activeCells / totalCells) * 100;

    // 40,5 % — a proporção do sólido que o usuário vê.
    expect(daMascara).toBeCloseTo(40.5, 1);
    // 36,5 % — o campo do JSON, calculado sobre a grade 3D original.
    expect(volve.active_fraction * 100).toBeCloseTo(36.5, 1);
    // A divergência é real: mostrar o campo do JSON contradiria o objeto.
    expect(Math.abs(daMascara - volve.active_fraction * 100)).toBeGreaterThan(3);
  });

  it("a contagem exposta na malha é a mesma da varredura da máscara", () => {
    const mesh = buildVolveMesh(volve);
    const { activeCells, totalCells } = countActiveCells(volve);
    expect(mesh.activeCells).toBe(activeCells);
    expect(mesh.totalCells).toBe(totalCells);
    // E ela é coerente com a geometria: 4 triângulos de topo/base por célula.
    expect(mesh.triangleCount).toBeGreaterThanOrEqual(mesh.activeCells * 4);
  });

  it("máscara sem célula ativa conta zero mas mantém o total", () => {
    const mesh = buildVolveMesh(tinyGrid(0));
    expect(mesh.activeCells).toBe(0);
    expect(mesh.totalCells).toBe(1);
    expect(mesh.triangleCount).toBe(0);
  });
});

describe("buildVolveMesh — contagem de Volve", () => {
  it("gera 4416 triângulos: 931 células ativas + 346 quads de parede", () => {
    // Contagem conferida com uma varredura independente do JSON:
    // 931 × 4 (topo + base) + 346 × 2 (paredes de fronteira) = 4416.
    const mesh = buildVolveMesh(volve);
    expect(mesh.triangleCount).toBe(4416);
    expect(mesh.positions.length / 3).toBe(13248);
  });

  it("configura a malha do herói com quatro vezes mais facetas e relevo visual", () => {
    const base = buildVolveMesh(volve);
    const hero = buildVolveMesh(volve, HERO_VOLVE_MESH_OPTIONS);

    expect(hero.triangleCount).toBe(base.triangleCount * 4);
    expect(hero.activeCells).toBe(931);
    expect(hero.totalCells).toBe(2300);
    expect(hero.bounds.max[0] - hero.bounds.min[0]).toBeCloseTo(
      base.bounds.max[0] - base.bounds.min[0],
      6,
    );
    expect(hero.bounds.max[2] - hero.bounds.min[2]).toBeCloseTo(
      base.bounds.max[2] - base.bounds.min[2],
      6,
    );
    expect(hero.bounds.max[1] - hero.bounds.min[1]).toBeCloseTo(
      (base.bounds.max[1] - base.bounds.min[1]) * HERO_VOLVE_MESH_OPTIONS.zExaggeration,
      5,
    );
  });

  it("mantém a tesselação visual de todos os campos dentro do orçamento", () => {
    const counts = HERO_FIELDS.map((field) => {
      const base = buildVolveMesh(field.grid);
      const hero = buildVolveMesh(field.grid, HERO_VOLVE_MESH_OPTIONS);
      expect(hero.triangleCount, field.id).toBe(base.triangleCount * 4);
      return [field.id, hero.triangleCount] as const;
    });
    expect(Math.max(...counts.map(([, count]) => count))).toBeLessThan(50_000);
  });
});

describe("createFacetSeeds — facetas estáveis", () => {
  it("repete a mesma semente nos três vértices de cada triângulo", () => {
    const mesh = buildVolveMesh(tinyGrid(1), { edgeSubdivisions: 2 });
    const seeds = createFacetSeeds(mesh.positions);

    expect(seeds.length).toBe(mesh.positions.length / 3);
    for (let vertex = 0; vertex < seeds.length; vertex += 3) {
      expect(seeds[vertex + 1]).toBe(seeds[vertex]);
      expect(seeds[vertex + 2]).toBe(seeds[vertex]);
      expect(seeds[vertex]).toBeGreaterThanOrEqual(0);
      expect(seeds[vertex]).toBeLessThanOrEqual(1);
    }
    expect(new Set(seeds).size).toBeGreaterThan(4);
  });

  it("instala aFacetSeed com um valor por vértice na BufferGeometry", () => {
    const mesh = buildVolveMesh(tinyGrid(1), { edgeSubdivisions: 2 });
    const geometry = createVolveGeometry(mesh);
    const attribute = geometry.getAttribute("aFacetSeed");

    expect(attribute.itemSize).toBe(1);
    expect(attribute.count).toBe(mesh.positions.length / 3);
    geometry.dispose();
  });
});
