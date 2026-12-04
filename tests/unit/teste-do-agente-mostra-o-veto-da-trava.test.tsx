import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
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

import { TestPanel } from "@/app/app/ai/agents/[id]/_components/TestPanel";

const AGENT_ROW = { id: AGENT, name: "Sofia", published_version_id: null } as never;

const MESSAGE_VETO =
  "Você prometeu envolver um humano mas não abriu um caso. Chame a tool open_human_case " +
  "(descrevendo o que precisa) OU reformule a mensagem sem prometer humano.";

function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <TestPanel agent={AGENT_ROW} draft={null} published={VERSION} />
    </QueryClientProvider>,
  );
}

describe("Test agent - lock veto has a name on the screen (#4592)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the lock code and separates 'the agent made a mistake' from 'the lock cut'", async () => {
    api.post.mockResolvedValueOnce({
      data: {
        run_id: "run-veto",
        status: "blocked",
        final_text: "",
        latency_ms: 900,
        candidates: [],
        proposals: [{ tool: "open_human_case", arguments: { title: "t", summary: "s", blocker: "b" } }],
        ferramentas: [{ nome: "open_human_case", estado: "ok", erro: null, duracao_ms: 3 }],
        impediments: [{ code: "case_promise_without_case", message: MESSAGE_VETO }],
        warnings: [],
        restrictions: [],
      },
    });

    open();
    fireEvent.change(screen.getByLabelText(/Client message \(sample\)/i), {
      target: { value: "meu voo foi cancelado, e agora?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Run test/i }));

    const block = await screen.findByTestId("teste-vetos-1");
    expect(block).toBeInTheDocument();

    expect(block.textContent).toContain("case_promise_without_case");

    expect(block.textContent).toContain("Blocked by the safeguard before sending");
    expect(block.textContent).toContain("the text would not reach the customer.");

    expect(block.textContent).toContain("open_human_case");

    const inScreen = (document.body.textContent ?? "").split(MESSAGE_VETO).length - 1;
    expect(inScreen).toBe(1);
  });
});
