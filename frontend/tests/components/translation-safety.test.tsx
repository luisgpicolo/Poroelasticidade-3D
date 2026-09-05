import React, { createRef, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Loader2, Play } from "lucide-react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Button } from "@/components/ui/button";
import { ErrorBoundary } from "@/components/error-boundary";

/** Reproduce the translator's DOM replacement, including inside safe spans. */
function replaceTextAsTranslator(element: HTMLElement) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Node[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.textContent?.trim()) nodes.push(node);
  }
  for (const text of nodes) {
    const wrapper = document.createElement("font");
    wrapper.textContent = text.textContent;
    text.parentNode!.replaceChild(wrapper, text);
  }
  expect(nodes).toHaveLength(1);
}

function LoadingButton({ unsafe = false }: { unsafe?: boolean }) {
  const [busy, setBusy] = useState(false);
  const contents = <>{busy ? <Loader2 /> : <Play />}{busy ? "Running" : "Run"}</>;
  // The control reproduces the old sibling Text node. The real Button gets
  // direct children, exactly as the training/prediction call sites do.
  return unsafe
    ? <button onClick={() => setBusy(!busy)}>{contents}</button>
    : <Button onClick={() => setBusy(!busy)}>{busy ? <Loader2 /> : <Play />}{busy ? "Running" : "Run"}</Button>;
}

afterEach(() => vi.restoreAllMocks());

describe("browser translation and loading controls", () => {
  it("reproduces insertBefore with the old unwrapped text as a positive control", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const insert = vi.spyOn(Node.prototype, "insertBefore");
    let failure: Error | null = null;
    render(<ErrorBoundary fallback={(error) => { failure = error; return <p>DOM failure</p>; }}><LoadingButton unsafe /></ErrorBoundary>);
    const button = screen.getByRole("button", { name: "Run" });
    replaceTextAsTranslator(button);
    fireEvent.click(button);
    expect(screen.getByText("DOM failure")).toBeTruthy();
    expect(failure).toMatchObject({ name: "NotFoundError" });
    expect(insert.mock.results.some((result) => result.type === "throw" && result.value === failure)).toBe(true);
  });

  it("survives translation before both loading and completion", () => {
    render(<ErrorBoundary fallback={<p>DOM failure</p>}><LoadingButton /></ErrorBoundary>);
    const button = screen.getByRole("button", { name: "Run" });
    replaceTextAsTranslator(button);
    fireEvent.click(button);
    const running = screen.getByRole("button", { name: "Running" });
    replaceTextAsTranslator(running);
    fireEvent.click(running);
    expect(screen.getByRole("button", { name: "Run" })).toBe(button);
    expect(screen.queryByText("DOM failure")).toBeNull();
  });

  it("preserves ref, click behavior, zero-valued children and existing markup", () => {
    const ref = createRef<HTMLButtonElement>();
    const click = vi.fn();
    render(<Button ref={ref} onClick={click} aria-label="Count"><Play />{0}<strong>items</strong></Button>);
    const button = screen.getByRole("button", { name: "Count" });
    expect(ref.current).toBe(button);
    expect(button.textContent).toBe("0items");
    expect(button.querySelector("strong")?.textContent).toBe("items");
    fireEvent.click(button);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("ships the translation opt-out in the first server document", () => {
    const root = readFileSync(resolve(__dirname, "../../src/app/layout.tsx"), "utf8");
    expect(root).toMatch(/<html\b[^>]*lang="en"[^>]*translate="no"[^>]*className="notranslate"/);
    expect(root).toMatch(/other:\s*\{\s*google:\s*"notranslate"/);
  });

  it("also protects native solver buttons beside changing icons", () => {
    const controls = readFileSync(resolve(__dirname, "../../src/app/solver/run-controls.tsx"), "utf8");
    expect(controls).toContain('<span>{running ? "Simulation running..." : "Run Simulation"}</span>');
    expect(controls).toContain('<span>{isBatchRunning ? "Running batch..." : "Run All 4 Elements"}</span>');
  });
});
