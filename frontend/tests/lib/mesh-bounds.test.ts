import { describe, it, expect } from "vitest";
import {
  autoZExaggeration,
  computeMeshBounds,
  scaleBoundsZ,
} from "@/lib/mesh-bounds";

/** Caixa 2 × 4 × 6 centrada na origem (8 cantos). */
const BOX = [
  -1, -2, -3, 1, -2, -3, 1, 2, -3, -1, 2, -3, -1, -2, 3, 1, -2, 3, 1, 2, 3, -1,
  2, 3,
];

describe("computeMeshBounds", () => {
  it("devolve null sem vértices — nada de geometria inventada", () => {
    expect(computeMeshBounds([])).toBeNull();
    expect(computeMeshBounds(undefined)).toBeNull();
    expect(computeMeshBounds(null)).toBeNull();
  });

  it("mede tamanho, centro e extremos da nuvem de vértices", () => {
    const b = computeMeshBounds(BOX)!;
    expect(b.size).toEqual([2, 4, 6]);
    expect(b.center).toEqual([0, 0, 0]);
    expect(b.min).toEqual([-1, -2, -3]);
    expect(b.max).toEqual([1, 2, 3]);
    expect(b.radius).toBeCloseTo(Math.hypot(2, 4, 6) / 2, 12);
  });

  it("nunca devolve raio zero (malha degenerada não quebra a câmera)", () => {
    const b = computeMeshBounds([5, 5, 5, 5, 5, 5])!;
    expect(b.size).toEqual([0, 0, 0]);
    expect(b.radius).toBe(1e-3);
  });
});

describe("autoZExaggeration", () => {
  const flat = (lateral: number, espessura: number) =>
    autoZExaggeration({
      center: [0, 0, 0],
      size: [lateral, lateral, espessura],
      min: [0, 0, 0],
      max: [lateral, lateral, espessura],
      radius: 1,
    });

  it("mantém 1× sem malha", () => {
    expect(autoZExaggeration(null)).toBe(1);
  });

  it("mantém 1× em geometria compacta", () => {
    expect(flat(1, 1)).toBe(1);
    expect(flat(3.9, 1)).toBe(1);
    // bloco padrão do solver: 1 × 1 × 10 m (mais alto que largo)
    expect(flat(1, 10)).toBe(1);
  });

  it("achatamento moderado adota o exagero do herói (×1,8)", () => {
    expect(flat(4, 1)).toBe(1.8);
    expect(flat(7.9, 1)).toBe(1.8);
    // Volve com a malha real do solver: 5400 × 5000 × 725 m → 7,45
    expect(
      autoZExaggeration({
        center: [0, 0, 0],
        size: [5400, 5000, 725],
        min: [0, 0, 0],
        max: [5400, 5000, 725],
        radius: 1,
      }),
    ).toBe(1.8);
  });

  it("degraus 5× / 10× / 20× conforme o achatamento", () => {
    expect(flat(8, 1)).toBe(5);
    expect(flat(19.9, 1)).toBe(5);
    expect(flat(20, 1)).toBe(10);
    expect(flat(49.9, 1)).toBe(10);
    expect(flat(50, 1)).toBe(20);
    expect(flat(3000, 20)).toBe(20); // laje de reservatório (150:1)
  });

  it("espessura nula não divide por zero", () => {
    expect(flat(100, 0)).toBe(20);
  });
});

describe("scaleBoundsZ", () => {
  it("propaga null", () => {
    expect(scaleBoundsZ(null, 10)).toBeNull();
  });

  it("é identidade com exagero 1× (mesma referência, sem realocar)", () => {
    const b = computeMeshBounds(BOX)!;
    expect(scaleBoundsZ(b, 1)).toBe(b);
  });

  it("estica apenas o eixo Z — X e Y intactos", () => {
    const b = computeMeshBounds(BOX)!;
    const s = scaleBoundsZ(b, 10)!;
    expect(s.size).toEqual([2, 4, 60]);
    expect(s.min).toEqual([-1, -2, -30]);
    expect(s.max).toEqual([1, 2, 30]);
    expect(s.center).toEqual([0, 0, 0]);
    expect(s.radius).toBeCloseTo(Math.hypot(2, 4, 60) / 2, 12);
    // a caixa original não é mutada
    expect(b.size).toEqual([2, 4, 6]);
  });

  it("desloca o centro junto quando a malha não está centrada em Z", () => {
    const b = computeMeshBounds([0, 0, 10, 1, 1, 20])!;
    const s = scaleBoundsZ(b, 2)!;
    expect(s.center[2]).toBe(30); // centro 15 × 2
    expect(s.min[2]).toBe(20);
    expect(s.max[2]).toBe(40);
  });
});
