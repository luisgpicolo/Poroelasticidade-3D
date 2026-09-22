/**
 * Duas peças do modo solver que desenhavam fora do papel.
 *
 * Um campo de dimensão vazio chega como NaN: o preview recomputava a malha com
 * ele e o console enchia de "THREE.BufferGeometry.computeBoundingSphere():
 * Computed radius is NaN" (desktop) e `<polygon points="NaN,NaN …">` (mobile),
 * com a leitura "Footprint envelope" exibindo "NaN × NaN m". E o diagrama de
 * condições de contorno tinha um viewBox de 120 para rótulos que terminam em
 * 125 — "z = H" aparecia cortado em "z =".
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReservoirPreview } from "@/components/ui/reservoir-preview";
import { BcDiagram } from "@/components/ui/bc-diagram";

// A cena 3D entra por `next/dynamic`; aqui interessa a leitura, não o WebGL.
vi.mock("next/dynamic", () => ({ default: () => () => null }));

describe("ReservoirPreview with an invalid dimension", () => {
  it("freezes on the last valid geometry instead of drawing NaN", () => {
    const { container, rerender } = render(
      <ReservoirPreview config={{ length: 5400, width: 5000, height: 108 }} />,
    );
    expect(screen.getByText(/5,400 × 5,000 m/)).toBeInTheDocument();

    // O usuário apaga "Length": o campo propaga NaN de propósito (para a
    // execução não reutilizar o valor antigo em silêncio).
    rerender(<ReservoirPreview config={{ length: Number.NaN, width: 5000, height: 108 }} />);

    expect(screen.getByText(/5,400 × 5,000 m/)).toBeInTheDocument();
    expect(container.innerHTML).not.toMatch(/NaN/);

    rerender(<ReservoirPreview config={{ length: 2000, width: 5000, height: 108 }} />);
    expect(screen.getByText(/2,000 × 5,000 m/)).toBeInTheDocument();
  });
});

describe("BcDiagram", () => {
  it("gives the labels room inside the viewBox", () => {
    const { container } = render(<BcDiagram loadMagnitude={1e6} />);
    const svg = container.querySelector("svg")!;
    const [, , viewWidth] = svg.getAttribute("viewBox")!.split(" ").map(Number);

    const labels = [...svg.querySelectorAll("text")];
    expect(labels.map((t) => t.textContent?.trim())).toEqual(["z = H", "z = 0", "p = 0"]);

    // 9px de fonte mono: ~0.6em por caractere. O rótulo mais longo tem 5
    // caracteres, ou seja ~27 unidades a partir do x do texto.
    const rightmost = Math.max(
      ...labels.map(
        (t) => Number(t.getAttribute("x")) + (t.textContent?.trim().length ?? 0) * 5.4,
      ),
    );
    expect(rightmost).toBeLessThanOrEqual(viewWidth);
  });

  it("keeps the arrows reacting to the load without leaving the frame", () => {
    const { container } = render(<BcDiagram loadMagnitude={Number.NaN} />);
    expect(container.innerHTML).not.toMatch(/NaN/);
  });
});
