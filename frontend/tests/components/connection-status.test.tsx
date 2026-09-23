/**
 * O indicador de WebSocket é cromo global: aparece em qualquer rota com o palco
 * conectado, e escrevia "Conectado", "Reconectando…" e "Desconectado" — as
 * únicas três palavras em português que sobraram na interface (CLAUDE.md:
 * todo texto visível é em inglês).
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ConnectionStatus } from "@/components/connection-status";

describe("ConnectionStatus", () => {
  it.each([
    ["connected", "Connected"],
    ["connecting", "Reconnecting…"],
    ["disconnected", "Disconnected"],
    ["error", "Connection error"],
  ] as const)("labels %s in English", (state, label) => {
    render(<ConnectionStatus state={state} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("ships no Portuguese label", () => {
    const { container } = render(
      <>
        <ConnectionStatus state="connected" />
        <ConnectionStatus state="connecting" />
        <ConnectionStatus state="disconnected" />
      </>,
    );
    expect(container.textContent).not.toMatch(/Conectado|Reconectando|Desconectado/);
  });
});
