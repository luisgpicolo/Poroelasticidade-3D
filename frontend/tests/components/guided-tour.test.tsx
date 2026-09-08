import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const pathname = { value: "/solver" };

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.value,
  useRouter: () => ({ push }),
}));

import { GuidedTour, GuidedTourReplay } from "@/components/onboarding/guided-tour";
import { TOUR_CONTINUE_KEY, TOUR_STORAGE_KEY } from "@/lib/onboarding-tour";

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
    expect(await screen.findByRole("dialog")).toHaveTextContent(/start from a documented field/i);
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

  it("completes only after the final solver explanation", async () => {
    render(<><GuidedTourReplay />{targets(SOLVER_TARGETS)}<GuidedTour mode="solver" /></>);
    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    await screen.findByRole("dialog");

    for (let index = 0; index < SOLVER_TARGETS.length - 1; index += 1) {
      fireEvent.click(screen.getByRole("button", { name: /^next/i }));
    }
    expect(screen.getByRole("button", { name: /finish guide/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /finish guide/i }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBe("completed");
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
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBeNull();
  });
});
