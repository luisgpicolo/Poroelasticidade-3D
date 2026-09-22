import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pathname = { value: "/dashboard" };

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.value,
}));

vi.mock("@/lib/tutorial-simulation", () => ({
  hasResultTour: () => false,
}));

import {
  WorkspaceGuide,
  WorkspaceGuideReplay,
  getWorkspaceGuideSteps,
} from "@/components/onboarding/workspace-guide";

describe("WorkspaceGuide", () => {
  beforeEach(() => {
    localStorage.clear();
    pathname.value = "/dashboard";
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("defines a route-specific dashboard orientation around real controls", () => {
    expect(getWorkspaceGuideSteps("/dashboard")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ target: "dashboard-overview" }),
        expect.objectContaining({ target: "dashboard-recent" }),
      ]),
    );
  });

  it("provides a report walkthrough from overview to equations and references", async () => {
    pathname.value = "/info";
    const steps = getWorkspaceGuideSteps(pathname.value);
    render(<><WorkspaceGuideReplay />{steps.map(step => <section key={step.target} data-guide={step.target}>{step.title}</section>)}<WorkspaceGuide /></>);
    expect(await screen.findByRole("dialog", { name: "info guide" })).toBeInTheDocument();
    expect(steps.map(step => step.target)).toEqual(["info-overview", "info-navigation", "info-explorer", "info-equations", "info-references"]);
    for (let i = 0; i < steps.length - 1; i++) {
      fireEvent.click(screen.getByRole("button", { name: "Next", exact: true }));
    }
    expect(screen.getByRole("heading", { name: "Read the original sources" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("opens once for a new workspace route and returns focus to replay after escape", async () => {
    render(
      <>
        <WorkspaceGuideReplay />
        <section data-guide="dashboard-overview">Overview</section>
        <section data-guide="dashboard-recent">Recent</section>
        <section data-guide="dashboard-system">System</section>
        <WorkspaceGuide />
      </>,
    );

    expect(await screen.findByRole("dialog", { name: /dashboard guide/i })).toBeInTheDocument();
    const replay = screen.getByRole("button", { name: /show guide for this view/i });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(replay));
  });

  it("does not compete with the dedicated home, solver, or first-result guides", () => {
    expect(getWorkspaceGuideSteps("/")).toEqual([]);
    expect(getWorkspaceGuideSteps("/solver")).toEqual([]);
  });

  it("forwards header replay to the dedicated solver guide without mounting a second guide", () => {
    pathname.value = "/solver";
    const dedicatedReplay = vi.fn();
    window.addEventListener("poro3d:replay-guided-tour", dedicatedReplay);
    try {
      render(<><WorkspaceGuideReplay /><WorkspaceGuide /></>);
      fireEvent.click(screen.getByRole("button", { name: /show guide for this view/i }));
      expect(dedicatedReplay).toHaveBeenCalledOnce();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    } finally {
      window.removeEventListener("poro3d:replay-guided-tour", dedicatedReplay);
    }
  });

  it("replays a closed workspace guide on demand", async () => {
    render(<><WorkspaceGuideReplay /><section data-guide="dashboard-overview" /><section data-guide="dashboard-recent" /><section data-guide="dashboard-system" /><WorkspaceGuide /></>);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /show guide for this view/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("waits for a delayed route anchor instead of abandoning the first-visit guide", async () => {
    const view = render(<><WorkspaceGuideReplay /><WorkspaceGuide /></>);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    view.rerender(<><WorkspaceGuideReplay /><section data-guide="dashboard-overview" /><WorkspaceGuide /></>);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("adopts the steps whose panels only arrive after the data loads", async () => {
    // FE-A-11: a lista de passos era congelada no start, então /surrogate abria
    // "1 / 1" (de 3) e /optimization "2 / 3" — os alvos que ainda não existiam
    // sumiam do guia para sempre. O guia fica numa posição fixa da árvore para
    // que o rerender adicione painéis SEM remontá-lo (o que reiniciaria o guia
    // e esconderia justamente o defeito).
    function Harness({ loaded }: { loaded: boolean }) {
      return (
        <>
          <WorkspaceGuideReplay />
          <WorkspaceGuide />
          <section data-guide="dashboard-overview">Overview</section>
          {loaded ? <section data-guide="dashboard-recent">Recent</section> : null}
          {loaded ? <section data-guide="dashboard-system">System</section> : null}
        </>
      );
    }

    const view = render(<Harness loaded={false} />);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("1 / 1")).toBeInTheDocument();

    view.rerender(<Harness loaded />);

    await waitFor(() => expect(screen.getByText("1 / 3")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Next", exact: true }));
    expect(screen.getByRole("heading", { name: "Open a saved result" })).toBeInTheDocument();
  });

  it("keeps the current step anchored when an earlier panel appears late", async () => {
    function Harness({ loaded }: { loaded: boolean }) {
      return (
        <>
          <WorkspaceGuideReplay />
          <WorkspaceGuide />
          <section data-guide="dashboard-recent">Recent</section>
          {loaded ? <section data-guide="dashboard-overview">Overview</section> : null}
        </>
      );
    }

    const view = render(<Harness loaded={false} />);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Open a saved result" })).toBeInTheDocument();

    view.rerender(<Harness loaded />);

    // O passo continua o mesmo; só o contador reconhece o passo que nasceu antes.
    await waitFor(() => expect(screen.getByText("2 / 2")).toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "Open a saved result" })).toBeInTheDocument();
  });

  it("keeps the global guide inert on Solver while its dedicated guide owns the route", async () => {
    pathname.value = "/solver";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<><WorkspaceGuideReplay /><WorkspaceGuide /></>);
      await new Promise((resolve) => window.setTimeout(resolve, 30));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(error).not.toHaveBeenCalledWith(expect.stringMatching(/maximum update depth/i));
    } finally {
      error.mockRestore();
    }
  });
});
