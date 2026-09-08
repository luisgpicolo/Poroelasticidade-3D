import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NumberField } from "@/app/solver/config-panel";

describe("NumberField", () => {
  it("formats idle values and accepts an unambiguous decimal comma while editing", () => {
    const onChange = vi.fn();
    render(<NumberField label="Load magnitude" value={1_000_000} onChange={onChange} />);

    const input = screen.getByRole("textbox", { name: "Load magnitude" });
    expect(input).toHaveValue("1,000,000");

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "1,25" } });
    fireEvent.blur(input);

    expect(onChange).toHaveBeenLastCalledWith(1.25);
  });

  it("marks the configuration invalid as soon as an edit cannot be parsed", () => {
    const onChange = vi.fn();
    render(<NumberField label="Total time" value={100} onChange={onChange} />);

    const input = screen.getByRole("textbox", { name: "Total time" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "not-a-number" } });

    expect(onChange).toHaveBeenLastCalledWith(Number.NaN);
  });
});
