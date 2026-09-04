import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MicroLabel, HudText, ChannelReadout, GlassPanel } from "@/components/ui/hud";

describe("primitivos de HUD", () => {
  it("MicroLabel usa mono e o tracking de HUD", () => {
    render(<MicroLabel>Solver ativo</MicroLabel>);
    const el = screen.getByText("Solver ativo");
    expect(el.className).toContain("font-mono");
    expect(el.style.letterSpacing).toBe("var(--tracking-hud)");
  });

  it("HudText aplica a sombra de contraste", () => {
    render(<HudText>Poroelasticidade</HudText>);
    expect(screen.getByText("Poroelasticidade").className).toContain("hud");
  });

  it("ChannelReadout separa valor de unidade", () => {
    render(<ChannelReadout label="Desloc. máx" value="4.65e-4" unit="m" />);
    expect(screen.getByText("Desloc. máx")).toBeInTheDocument();
    expect(screen.getByText("4.65e-4")).toBeInTheDocument();
    expect(screen.getByText("m")).toBeInTheDocument();
  });

  it("ChannelReadout alinha números com tabular-nums", () => {
    render(<ChannelReadout label="Passos" value="100" />);
    expect(screen.getByText("100").className).toContain("tabular-nums");
  });

  it("GlassPanel usa a superfície de vidro", () => {
    render(<GlassPanel data-testid="p">conteúdo</GlassPanel>);
    expect(screen.getByTestId("p").className).toContain("glass");
  });
});
