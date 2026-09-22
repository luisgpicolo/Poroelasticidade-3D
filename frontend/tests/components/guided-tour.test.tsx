import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";

const push = vi.fn();
const pathname = { value: "/solver" };

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.value,
  useRouter: () => ({ push }),
}));

import { GuidedTour, GuidedTourReplay } from "@/components/onboarding/guided-tour";
import { TOUR_CONTINUE_KEY, TOUR_STORAGE_KEY } from "@/lib/onboarding-tour";
import { clearResultTour, hasResultTour, requestResultTour } from "@/lib/tutorial-simulation";

vi.setConfig({ testTimeout: 15000 });

const RESULT_TARGETS = ["result-view", "result-fields", "result-timeline", "result-summary"];
const solverState = () => ({ canPrepare: true, canRun: true, running: false, error: null as string | null, progress: 0, prepare: vi.fn(() => true), run: vi.fn(), stop: vi.fn() });

const SOLVER_TARGETS = [
  "solver-reservoir",
  "reservoir-preview",
  "solver-materials",
  "solver-boundary",
  "solver-run",
  "solver-progress",
];

function targets(names: string[]) {
  return names.map((name) => <div key={name} data-tour={name}>Target: {name}</div>);
}

describe("GuidedTour", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearResultTour();
    push.mockReset();
    pathname.value = "/solver";
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("starts on the first scroll into the introduction, then respects Skip", async () => {
    pathname.value = "/";
    let notifyIntersection: (entries: Array<{ isIntersecting: boolean }>) => void = () => {};
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof notifyIntersection) { notifyIntersection = callback; }
      observe() {}
      disconnect() {}
    });
    try {
      render(<main data-testid="home-scroll" data-tour-scroll-root="home">
        <GuidedTourReplay />
        {targets(["home-introduction", "home-coupling", "home-workflow", "home-start-simulation"])}
        <GuidedTour mode="home" />
      </main>);
      act(() => notifyIntersection([{ isIntersecting: true }]));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      fireEvent.scroll(screen.getByTestId("home-scroll"), { target: { scrollTop: 100 } });
      expect(await screen.findByRole("dialog")).toHaveTextContent(/wet sponge/i);
      fireEvent.click(screen.getByRole("button", { name: /skip guided tour/i }));
      fireEvent.scroll(screen.getByTestId("home-scroll"), { target: { scrollTop: 200 } });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("replays after skip and does not change a simulation configuration", async () => {
    const backgroundAction = vi.fn();
    render(<><button type="button" onClick={backgroundAction}>Run behind tour</button><GuidedTourReplay />{targets(SOLVER_TARGETS)}<GuidedTour mode="solver" /></>);

    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    const replay = screen.getByRole("button", { name: /replay guide/i });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByTestId("tour-backdrop")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tour-backdrop"));
    expect(backgroundAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /skip guided tour/i }));
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBe("skipped");
    await waitFor(() => expect(document.activeElement).toBe(replay));

    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBe("skipped");
  });

  it("requires explicit preparation and a run, then waits for actual results", async () => {
    const solver = solverState();
    const view = (current = solver) => <><GuidedTourReplay />{targets(SOLVER_TARGETS)}<GuidedTour mode="solver" solver={current} /></>;
    const { rerender } = render(view());
    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    await screen.findByRole("dialog");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(solver.prepare).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /use example/i }));
    expect(solver.prepare).toHaveBeenCalledOnce();
    for (let index = 0; index < 3; index++) fireEvent.click(screen.getByRole("button", { name: /^next/i }));
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(solver.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /run my first simulation/i }));
    expect(solver.run).toHaveBeenCalledOnce();
    rerender(view({ ...solver, running: true, canRun: false, progress: 42 }));
    expect(screen.getByRole("button", { name: /running 42%/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /back/i })).toBeDisabled();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("button", { name: /running 42%/i }));
    expect(solver.run).toHaveBeenCalledOnce();
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBeNull();
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /stop simulation/i }));
    expect(solver.stop).toHaveBeenCalledOnce();
    requestResultTour("in-flight-result");
    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    expect(screen.getByRole("button", { name: /running 42%/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /skip guided tour/i }));
    expect(hasResultTour("in-flight-result")).toBe(false);
    expect(solver.stop).toHaveBeenCalledOnce();
  });

  it("allows retry after a failed run without completing the guide", async () => {
    const solver = solverState();
    const view = (current = solver) => <><GuidedTourReplay />{targets(SOLVER_TARGETS)}<GuidedTour mode="solver" solver={current} /></>;
    const { rerender } = render(view());
    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: /use example/i }));
    for (let index = 0; index < 3; index++) fireEvent.click(screen.getByRole("button", { name: /^next/i }));
    fireEvent.click(screen.getByRole("button", { name: /run my first simulation/i }));
    rerender(view({ ...solver, error: "Computation failed" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Computation failed");
    fireEvent.click(screen.getByRole("button", { name: /retry simulation/i }));
    expect(solver.run).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBeNull();
  });

  it("continues only for the ready guided result and returns home after all result steps", async () => {
    pathname.value = "/simulations/fem-first";
    requestResultTour("fem-first");
    const view = (id: string, ready: boolean) => <>{targets(RESULT_TARGETS)}<GuidedTour mode="results" resultId={id} resultReady={ready} /></>;
    const { rerender } = render(view("another-id", true));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    rerender(view("fem-first", false));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    rerender(view("fem-first", true));
    await screen.findByRole("dialog");
    for (let index = 0; index < 3; index++) fireEvent.click(screen.getByRole("button", { name: /^next/i }));
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /finish and return home/i }));
    expect(push).toHaveBeenCalledWith("/");
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBe("completed");
    expect(hasResultTour("fem-first")).toBe(false);
  });

  it("skips a result guide without reopening it or forcing navigation", async () => {
    pathname.value = "/simulations/fem-skip";
    requestResultTour("fem-skip");
    render(<>{targets(RESULT_TARGETS)}<GuidedTour mode="results" resultId="fem-skip" resultReady /></>);
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: /skip guided tour/i }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(hasResultTour("fem-skip")).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  it("lets a keyboard user leave the dialog with Escape", async () => {
    render(<><GuidedTourReplay />{targets(SOLVER_TARGETS)}<GuidedTour mode="solver" /></>);
    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    await screen.findByRole("dialog");

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBe("skipped");
  });

  it("hands off from the home guide to solver without running a calculation", async () => {
    pathname.value = "/";
    const homeTargets = ["home-introduction", "home-coupling", "home-workflow", "home-start-simulation"];
    render(<><GuidedTourReplay />{targets(homeTargets)}<GuidedTour mode="home" /></>);

    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    await screen.findByRole("dialog");
    for (let index = 0; index < homeTargets.length - 1; index += 1) {
      fireEvent.click(screen.getByRole("button", { name: /^next/i }));
    }
    fireEvent.click(screen.getByRole("button", { name: /continue setup/i }));

    expect(push).toHaveBeenCalledWith("/solver");
    expect(sessionStorage.getItem(TOUR_CONTINUE_KEY)).toBe("solver");
    // O guia da home é marcado como visto NO handoff. Enquanto o status ficava
    // nulo, `canAutoStartTour` reabria o guia no passo 1 durante os segundos
    // que a rota /solver leva para montar (auditoria: a URL permaneceu "/" por
    // mais de 8 s com o balão de volta em "01 / THE PHYSICAL IDEA"), e quem
    // abandonasse o fluxo no /solver via o guia da home de novo na visita
    // seguinte. O guia do solver é retomado pelo pedido em sessionStorage,
    // que continua valendo.
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBe("completed");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("falls back to a full navigation when the client-side push never lands", async () => {
    // Medido no navegador: com o guia aberto, `router.push` busca a rota (sai a
    // requisição RSC) e a transição nunca é confirmada — a URL ficava em "/" e
    // "Continue setup" só fechava o balão. O mock de `useRouter` não reproduz
    // isso, então o que este teste prende é a REDE DE SEGURANÇA: se a URL não
    // mudou pouco depois, o guia navega pelo navegador.
    pathname.value = "/";
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...original, pathname: "/", assign },
    });
    vi.useFakeTimers();
    try {
      const homeTargets = ["home-introduction", "home-coupling", "home-workflow", "home-start-simulation"];
      render(<><GuidedTourReplay />{targets(homeTargets)}<GuidedTour mode="home" /></>);
      fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
      act(() => { vi.advanceTimersByTime(50); });
      for (let index = 0; index < homeTargets.length - 1; index += 1) {
        fireEvent.click(screen.getByRole("button", { name: /^next/i }));
      }
      fireEvent.click(screen.getByRole("button", { name: /continue setup/i }));

      expect(push).toHaveBeenCalledWith("/solver");
      expect(assign).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(1000); });
      expect(assign).toHaveBeenCalledWith("/solver");
    } finally {
      vi.useRealTimers();
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });

  it("does not reload when the client-side navigation did land", async () => {
    pathname.value = "/";
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...original, pathname: "/", assign },
    });
    vi.useFakeTimers();
    try {
      const homeTargets = ["home-introduction", "home-coupling", "home-workflow", "home-start-simulation"];
      render(<><GuidedTourReplay />{targets(homeTargets)}<GuidedTour mode="home" /></>);
      fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
      act(() => { vi.advanceTimersByTime(50); });
      for (let index = 0; index < homeTargets.length - 1; index += 1) {
        fireEvent.click(screen.getByRole("button", { name: /^next/i }));
      }
      fireEvent.click(screen.getByRole("button", { name: /continue setup/i }));
      // A navegação client-side aconteceu: a URL já é a de destino.
      (window.location as unknown as { pathname: string }).pathname = "/solver";
      act(() => { vi.advanceTimersByTime(1000); });

      expect(assign).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });

  it("keeps the home handoff across solver remounts until the example is accepted", async () => {
    pathname.value = "/";
    const home = render(<><GuidedTourReplay />{targets(["home-introduction", "home-coupling", "home-workflow", "home-start-simulation"])}<GuidedTour mode="home" /></>);
    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    await screen.findByRole("dialog");
    for (let index = 0; index < 3; index++) fireEvent.click(screen.getByRole("button", { name: /^next/i }));
    fireEvent.click(screen.getByRole("button", { name: /continue setup/i }));
    home.unmount();
    pathname.value = "/solver";
    const solver = solverState();
    const scene = <StrictMode>{targets(SOLVER_TARGETS)}<GuidedTour mode="solver" solver={solver} /></StrictMode>;
    const firstMount = render(scene);
    await screen.findByRole("dialog");
    expect(sessionStorage.getItem(TOUR_CONTINUE_KEY)).toBe("solver");
    firstMount.unmount();
    render(scene);
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: /use example/i }));
    expect(solver.prepare).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem(TOUR_CONTINUE_KEY)).toBeNull();
    expect(solver.run).not.toHaveBeenCalled();
  });
});
