import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InfoReport } from "@/components/info/info-report";

describe("InfoReport", () => {
  it("keeps the guide targets mounted and explains both compute paths", () => {
    const { container } = render(<InfoReport />);

    for (const target of [
      "info-overview",
      "info-navigation",
      "info-explorer",
      "info-equations",
      "info-references",
    ]) {
      expect(container.querySelector(`[data-guide=\"${target}\"]`)).toBeInTheDocument();
    }

    expect(screen.getByText("Hosted analytical")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "External FEM" }));
    expect(screen.getByRole("button", { name: "External FEM" })).toHaveAttribute("aria-pressed", "true");
  });

  it("filters chapter navigation with the report search", () => {
    render(<InfoReport />);
    fireEvent.change(screen.getByLabelText("Search chapters"), {
      target: { value: "Streamlit" },
    });
    expect(screen.getByRole("status")).toHaveTextContent("matched");
    expect(screen.getByRole("heading", { name: "Docker and backend services" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "The coupled physical model" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("heading", { name: "The coupled physical model" })).toBeInTheDocument();
    expect(document.querySelectorAll('[id="references"]')).toHaveLength(1);
    expect(document.querySelectorAll('[id="source-library"]')).toHaveLength(1);
  });

  /**
   * A numeração vinha do índice do array FILTRADO: buscar "Docker" mostrava a
   * pílula de navegação "08 Docker and backend services" e, logo abaixo, o
   * cabeçalho do mesmo capítulo como "01 · DEPLOYMENT AND OPERATIONS" — o
   * relatório contradizendo a própria numeração.
   */
  it("keeps each chapter's own number while the search filters the report", () => {
    render(<InfoReport />);

    const numberOf = (title: string) =>
      screen.getByRole("heading", { name: title }).previousElementSibling?.textContent ?? "";
    const dockerNumber = numberOf("Docker and backend services");
    expect(dockerNumber).toMatch(/^\d{2} · /);
    expect(dockerNumber).not.toMatch(/^01 ·/);

    fireEvent.change(screen.getByLabelText("Search chapters"), { target: { value: "Docker" } });

    expect(screen.getByRole("heading", { name: "Docker and backend services" })).toBeInTheDocument();
    expect(numberOf("Docker and backend services")).toBe(dockerNumber);
  });
});
