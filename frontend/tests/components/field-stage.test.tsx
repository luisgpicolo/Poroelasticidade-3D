import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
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
  Environment: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="stage-environment">{children}</div>
  ),
  Lightformer: () => null,
  Grid: () => null,
  Html: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

// A `VtkScene` real já é testada como unidade própria (é a cena extraída do
// viewer, com three.js de verdade). Aqui interessa a decisão do palco: SE ela
// entra em cena e COM QUAIS valores — por isso ela vira uma sonda de props.
vi.mock("@/components/viewer/vtk-viewer", () => ({
  AXIS_TRIAD: ["#e5484d", "#4ade80", "#60a5fa"],
  AXIS_LABEL_COLOR: "#f0f0f2",
  ReferenceGrid: () => null,
  VtkScene: (props: {
    meshData: { vertices: number[] };
    activeField: string;
    currentStepIndex: number;
    zScale: number;
    showWireframe: boolean;
    showXray: boolean;
    clippingPlanes: unknown;
    scaledBounds: { size: [number, number, number] } | null;
  }) => (
    <div
      data-testid="vtk-scene"
      data-field={props.activeField}
      data-step={String(props.currentStepIndex)}
      data-zscale={String(props.zScale)}
      data-wireframe={String(props.showWireframe)}
      data-xray={String(props.showXray)}
      data-clip={props.clippingPlanes === null ? "none" : "set"}
      data-vertices={String(props.meshData.vertices.length)}
      data-scaled-z={String(props.scaledBounds?.size[2])}
    />
  ),
}));

const { getSimulationMesh } = vi.hoisted(() => ({
  getSimulationMesh: vi.fn(),
}));
vi.mock("@/lib/api-client", () => ({
  apiClient: { getSimulationMesh },
}));

import { useStageStore } from "@/lib/stores/stage";
import { FieldStage } from "@/components/stage/field-stage";

const initial = useStageStore.getState();

/** Laje achatada (100 × 100 × 1) — o caso que dispara exagero vertical 20×. */
const FLAT_MESH = {
  vertices: [
    0, 0, 0, 100, 0, 0, 100, 100, 0, 0, 100, 0, 0, 0, 1, 100, 0, 1, 100, 100, 1,
    0, 100, 1,
  ],
  cells: [3, 0, 1, 2, 3, 0, 2, 3],
  time_steps: [0, 1],
  fields: {
    displacement: [
      [0, 0, 0, 0, 0, 0, 0, 0],
      [1, 1, 1, 1, 1, 1, 1, 1],
    ],
    von_mises: [
      [0, 0, 0, 0, 0, 0, 0, 0],
      [2, 2, 2, 2, 2, 2, 2, 2],
    ],
  },
};

/** Cubo 1 × 1 × 1 — sem achatamento, exagero permanece 1×. */
const CUBE_MESH = {
  vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
  cells: [3, 0, 1, 2],
  time_steps: [0],
  fields: { pressure: [[0, 0, 0, 0, 0, 0, 0, 0]] },
};

function comSimulacao(id = "sim-1") {
  useStageStore.setState({
    simulationId: id,
    specimen: "current",
    hud: "full",
    surface: "transparent",
    intensity: 1,
  });
}

