import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const AGENT = "44444444-4444-4444-8444-444444444444";
const VERSION = {
  id: "55555555-5555-4555-8555-555555555555",
  version_number: 3,
  status: "published",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  channel_session_id: null,
} as never;

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

import {
  TestPanel,
  historicoDaConversa,
} from "@/app/app/ai/agents/[id]/_components/TestPanel";

const AGENT_ROW = { id: AGENT, name: "Sofia", published_version_id: null } as never;

function answer(params: {
  runId: string;
  texto: string;
  ferramenta: string;
  proposta?: string;
}) {
  return {
    data: {
      run_id: params.runId,
      status: "ok",
      final_text: params.texto,
      latency_ms: 1234,
      candidates: [],
      tool_calls: params.proposta ? [{ tool: params.proposta, arguments: { etapa: "qualificado" } }] : [],
      proposals: params.proposta
        ? [{ tool: params.proposta, arguments: { etapa: "qualificado" } }]
        : [],
      ferramentas: [{ nome: params.ferramenta, estado: "ok", erro: null, duracao_ms: 42 }],
    },
  };
}

function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <TestPanel agent={AGENT_ROW} draft={null} published={VERSION} />
    </QueryClientProvider>,
  );
}

function fieldOfMessage() {
  return screen.getByLabelText(/Client message \(sample\)/i);
}

async function send(text: string, label: RegExp = /Run test/i) {
  fireEvent.change(fieldOfMessage(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: label }));
}

describe("Test agent — conversation continues between turns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("the second round takes the first in the body and the screen doesn't miss what has already been said", async () => {
    api.post
      .mockResolvedValueOnce(
        answer({
          runId: "run-1",
          texto: "O clareamento custa R$ 600.",
          ferramenta: "search_knowledge",
        }),
      )
      .mockResolvedValueOnce(
        answer({
          runId: "run-2",
          texto: "São três sessões, uma por mês.",
          ferramenta: "crm_search_products",
          proposta: "save_lead_note",
        }),
      );

    open();
    await send("quanto custa o clareamento?");
    expect(await screen.findByText("O clareamento custa R$ 600.")).toBeInTheDocument();

    expect(screen.getByText(/search_knowledge/)).toBeInTheDocument();

    await send("e quantas sessões são?", /Send message/i);
    expect(await screen.findByText("São três sessões, uma por mês.")).toBeInTheDocument();


    const [, body] = api.post.mock.calls[1] as [string, Record<string, unknown>];
    expect(body.sample_message).toBe("e quantas sessões são?");
    expect(body.history).toEqual([
      { direction: "inbound", body: "quanto custa o clareamento?" },
      { direction: "outbound", body: "O clareamento custa R$ 600." },
    ]);


    expect(screen.getByText("quanto custa o clareamento?")).toBeInTheDocument();
    expect(screen.getByText("O clareamento custa R$ 600.")).toBeInTheDocument();
    expect(screen.getByTestId("teste-turno-1")).toBeInTheDocument();
    expect(screen.getByTestId("teste-turno-2")).toBeInTheDocument();
    expect(screen.getByText(/crm_search_products/)).toBeInTheDocument();


    expect(screen.getAllByText("save_lead_note").length).toBeGreaterThan(0);
  });

  it("Restarting the conversation resets the draft and the panel; the next turn goes without history", async () => {
    api.post
      .mockResolvedValueOnce(
        answer({ runId: "run-1", texto: "Custa R$ 600.", ferramenta: "search_knowledge" }),
      )
      .mockResolvedValueOnce(answer({ runId: "run-2", texto: "Hi!", ferramenta: "search_knowledge" }));

    open();
    await send("quanto custa?");
    expect(await screen.findByText("Custa R$ 600.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Restart conversation/i }));

    expect(screen.queryByText("quanto custa?")).toBeNull();
    expect(screen.queryByText("Custa R$ 600.")).toBeNull();
    expect(screen.getByText("No test run yet.")).toBeInTheDocument();


    await send("oi de novo");
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    const [, body] = api.post.mock.calls[1] as [string, Record<string, unknown>];
    expect(body.sample_message).toBe("oi de novo");
    expect(body).not.toHaveProperty("history");
  });
});

describe("historicoDaConversa — the limits that the route imposes", () => {
  it("cut from the end: maximum 30 messages, keeping the most recent conversation", () => {
    const shifts = Array.from({ length: 20 }, (_, i) => ({
      pergunta: `pergunta ${i}`,
      resultado: { final_text: `resposta ${i}` } as never,
    }));

    const history = historicoDaConversa(shifts);

    expect(history).toHaveLength(30);

    expect(history[0]).toEqual({ direction: "inbound", body: "pergunta 5" });
    expect(history.at(-1)).toEqual({ direction: "outbound", body: "resposta 19" });
  });

  it("does not send an empty response and truncates the message that goes beyond the ceiling per message", () => {
    const history = historicoDaConversa([
      { pergunta: "oi", resultado: { final_text: "   " } as never },
      { pergunta: "x".repeat(5000), resultado: { final_text: "ok" } as never },
    ]);

    expect(history).toEqual([
      { direction: "inbound", body: "oi" },
      { direction: "inbound", body: "x".repeat(4000) },
      { direction: "outbound", body: "ok" },
    ]);
  });
});
