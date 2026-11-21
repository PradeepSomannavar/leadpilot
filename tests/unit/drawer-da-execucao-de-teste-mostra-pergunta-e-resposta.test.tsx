import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("next/link", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { RunDetailDrawer } from "@/app/app/ai/agents/[id]/_components/RunDetailDrawer";

const PERGUNTA = "Vocês entregam em Campinas no sábado?";
const RESPOSTA = "Entregamos, sim: até as 18h.";
const PROPOSTA = {
  tool: "save_lead_note",
  arguments: { headline: "Prefere ligação à tarde" },
};

function linhaDeExecucao(porCima: Record<string, unknown>) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    agent_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    agent_version_id: null,
    conversation_id: null,
    contact_id: null,
    channel_session_id: null,
    inbound_message_id: null,
    outbound_message_id: null,
    status: "completed",
    abort_reason: null,
    error_code: null,
    error_message: null,
    tokens_in: 1234,
    tokens_out: 56,
    cost_cents: 7,
    latency_ms: 1250,
    steps_count: null,
    tool_calls: null,
    is_dry_run: true,
    started_at: "2026-11-12T13:00:00.000Z",
    completed_at: "2026-11-12T13:00:01.250Z",
    created_at: "2026-11-12T13:00:00.000Z",
    input_text: PERGUNTA,
    output_text: RESPOSTA,
    ...porCima,
  };
}

function desenhar(linha: Record<string, unknown>) {
  // O tipo do componente é o do hook; aqui chega o que a ROTA devolve.
  return render(
    <RunDetailDrawer
      run={linha as unknown as Parameters<typeof RunDetailDrawer>[0]["run"]}
      open
      onOpenChange={() => undefined}
    />,
  );
}

const formatarTokens = (n: number) => n.toLocaleString();

/** A célula (`div`) que desenha o rótulo e o par de contadores. */
const celulaDeTokens = () => screen.getByText("Tokens (in/out)").closest("div");

afterEach(() => {
  cleanup();
});

describe("drawer da execução de teste (#4426)", () => {
  it("mostra a mensagem enviada, a resposta da IA e mantém tokens, custo e latência", () => {
    desenhar(linhaDeExecucao({}));

    expect(screen.getByTestId("execucao-mensagem-do-teste")).toHaveTextContent(PERGUNTA);
    expect(screen.getByTestId("execucao-resposta-da-ia")).toHaveTextContent(RESPOSTA);

    expect(formatarTokens(1234), "o locale do runtime não agrupa 1234 — a régua perderia o poder de discriminar").not.toBe("1234");
    expect(celulaDeTokens()).toHaveTextContent(`${formatarTokens(1234)} / ${formatarTokens(56)}`);
    expect(screen.getByText("US$ 0.0700")).toBeInTheDocument();
    expect(screen.getByText("1.25s")).toBeInTheDocument();
    // E não sobra o vazio de antes.
    expect(screen.queryByText("No trace available.")).toBeNull();
  });

  it("desenha no trace a ação que o teste propôs", () => {
    desenhar(linhaDeExecucao({ tool_calls: [PROPOSTA] }));

    // O nome da ferramenta propostas aparece como passo do trace, e os
    // argumentos vão em JSON — o formato da prévia ({ tool, arguments }).
    expect(screen.getByText("save_lead_note")).toBeInTheDocument();
    expect(screen.getByText(/#1/)).toBeInTheDocument();
    expect(screen.getByText(/"Prefere ligação à tarde"/)).toBeInTheDocument();
    expect(screen.queryByText("No trace available.")).toBeNull();
  });

  it("execução real não herda texto nem passos de teste (controle positivo)", () => {
    desenhar(
      linhaDeExecucao({
        is_dry_run: false,
        contact_id: "33333333-3333-4333-8333-333333333333",
        input_text: null,
        output_text: null,
      }),
    );

    expect(screen.queryByTestId("execucao-mensagem-do-teste")).toBeNull();
    expect(screen.queryByTestId("execucao-resposta-da-ia")).toBeNull();
    expect(screen.queryByText(PERGUNTA)).toBeNull();
    expect(screen.queryByText(RESPOSTA)).toBeNull();
    expect(screen.queryByText("save_lead_note")).toBeNull();
    // Sem texto e sem passos, o trace continua dizendo o que dizia.
    expect(screen.getByText("No trace available.")).toBeInTheDocument();
    // E as métricas continuam na tela.
    expect(formatarTokens(1234), "o locale do runtime não agrupa 1234 — a régua perderia o poder de discriminar").not.toBe("1234");
    expect(celulaDeTokens()).toHaveTextContent(`${formatarTokens(1234)} / ${formatarTokens(56)}`);
  });
});
