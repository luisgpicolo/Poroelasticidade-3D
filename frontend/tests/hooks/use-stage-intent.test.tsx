import { describe, it, expect, beforeEach, vi } from "vitest";
import { render } from "@testing-library/react";
import { useStageStore } from "@/lib/stores/stage";
import { useStageIntent } from "@/hooks/use-stage-intent";

const initial = useStageStore.getState();

function Probe({ specimen }: { specimen: "current" | "none" }) {
  useStageIntent({ specimen, hud: "full", surface: "transparent" });
  return null;
}

describe("useStageIntent", () => {
  beforeEach(() => useStageStore.setState(initial, true));

  it("aplica a intenção no mount", () => {
    render(<Probe specimen="current" />);
    const s = useStageStore.getState();
    expect(s.specimen).toBe("current");
    expect(s.hud).toBe("full");
    expect(s.intensity).toBe(1);
  });

  it("reaplica quando a intenção muda", () => {
    const { rerender } = render(<Probe specimen="current" />);
    rerender(<Probe specimen="none" />);
    expect(useStageStore.getState().intensity).toBeCloseTo(0.25);
  });

  it("não reaplica quando o objeto muda de identidade mas os valores não", () => {
    const spy = vi.fn();
    const original = useStageStore.getState().applyIntent;
    useStageStore.setState({ applyIntent: spy });

    function Estavel() {
      // objeto literal novo a cada render, mesmos valores
      useStageIntent({ specimen: "current", hud: "full", surface: "transparent" });
      return null;
    }

    const { rerender, unmount } = render(<Estavel />);
    expect(spy).toHaveBeenCalledTimes(1);
    rerender(<Estavel />);
    rerender(<Estavel />);
    expect(spy).toHaveBeenCalledTimes(1);

    // desmontar antes de restaurar para evitar re-render fora de act()
    unmount();
    useStageStore.setState({ applyIntent: original });
  });
});
