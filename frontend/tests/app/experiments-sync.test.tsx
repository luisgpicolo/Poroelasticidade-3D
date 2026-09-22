/**
 * "Sync Results" respondia com silêncio.
 *
 * A rota devolve HTTP 200 com
 * `{"status":"ok","message":"No experiments to sync — experiment tracking
 * (MLflow) requires the Python backend."}` — a mensagem existia e era jogada
 * fora, porque o manipulador só mostrava algo quando `status !== "ok"`. Para
 * quem clica, um botão que não responde é indistinguível de um botão quebrado.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));

import ExperimentsPage from "@/app/experiments/page";

const EMPTY_INDEX = {
  status: "ok",
  experiments: [],
  summary: null,
};

const SYNC_MESSAGE = "No experiments to sync — experiment tracking (MLflow) requires the Python backend.";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) =>
    new Response(
      JSON.stringify(init?.method === "POST" ? { status: "ok", message: SYNC_MESSAGE } : EMPTY_INDEX),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ),
  ));
});

describe("experiments — Sync Results", () => {
  it("shows the message the route returned, even on success", async () => {
    render(<ExperimentsPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: /sync results/i })).toBeEnabled());

    expect(screen.queryByText(SYNC_MESSAGE)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /sync results/i }));

    const notice = await screen.findByText(SYNC_MESSAGE);
    expect(notice).toHaveAttribute("role", "status");
  });
});
