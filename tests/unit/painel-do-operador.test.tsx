import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { PainelDoOperador } from "@/app/app/ai/agents/[id]/_components/PainelDoOperador";
import { apiClient } from "@/lib/api/client";

const METRICS_EMPTY = {
  dias: 30,
  turnos: 0,
  agiu: 0,
  promessas: { declaradas: 0, assumidas: 0, semDono: 0 },
  quisAgirENaoPode: 0,
};
let metrics: unknown = METRICS_EMPTY;

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async (url: string) =>
      url.includes("operator-metrics") ? { data: metrics } : { data: [] },
    ),
    put: vi.fn(async () => ({ data: {} })),
    post: vi.fn(async () => ({ data: {} })),
  },
}));

function renderPanel(overrides: Partial<React.ComponentProps<typeof PainelDoOperador>> = {}) {
  const props: React.ComponentProps<typeof PainelDoOperador> = {
    enabled: false,
    onEnabledChange: vi.fn(),
    model: "",
    onModelChange: vi.fn(),
    provider: "anthropic",
    toolIds: [],
    onToolIdsChange: vi.fn(),
    modeloDoConversador: "claude-sonnet-4-6",
    agentId: "aaaaaaaa-0000-4000-8000-00000000000a",
    ...overrides,
  };

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PainelDoOperador {...props} />
    </QueryClientProvider>,
  );
  return props;
}

describe("Operator panel — information discipline", () => {
  it("OFF: the screen tells you what is lost, before the person decides", () => {
    renderPanel({ enabled: false });
    const notice = screen.getByTestId("operador-consequencia");
    expect(notice.textContent).toMatch(/the assistant keeps responding and the basics keep getting logged on their own — the client's stage, the follow-up it promised, and the conversation history\./i);
    expect(notice.textContent).toMatch(/the assistant keeps responding and the basics keep getting logged on their own — the client's stage, the follow-up it promised, and the conversation history\./i);

    expect(notice.textContent).toMatch(/deciding on the operation/i);
  });

  it("OFF: does not show configuration that will not be valid", () => {
    renderPanel({ enabled: false });
    expect(screen.queryByTestId("operador-capacidades")).toBeNull();
  });

  it("ON: shows what he can change, and says it is ONLY his list", () => {
    renderPanel({ enabled: true });
    expect(screen.getByTestId("operador-capacidades")).toBeTruthy();


    expect(screen.getByText(/This list only applies to this role — nothing here is used while it's talking with the client\./i)).toBeTruthy();
  });

  it("ON and without capacity: explains that it is still useful for something", () => {
    renderPanel({ enabled: true, toolIds: [] });


    expect(screen.getByTestId("operador-sem-capacidade").textContent).toMatch(/With nothing checked, it still notifies you when the assistant promises something to a client and nobody follows through — but it can't resolve it on its own\./i);
  });

  it("the text does NOT use our internal vocabulary", () => {
    renderPanel({ enabled: true });


    const body = document.body.textContent ?? "";
    for (const jargao of ["MCP", "tool_ids", "operator_", "job", "payload"]) {
      expect(body, `vocabulário interno na tela: ${jargao}`).not.toContain(jargao);
    }
  });

  it("the inherited model has NAME, and the path back exists", async () => {


    const props = renderPanel({ enabled: true, model: "claude-haiku-4-5-20251001" });
    const returnValue = screen.getByTestId("operador-modelo-herdar");
    await userEvent.click(returnValue);
    expect(props.onModelChange).toHaveBeenCalledWith("");
  });

  it("no template chosen, no back button available — there’s nowhere to go back", () => {
    renderPanel({ enabled: true, model: "" });
    expect(screen.queryByTestId("operador-modelo-herdar")).toBeNull();
  });

  it("switching on and off reaches those who save", async () => {
    const props = renderPanel({ enabled: false });
    await userEvent.click(screen.getByTestId("operador-liga"));
    expect(props.onEnabledChange).toHaveBeenCalledWith(true);
  });
});

describe("the working paper appears on the screen", () => {
  it("with the paper OFF it doesn’t ask or show — there’s nothing to measure", () => {
    renderPanel({ enabled: false });
    expect(screen.queryByTestId("operador-como-esta-indo")).toBeNull();
  });

  it("zero conversations does not become a raw '0' — in a newly linked role this is to be expected", async () => {


    metrics = { dias: 30, turnos: 0, agiu: 0, promessas: { declaradas: 0, assumidas: 0, semDono: 0 }, quisAgirENaoPode: 0 };
    renderPanel({ enabled: true });
    const block = await screen.findByTestId("operador-como-esta-indo");
    expect(block.textContent).toContain("No conversation has gone through here in the last");
    expect(block.textContent).not.toMatch(/\b0 de 0\b/);
  });

  it("each number responds 'so what?' — and what asks for configuration says where", async () => {
    metrics = {
        dias: 30,
        turnos: 40,
        agiu: 31,
        promessas: { declaradas: 12, assumidas: 9, semDono: 3 },
        quisAgirENaoPode: 2,
      };
    renderPanel({ enabled: true });

    expect((await screen.findByTestId("operador-metrica-acao")).textContent).toContain("31");
    const promessas = screen.getByTestId("operador-metrica-promessas");

    expect(promessas.textContent).toContain("owner");
    expect(promessas.textContent?.toLowerCase()).not.toContain("cumprid");

    expect(screen.getByTestId("operador-metrica-sem-mao").textContent).toContain("of them the assistant had something to record and no capability enabled for it — checking below what it can do fixes it.");
  });

  it("requests measurement from the agent on THIS page, not the organization", async () => {


    renderPanel({ enabled: true, agentId: "aaaaaaaa-0000-4000-8000-0000000000ff" });
    await screen.findByTestId("operador-como-esta-indo");
    const urls = vi.mocked(apiClient.get).mock.calls.map(([url]) => String(url));
    expect(urls.filter((u) => u.includes("operator-metrics"))).toContain(
      "/api/v1/ai/operator-metrics?agent_id=aaaaaaaa-0000-4000-8000-0000000000ff",
    );
  });

  it("without an agent (agent not yet created) does not ask — there is no one to measure", () => {
    vi.mocked(apiClient.get).mockClear();
    renderPanel({ enabled: true, agentId: null });
    expect(vi.mocked(apiClient.get).mock.calls.some(([url]) => String(url).includes("operator-metrics"))).toBe(false);
  });

  it("without an orphan promise, does not invent an alarm", async () => {
    metrics = { dias: 30, turnos: 10, agiu: 10, promessas: { declaradas: 4, assumidas: 4, semDono: 0 }, quisAgirENaoPode: 0 };
    renderPanel({ enabled: true });
    await screen.findByTestId("operador-metrica-promessas");
    expect(screen.queryByTestId("operador-metrica-sem-mao")).toBeNull();
  });
});
