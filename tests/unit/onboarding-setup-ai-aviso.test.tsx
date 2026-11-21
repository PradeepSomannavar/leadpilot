import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import type { CreateAgentResult } from "@/app/actions/onboarding/createDefaultAgent";

const createDefaultAgentMock = vi.fn<() => Promise<CreateAgentResult>>();
vi.mock("@/app/actions/onboarding/createDefaultAgent", () => ({
  createDefaultAgent: () => createDefaultAgentMock(),
  skipAi: vi.fn(),
}));

const toastWarning = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { warning: (m: string) => toastWarning(m), error: (m: string) => toastError(m), success: vi.fn() },
}));

import { SetupAiForm } from "@/app/onboarding/setup-ai/_form";

function montar() {
  return (
    <SetupAiForm
      capacidades={["Ver os clientes", "Mover o negócio no funil"]}
      conferencias={["Respect those who asked to stop"]}
    />
  );
}

async function enviar() {
  fireEvent.click(await screen.findByRole("button", { name: /Create and continue/i }));
}

afterEach(() => {
  cleanup();
  createDefaultAgentMock.mockReset();
  toastWarning.mockReset();
  toastError.mockReset();
});

describe("setup de IA: o que a tela diz quando o agente fica rascunho", () => {
  it("mostra o aviso, a causa e uma saída — em vez de nada", async () => {
    createDefaultAgentMock.mockResolvedValue({
      ok: true,
      agent_id: "agente-1",
      publish_error: "channel_sessions_list_failed: permission denied for table channel_sessions",
    });

    render(montar());
    await enviar();

    const aviso = await screen.findByRole("alert");
    expect(aviso).toHaveTextContent(/Draft/i);
    // A causa técnica aparece: quem instalou numa VPS é quem pode consertar.
    expect(aviso).toHaveTextContent(/permission denied for table channel_sessions/);
    // E há como sair do passo sem fingir que publicou.
    expect(screen.getByRole("button", { name: /Continue without publishing/i })).toBeInTheDocument();
    expect(toastWarning).toHaveBeenCalled();
  });

  it("caminho normal não inventa alarme", async () => {
    // O sucesso completo redireciona no servidor; a resposta que chega aqui sem
    // `publish_error` é a do agente publicado.
    createDefaultAgentMock.mockResolvedValue({ ok: true, agent_id: "agente-1" });

    render(montar());
    await enviar();

    await waitFor(() => expect(createDefaultAgentMock).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it("causa 'modelo': não acusa o WhatsApp, e diz o caminho real", async () => {
    createDefaultAgentMock.mockResolvedValue({
      ok: true,
      agent_id: "agente-1",
      publish_blocked_by: "modelo",
      provider: "openrouter",
    });

    render(montar());
    await enviar();

    const aviso = await screen.findByRole("alert");
    expect(aviso).toHaveTextContent(/Draft/i);
    // A causa certa, nomeando o provedor que a pessoa escolheu no instalador.
    expect(aviso).toHaveTextContent(/openrouter/i);
    // E NUNCA a causa errada: o número de WhatsApp não tem nada a ver com isto.
    expect(aviso).not.toHaveTextContent(/números de WhatsApp/i);
    expect(screen.getByRole("button", { name: /Continue without publishing/i })).toBeInTheDocument();
    expect(toastWarning).toHaveBeenCalled();
  });

  it("uma retentativa que dá certo apaga o aviso anterior", async () => {
    createDefaultAgentMock.mockResolvedValueOnce({
      ok: true,
      agent_id: "agente-1",
      publish_error: "channel_sessions_list_failed: connection refused",
    });
    render(montar());
    await enviar();
    await screen.findByRole("alert");

    createDefaultAgentMock.mockResolvedValueOnce({ ok: true, agent_id: "agente-1" });
    await enviar();

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
