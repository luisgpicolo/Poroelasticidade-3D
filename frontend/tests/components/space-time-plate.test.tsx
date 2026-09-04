import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { interpolateTurbo } from "d3-scale-chromatic";
import { resampleToPlate, type PlateGrid, type ProbeSeries } from "@/lib/resample";
import { useStageStore } from "@/lib/stores/stage";
import { SpaceTimePlate } from "@/components/analysis/space-time-plate";

/**
 * `values[z][t]` é `0..1` OU `NaN` (célula sem medição). Para exercitar o
 * ramo do `NaN` sem depender do estado do reamostrador, os testes de ausência
 * injetam uma grade pronta; todos os demais usam o reamostrador de verdade.
 */
const injected = vi.hoisted(() => ({ grid: null as PlateGrid | null }));

vi.mock("@/lib/resample", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/resample")>();
  return {
    ...actual,
    resampleToPlate: (...args: Parameters<typeof actual.resampleToPlate>) =>
      injected.grid ?? actual.resampleToPlate(...args),
  };
});

/**
 * Sonda real: saída de `computeTerzaghiAnalytical` (solver analítico do próprio
 * app) com `total_time: 1`, `time_steps: 4`, geometria e material padrão.
 * Cinco cotas da linha central (índices 0, 12, 24, 37 e 49 das 50 amostradas)
 * e os cinco passos gravados. Nenhum número aqui foi inventado.
 */
const fixture: ProbeSeries = {
  positions: [0, 0.24489795918367346, 0.4897959183673469, 0.7551020408163265, 1],
  timesteps: [
    {
      time: 0,
      step: 0,
      displacement_z: [0.0000464731, 0.0000349635, 0.0000236309, 0.0000113423, 0],
      pressure: [0, 340747.168, 322030.9288, 333273.4978, 322700.7162],
      von_mises: [750000, 548107.3029, 559196.6747, 552535.4525, 558799.8257],
    },
    {
      time: 0.25,
      step: 1,
      displacement_z: [0.0000564729, 0.0000416079, 0.00002756, 0.000013046, 0],
      pressure: [0, 72055.232, 133457.8701, 177641.622, 191576.7663],
      von_mises: [750000, 707307.2751, 670926.2119, 644747.339, 636490.766],
    },
    {
      time: 0.5,
      step: 2,
      displacement_z: [0.0000597332, 0.0000446293, 0.0000299003, 0.0000142678, 0],
      pressure: [0, 33031.3457, 61234.5063, 81587.7575, 88020.523],
      von_mises: [750000, 730428.9277, 713718.555, 701659.2537, 697847.8401],
    },
    {
      time: 0.75,
      step: 3,
      displacement_z: [0.0000612296, 0.0000460164, 0.0000309752, 0.0000148294, 0],
      pressure: [0, 15166.3303, 28115.8512, 37461.1287, 40414.7712],
      von_mises: [750000, 741013.9493, 733341.3581, 727804.2812, 726054.2481],
    },
    {
      time: 1,
      step: 4,
      displacement_z: [0.0000619167, 0.0000466532, 0.0000314688, 0.0000150872, 0],
      pressure: [0, 6963.637, 12909.4236, 17200.318, 18556.4861],
      von_mises: [750000, 745874.0451, 742351.1665, 739808.8116, 739005.282],
    },
  ],
};

const empty: ProbeSeries = { positions: [], timesteps: [] };

const initial = useStageStore.getState();

/** jsdom 26 não implementa `PointerEvent`; o tipo do evento é o que React lê. */
function firePointer(
  el: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  clientX: number,
) {
  fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX }));
}

