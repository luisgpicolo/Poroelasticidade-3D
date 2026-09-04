// frontend/tests/components/mark.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { interpolateTurbo } from "d3-scale-chromatic";
import React from "react";

import { Mark, projectMarkSolid } from "@/components/ui/mark";
import { getDefaultMarkSolid } from "@/components/hero/mark-solid";
import {
  MARK_DEPTH,
  MARK_GRADIENT_STOPS,
  MARK_PATH,
  MARK_SHADOW_OPACITY,
  MARK_TURBO_RANGE,
  MARK_VIEW,
} from "@/lib/mark-silhouette";

/** Os três tamanhos reais de uso: espinha, telemetria e abertura do herói. */
const TAMANHOS = [18, 24, 200];

describe("Mark — a marca do Poro3D", () => {
  it.each(TAMANHOS)("desenha o quadrado pedido (%ipx) sem distorcer", (size) => {
    const { container } = render(<Mark size={size} />);
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("width")).toBe(String(size));
    expect(svg?.getAttribute("height")).toBe(String(size));
    // viewBox quadrado + width = height: a silhueta nunca é esticada, e uma
    // silhueta de dado esticada deixa de ser o dado.
    expect(svg?.getAttribute("viewBox")).toBe(`0 0 ${MARK_VIEW} ${MARK_VIEW}`);
  });

  it("o padrão é 18px — a medida da espinha", () => {
    const { container } = render(<Mark />);
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("18");
  });

  it.each(TAMANHOS)("a %ipx continua sendo uma extrusão: um `d` só, três camadas", (size) => {
    const { container } = render(<Mark size={size} />);
    const paths = [...container.querySelectorAll("path")];
    expect(paths).toHaveLength(3);
    for (const p of paths) expect(p.getAttribute("d")).toBe(MARK_PATH);

    const sombra = container.querySelector('[data-testid="mark-sombra"]');
    const lateral = container.querySelector('[data-testid="mark-lateral"]');
    const topo = container.querySelector('[data-testid="mark-topo"]');

    expect(sombra?.getAttribute("transform")).toBe(`translate(0 ${MARK_DEPTH * 2})`);
    expect(lateral?.getAttribute("transform")).toBe(`translate(0 ${MARK_DEPTH})`);
    expect(topo?.getAttribute("transform")).toBeNull();

    // Ordem de pintura: sombra, lateral, topo. Invertida, o topo some.
    expect(paths[0]).toBe(sombra);
    expect(paths[1]).toBe(lateral);
    expect(paths[2]).toBe(topo);
  });

  it("as laterais são token, nunca literal", () => {
    const { container } = render(<Mark />);
    for (const id of ["mark-sombra", "mark-lateral"]) {
      const el = container.querySelector(`[data-testid="${id}"]`);
      expect(el?.getAttribute("class")).toContain("fill-accent-pressed");
      // Nada de cor escrita no atributo.
      expect(el?.getAttribute("fill")).toBeNull();
    }
    expect(
      container.querySelector('[data-testid="mark-sombra"]')?.getAttribute("opacity"),
    ).toBe(String(MARK_SHADOW_OPACITY));
  });

  it("o topo é pintado pelo MESMO interpolador que pinta o campo", () => {
    const { container } = render(<Mark />);
    const stops = [...container.querySelectorAll("stop")];
    expect(stops).toHaveLength(MARK_GRADIENT_STOPS);
    stops.forEach((stop, i) => {
      const u = i / (MARK_GRADIENT_STOPS - 1);
      const t = MARK_TURBO_RANGE.from + u * (MARK_TURBO_RANGE.to - MARK_TURBO_RANGE.from);
      expect(stop.getAttribute("offset")).toBe(String(u));
      expect(stop.getAttribute("stop-color")).toBe(interpolateTurbo(t));
    });
    // Raso em cima, profundo embaixo — a mesma direção do herói.
    expect(MARK_TURBO_RANGE.from).toBeLessThan(MARK_TURBO_RANGE.to);
  });

  it("o topo referencia o degradê, e o degradê existe no mesmo svg", () => {
    const { container } = render(<Mark />);
    const fill = container
      .querySelector('[data-testid="mark-topo"]')
      ?.getAttribute("fill");
    expect(fill).toMatch(/^url\(#marca-topo-[A-Za-z0-9]+\)$/);
    const id = fill?.slice(5, -1) ?? "";
    expect(container.querySelector(`#${id}`)?.tagName.toLowerCase()).toBe(
      "lineargradient",
    );
  });

  it("duas marcas na mesma página não brigam pelo id do degradê", () => {
    const { container } = render(
      <>
        <Mark size={18} />
        <Mark size={200} />
      </>,
    );
    const ids = [...container.querySelectorAll("linearGradient")].map((g) => g.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it("é decoração: sempre `aria-hidden`, nunca focável", () => {
    const { container } = render(<Mark />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("focusable")).toBe("false");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("aceita classe extra sem perder o `shrink-0`", () => {
    const { container } = render(<Mark className="opacity-80" />);
    const cls = container.querySelector("svg")?.getAttribute("class") ?? "";
    expect(cls).toContain("shrink-0");
    expect(cls).toContain("opacity-80");
  });

  it("projects the same extruded mark for the primary wordmark", () => {
    const { container } = render(<Mark rotating />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("data-testid", "mark-solid");
    // The solid is triangulated, so it has many projected facets rather than
    // a planar logo pretending to rotate.
    expect(container.querySelectorAll("polygon").length).toBeGreaterThan(3);
  });

  it("changes the projected facets when the shared solid rotates", () => {
    const solid = getDefaultMarkSolid();
    const front = projectMarkSolid(solid, 0, 0.46);
    const turned = projectMarkSolid(solid, Math.PI / 2, 0.46);
    expect(front.length).toBe(solid.triangleCount);
    expect(turned.length).toBe(solid.triangleCount);
    expect(turned.map((face) => face.points)).not.toEqual(front.map((face) => face.points));
  });

  it("nenhuma cor proibida sai no DOM", () => {
    const { container } = render(<Mark size={200} />);
    expect(container.innerHTML).not.toMatch(
      /#(6366f1|5b5bd6|3e63dd|8b5cf6|8b8bf5|3b82f6)\b|rgba?\(\s*(?:99\s*,\s*102\s*,\s*241|91\s*,\s*91\s*,\s*214|62\s*,\s*99\s*,\s*221|139\s*,\s*92\s*,\s*246|139\s*,\s*139\s*,\s*245|59\s*,\s*130\s*,\s*246)\s*[,)]/i,
    );
  });
});
