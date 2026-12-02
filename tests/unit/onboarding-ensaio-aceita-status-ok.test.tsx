import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TestarClient } from "@/app/onboarding/testar/_client";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/app/actions/onboarding/marcarTeste", () => ({
  marcarTesteFeito: vi.fn(),
  pularTeste: vi.fn(),
}));

const ANSWER = "Oi! Atendemos das 8h às 18h e o preço do plano é R$ 199.";

function rehearseWith(payload: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
    })),
  );
  render(<TestarClient nome="Ana" agenteId="ag-1" versaoId="ver-1" />);
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("onboarding essay: what counts as success", () => {
  it('"ok" status (what the route returns with candidate): shows the response, without error', async () => {
    rehearseWith({ data: { status: "ok", final_text: ANSWER } });

    expect(await screen.findByText(ANSWER)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it('"completed" status: continues to be success', async () => {
    rehearseWith({ data: { status: "completed", final_text: ANSWER } });

    expect(await screen.findByText(ANSWER)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it('"failed" status: continues to be an error, with the reason visible', async () => {
    rehearseWith({
      data: {
        status: "failed",
        final_text: "",
        error_code: "preview_failed",
        error_message: "chave da empresa de IA sem saldo",
      },
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("It couldn't reply — and it's better to find that out now than with a real client.");
    expect(alert.textContent).toContain("chave da empresa de IA sem saldo");
    expect(screen.queryByText(ANSWER)).toBeNull();
  });
});