/** jsdom devolve caixa zerada; a chapa precisa de largura para converter x → passo. */
function stubBox(el: Element, left: number, width: number) {
  el.getBoundingClientRect = () =>
    ({
      x: left,
      y: 0,
      left,
      top: 0,
      right: left + width,
      bottom: 356,
      width,
      height: 356,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe("SpaceTimePlate", () => {
  beforeEach(() => {
    injected.grid = null;
    useStageStore.setState(initial, true);
  });

  it("mostra estado honesto de vazio sem simulação", () => {
    render(<SpaceTimePlate probe={empty} />);
    expect(screen.getByText(/execute uma simulação/i)).toBeInTheDocument();
    expect(screen.queryByTestId("plate-cell")).not.toBeInTheDocument();
    expect(screen.queryByTestId("plate-cell-0-0")).not.toBeInTheDocument();
  });

  it("caso de controle: com dado real a chapa desenha células", () => {
    render(<SpaceTimePlate probe={fixture} />);
    expect(screen.queryByTestId("plate-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("plate-cell-0-0")).toBeInTheDocument();
    expect(screen.getByTestId("plate-cell-33-55")).toBeInTheDocument();
  });

  it("não inventa número quando não há dado", () => {
    render(<SpaceTimePlate probe={empty} />);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    // Controle: são exatamente as três leituras do rodapé (sonda, dissipado, t₉₀).
    expect(screen.getAllByText("—")).toHaveLength(3);
  });

  it("o cursor segue o passo da store", () => {
    act(() => {
      useStageStore.getState().setTotalSteps(100);
      useStageStore.getState().setTimestep(50);
    });
    render(<SpaceTimePlate probe={fixture} />);
    expect(screen.getByTestId("plate-cursor")).toHaveAttribute("data-step", "50");

    // Controle: o atributo acompanha a store, não é constante.
    act(() => useStageStore.getState().setTimestep(25));
    expect(screen.getByTestId("plate-cursor")).toHaveAttribute("data-step", "25");
  });

  it("a barra de cor sai do mesmo interpolador da chapa", () => {
    render(<SpaceTimePlate probe={fixture} />);
    const grid = resampleToPlate(fixture, "displacement", 56, 34);
    expect(grid).not.toBeNull();

    const first = screen.getByTestId("plate-cell-0-0").getAttribute("fill");
    const legendTop = screen.getByTestId("plate-legend-stop-1").getAttribute("stop-color");
    expect(first).toBeTruthy();
    expect(legendTop).toBeTruthy();

    // A célula é exatamente interpolateTurbo do valor normalizado da grade…
    expect(first).toBe(interpolateTurbo(grid!.values[0][0]));
    // …e a parada da legenda, interpolateTurbo do mesmo t (1 de 13 paradas).
    expect(legendTop).toBe(interpolateTurbo(1 / 12));

    // Controle: paradas distintas dão cores distintas — a asserção acima não
    // estaria comparando duas strings vazias iguais por acidente.
    expect(screen.getByTestId("plate-legend-stop-0").getAttribute("stop-color")).toBe(
      interpolateTurbo(0),
    );
    expect(
      screen.getByTestId("plate-legend-stop-12").getAttribute("stop-color"),
    ).not.toBe(interpolateTurbo(0));
  });

  it("arrastar o cursor escreve o passo na store", () => {
    act(() => useStageStore.getState().setTotalSteps(100));
    render(<SpaceTimePlate probe={fixture} />);

    const scrub = screen.getByTestId("plate-scrub");
    stubBox(scrub, 0, 610);

    act(() => firePointer(scrub, "pointerdown", 305));
    expect(useStageStore.getState().timestep).toBe(50);

    act(() => firePointer(scrub, "pointermove", 610));
    expect(useStageStore.getState().timestep).toBe(100);

    // Controle: solto o ponteiro, mover não escreve mais nada.
    act(() => firePointer(scrub, "pointerup", 610));
    act(() => firePointer(scrub, "pointermove", 0));
    expect(useStageStore.getState().timestep).toBe(100);
  });

  it("o cursor é operável pelo teclado e anuncia o passo", () => {
    act(() => {
      useStageStore.getState().setTotalSteps(100);
      useStageStore.getState().setTimestep(10);
    });
    render(<SpaceTimePlate probe={fixture} />);

    const scrub = screen.getByTestId("plate-scrub");
    expect(scrub).toHaveAttribute("role", "slider");
    expect(scrub).toHaveAttribute("aria-label");
    expect(scrub).toHaveAttribute("aria-valuenow", "10");

    fireEvent.keyDown(scrub, { key: "ArrowRight" });
    expect(useStageStore.getState().timestep).toBe(11);

    fireEvent.keyDown(scrub, { key: "End" });
    expect(useStageStore.getState().timestep).toBe(100);

    fireEvent.keyDown(scrub, { key: "Home" });
    expect(useStageStore.getState().timestep).toBe(0);

    // Controle: tecla sem ação não mexe no passo.
    fireEvent.keyDown(scrub, { key: "a" });
    expect(useStageStore.getState().timestep).toBe(0);
  });

  it("célula sem medição fica fora do Turbo", () => {
    injected.grid = {
      times: [0, 1],
      depths: [1, 0],
      values: [
        [0.5, NaN],
        [0.25, 0.75],
      ],
      min: 0,
      max: 1e6,
    };
    render(<SpaceTimePlate probe={fixture} nt={2} nz={2} />);

    const absent = screen.getByTestId("plate-cell-0-1");
    expect(absent).toHaveAttribute("data-absent", "true");
    expect(absent).toHaveAttribute("fill", "url(#plate-absent)");

    // Controle: a célula vizinha, essa com medição, sai do mesmo Turbo da legenda.
    const measured = screen.getByTestId("plate-cell-0-0");
    expect(measured).not.toHaveAttribute("data-absent");
    expect(measured).toHaveAttribute("fill", interpolateTurbo(0.5));
  });

  it("instante sem medição vira travessão, nunca zero nem NaN", () => {
    injected.grid = {
      times: [0, 1],
      depths: [1, 0],
      values: [
        [0.5, 0.6],
        [NaN, 0.75],
      ],
      min: 0,
      max: 1e6,
    };
    const view = render(<SpaceTimePlate probe={fixture} nt={2} nz={2} />);

    // A sonda lê a linha do meio, que no instante 0 não tem medição.
    expect(screen.getAllByText("—")).toHaveLength(3);
    expect(screen.queryByText("NaN")).not.toBeInTheDocument();
    expect(screen.getByTestId("plate-slice").getAttribute("points")).not.toContain("NaN");
    view.unmount();

    // Controle: grade sem buraco e com t₉₀ atingido — as três leituras viram
    // número, então o travessão acima veio da ausência, não do componente.
    injected.grid = {
      times: [0, 1],
      depths: [1, 0],
      values: [
        [1, 0.02],
        [1, 0.02],
      ],
      min: 0,
      max: 1e6,
    };
    render(<SpaceTimePlate probe={fixture} nt={2} nz={2} />);
    expect(screen.queryAllByText("—")).toHaveLength(0);
    expect(screen.getAllByText("1.00e+6").length).toBeGreaterThan(0);
  });

  it("a fatia lateral segue o instante sob o cursor", () => {
    act(() => useStageStore.getState().setTotalSteps(100));
    render(<SpaceTimePlate probe={fixture} />);

    const atStart = screen.getByTestId("plate-slice").getAttribute("points");
    act(() => useStageStore.getState().setTimestep(100));
    const atEnd = screen.getByTestId("plate-slice").getAttribute("points");

    expect(atStart).toBeTruthy();
    expect(atEnd).not.toBe(atStart);
  });
});
