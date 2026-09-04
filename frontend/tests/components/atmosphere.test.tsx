import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Atmosphere } from "@/components/stage/atmosphere";

describe("Atmosphere", () => {
  it("não intercepta ponteiro nem entra na árvore de acessibilidade", () => {
    render(<Atmosphere intensity={1} />);
    const el = screen.getByTestId("atmosphere");
    expect(el).toHaveAttribute("aria-hidden", "true");
    expect(el.style.pointerEvents).toBe("none");
  });

  it("escala a atmosfera com a intensidade do palco", () => {
    const { rerender } = render(<Atmosphere intensity={1} />);
    const full = Number(screen.getByTestId("atmosphere-grain").style.opacity);
    rerender(<Atmosphere intensity={0.25} />);
    const idle = Number(screen.getByTestId("atmosphere-grain").style.opacity);
    expect(idle).toBeLessThan(full);
  });

  it("desenha a camada de scanline", () => {
    render(<Atmosphere intensity={1} />);
    expect(screen.getByTestId("atmosphere-scan").className).toContain("scanline");
  });
});
