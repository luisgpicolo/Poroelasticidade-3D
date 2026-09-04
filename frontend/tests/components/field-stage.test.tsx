import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

// Mock do react-three-fiber/drei — padrão de referência do repositório
// (ver tests/components/viewport-3d.test.tsx). O FieldStage não usa
// useFrame diretamente, mas o mock inclui o export por segurança caso
// alguma dependência transitiva o resolva.
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="three-canvas">{children}</div>
  ),
  useThree: () => ({ camera: { position: { set: vi.fn() }, lookAt: vi.fn() } }),
  useFrame: vi.fn(),
}));
vi.mock("@react-three/drei", () => ({
  OrbitControls: () => null,
  GizmoHelper: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  GizmoViewport: () => null,
  Grid: () => null,
}));

import { useStageStore } from "@/lib/stores/stage";
import { FieldStage } from "@/components/stage/field-stage";

const initial = useStageStore.getState();

describe("FieldStage", () => {
  beforeEach(() => useStageStore.setState(initial, true));

  it("monta exatamente um canvas", () => {
    render(<FieldStage />);
    expect(screen.getAllByTestId("three-canvas")).toHaveLength(1);
  });

  it("continua montado quando a rota fica sem corpo de prova", () => {
    render(<FieldStage />);
    useStageStore.getState().applyIntent({
      specimen: "none",
      hud: "none",
      surface: "glass-full",
    });
    expect(screen.getAllByTestId("three-canvas")).toHaveLength(1);
  });

  it("carrega a atmosfera junto", () => {
    render(<FieldStage />);
    expect(screen.getByTestId("atmosphere")).toBeInTheDocument();
  });
});