describe("FieldStage", () => {
  beforeEach(() => {
    useStageStore.setState(initial, true);
    getSimulationMesh.mockReset();
    getSimulationMesh.mockResolvedValue(FLAT_MESH);
  });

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

  it("mantem o fundo AMOLED sem textura", () => {
    render(<FieldStage />);
    expect(screen.queryByTestId("atmosphere")).not.toBeInTheDocument();
  });

  /* ── Malha real ───────────────────────────────────────────────────── */

  it("sem simulação na store, a cena fica ociosa e nada é pedido à API", () => {
    render(<FieldStage />);
    expect(screen.queryByTestId("vtk-scene")).not.toBeInTheDocument();
    expect(screen.getByTestId("field-stage")).toHaveAttribute(
      "data-stage-mesh",
      "idle",
    );
    expect(getSimulationMesh).not.toHaveBeenCalled();
  });

  it("com simulação na store, desenha a malha real dentro do MESMO canvas", async () => {
    comSimulacao();
    render(<FieldStage />);

    const scene = await screen.findByTestId("vtk-scene");
    expect(getSimulationMesh).toHaveBeenCalledWith("sim-1");
    expect(scene).toHaveAttribute("data-vertices", "24");
    expect(screen.getAllByTestId("three-canvas")).toHaveLength(1);
    expect(screen.getByTestId("field-stage")).toHaveAttribute(
      "data-stage-mesh",
      "loaded",
    );
  });

  it("respeita specimen 'none': nem pede a malha, mesmo com simulação na store", () => {
    useStageStore.setState({ simulationId: "sim-1" });
    useStageStore.getState().applyIntent({
      specimen: "none",
      hud: "none",
      surface: "glass-full",
    });
    render(<FieldStage />);
    expect(getSimulationMesh).not.toHaveBeenCalled();
    expect(screen.queryByTestId("vtk-scene")).not.toBeInTheDocument();
  });

  it("traduz o campo da store para a chave do payload (vonMises → von_mises)", async () => {
    comSimulacao();
    useStageStore.setState({ field: "vonMises" });
    render(<FieldStage />);
    const scene = await screen.findByTestId("vtk-scene");
    expect(scene).toHaveAttribute("data-field", "von_mises");
  });

  it("cai no primeiro campo disponível quando o campo pedido não existe na malha", async () => {
    getSimulationMesh.mockResolvedValue(CUBE_MESH);
    comSimulacao();
    render(<FieldStage />);
    const scene = await screen.findByTestId("vtk-scene");
    // store pede "displacement"; esta malha só traz "pressure"
    expect(scene).toHaveAttribute("data-field", "pressure");
  });

  it("repassa o passo de tempo da store como quadro corrente", async () => {
    comSimulacao();
    useStageStore.setState({ totalSteps: 1 });
    render(<FieldStage />);
    const scene = await screen.findByTestId("vtk-scene");
    expect(scene).toHaveAttribute("data-step", "0");

    act(() => useStageStore.getState().setTimestep(1));
    await waitFor(() =>
      expect(screen.getByTestId("vtk-scene")).toHaveAttribute("data-step", "1"),
    );
  });

  it("publica o exagero vertical automático na store e o aplica na cena", async () => {
    comSimulacao();
    render(<FieldStage />);
    await screen.findByTestId("vtk-scene");
    await waitFor(() =>
      expect(useStageStore.getState().zExaggeration).toBe(20),
    );
    const scene = screen.getByTestId("vtk-scene");
    expect(scene).toHaveAttribute("data-zscale", "20");
    // caixa enquadrada já vem esticada em Z (1 × 20)
    expect(scene).toHaveAttribute("data-scaled-z", "20");
  });

  it("mantém exagero 1× num cubo (sem achatamento)", async () => {
    getSimulationMesh.mockResolvedValue(CUBE_MESH);
    comSimulacao();
    render(<FieldStage />);
    await screen.findByTestId("vtk-scene");
    expect(useStageStore.getState().zExaggeration).toBe(1);
  });

  it("herda os padrões do viewer para malha/raio-X/corte", async () => {
    comSimulacao();
    render(<FieldStage />);
    const scene = await screen.findByTestId("vtk-scene");
    expect(scene).toHaveAttribute("data-wireframe", "false");
    expect(scene).toHaveAttribute("data-xray", "false");
    expect(scene).toHaveAttribute("data-clip", "none");
  });

  /* Restrição 2 — ausência de dado é travessão, nunca silêncio com cara de
     vazio legítimo. "Não consegui carregar" e "não há nada para mostrar" não
     podem desenhar a mesma tela: o teste anterior afirmava `"idle"` na falha e
     cimentava exatamente esse silêncio. */
  it("falha ao carregar não inventa geometria E não finge ocioso: diz que a malha falhou", async () => {
    getSimulationMesh.mockRejectedValue(new Error("sem malha"));
    comSimulacao();
    render(<FieldStage />);
    await waitFor(() => expect(getSimulationMesh).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByTestId("field-stage")).toHaveAttribute(
        "data-stage-mesh",
        "error",
      ),
    );
    expect(screen.queryByTestId("vtk-scene")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("three-canvas")).toHaveLength(1);

    // O estado é legível na tela, não só num atributo de dados invisível.
    const aviso = screen.getByTestId("stage-mesh-failure");
    expect(aviso).toHaveTextContent(/unable to load this simulation's mesh/i);
    expect(aviso).toHaveTextContent(/sem malha/i);
    // E o palco não ganha alvo de clique novo: o z0 continua sendo do canvas.
    expect(aviso).toHaveClass("pointer-events-none");
  });

  it("malha sem simulação em cena continua ociosa — vazio legítimo não vira erro", () => {
    render(<FieldStage />);
    expect(screen.getByTestId("field-stage")).toHaveAttribute(
      "data-stage-mesh",
      "idle",
    );
    expect(screen.queryByTestId("stage-mesh-failure")).not.toBeInTheDocument();
  });

  /* Malha truncada (payload velho no localStorage, escrita que estourou a
     cota): tinha `vertices`, era rotulada "loaded" e ia lançar `TypeError` ao
     indexar `fields[activeField]` dentro do `<Canvas>` do layout raiz. */
  it("malha truncada (sem campos) não entra em cena e é reportada como falha", async () => {
    getSimulationMesh.mockResolvedValue({
      vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0],
      cells: [3, 0, 1, 2],
      time_steps: [0],
      fields: {},
    });
    comSimulacao();
    render(<FieldStage />);
    await waitFor(() => expect(getSimulationMesh).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByTestId("field-stage")).toHaveAttribute(
        "data-stage-mesh",
        "error",
      ),
    );
    expect(screen.queryByTestId("vtk-scene")).not.toBeInTheDocument();
    expect(screen.getByTestId("stage-mesh-failure")).toHaveTextContent(
      /incomplete mesh/i,
    );
  });

  it("malha sem células também é falha, não palco carregado vazio", async () => {
    getSimulationMesh.mockResolvedValue({
      vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0],
      cells: [],
      time_steps: [0],
      fields: { pressure: [[0, 0, 0]] },
    });
    comSimulacao();
    render(<FieldStage />);
    await waitFor(() =>
      expect(screen.getByTestId("field-stage")).toHaveAttribute(
        "data-stage-mesh",
        "error",
      ),
    );
    expect(screen.queryByTestId("vtk-scene")).not.toBeInTheDocument();
  });

  it("limpar a simulação devolve o palco ao estado ocioso, sem remontar o canvas", async () => {
    comSimulacao();
    render(<FieldStage />);
    await screen.findByTestId("vtk-scene");

    act(() => useStageStore.getState().setSimulation(null));
    await waitFor(() =>
      expect(screen.queryByTestId("vtk-scene")).not.toBeInTheDocument(),
    );
    expect(screen.getAllByTestId("three-canvas")).toHaveLength(1);
  });

  it("um único ambiente de luz, o mesmo para a cena ociosa e para a malha", async () => {
    render(<FieldStage />);
    expect(screen.getAllByTestId("stage-environment")).toHaveLength(1);
    act(() => comSimulacao());
    await screen.findByTestId("vtk-scene");
    expect(screen.getAllByTestId("stage-environment")).toHaveLength(1);
  });
});
