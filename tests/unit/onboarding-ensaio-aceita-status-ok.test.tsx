import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TestarClient } from "@/app/onboarding/testar/_client";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/app/actions/onboarding/marcarTeste", () => ({
  marcarTesteFeito: vi.fn(),
  pularTeste: vi.fn(),
}));

const RESPOSTA = "Oi! Atendemos das 8h às 18h e o preço do plano é R$ 199.";

function ensaiarCom(payload: unknown) {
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

describe("ensaio do onboarding: o que conta como sucesso", () => {
  it('status "ok" (o que a rota devolve com candidato): mostra a resposta, sem erro', async () => {
    ensaiarCom({ data: { status: "ok", final_text: RESPOSTA } });

    expect(await screen.findByText(RESPOSTA)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it('status "completed": continua sendo sucesso', async () => {
    ensaiarCom({ data: { status: "completed", final_text: RESPOSTA } });

    expect(await screen.findByText(RESPOSTA)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it('status "failed": continua sendo erro, com o motivo à vista', async () => {
    ensaiarCom({
      data: {
        status: "failed",
        final_text: "",
        error_code: "preview_failed",
        error_message: "chave da empresa de IA sem saldo",
      },
    });

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toContain("It couldn't reply — and it's better to find that out now than with a real client.");
    expect(alerta.textContent).toContain("chave da empresa de IA sem saldo");
    expect(screen.queryByText(RESPOSTA)).toBeNull();
  });
});
