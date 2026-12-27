import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/app/ai/agents/${AGENT}`,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("@/app/app/ai/agents/[id]/_actions", () => ({
  saveAgentDraftAction: vi.fn(),
  publishAgentAction: vi.fn(),
  createMcpAgentAction: vi.fn(),
}));

import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";

const AGENT_ROW = {
  id: AGENT,
  organization_id: ORG,
  name: "Sofia",
  description: "assistente do consultório",
  priority: 0,
  model: "claude-sonnet-5",
  system_prompt: "x",
  is_active: true,
  is_default: false,
  config: {},
  guardrails: [],
  active_kb_version_id: null,
  kind: "mcp_agent",
  published_version_id: null,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const DRAFT = {
  id: "v1",
  organization_id: ORG,
  agent_id: AGENT,
  version_number: 1,
  status: "draft",
  system_prompt: "Você é a Sofia, assistente do consultório. Atenda com acolhimento.",
  provider: "anthropic",
  model: "claude-sonnet-5",
  credential_id: null,
  tool_ids: [],
  channel_session_id: CHANNEL,
  max_steps: 10,
  token_budget: 50000,
  cost_budget_cents: 50,
  history_message_window: 20,
  history_token_window: 8000,
  handoff_keywords: [],
  handoff_tool_enabled: true,
  cases_enabled: false,
  split_messages: false,
  split_max_chars: 600,
  followup: { enabled: false, flow_pointer_ids: [] },
  operator_enabled: false,
  operator_model: null,
  operator_tool_ids: [],
  pipeline_ids: [],
  knowledge_source_ids: [],
  trigger_config: null,
  published_at: null,
  superseded_at: null,
  created_at: "2026-01-01T00:00:00Z",
  created_by: null,
};


function channel(accessOfAi: Record<string, unknown> | null) {
  return {
    id: CHANNEL,
    display_name: "WhatsApp da clínica",
    status: "WORKING",
    phone_number: "+551133334444",
    aceitaMensagemLivre: true,
    acessoDaAi: accessOfAi,
  };
}

function openEditor(options: {
  canal?: ReturnType<typeof channel>;
  readOnly?: boolean;
} = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="edit"
        agent={AGENT_ROW as never}
        credentials={[] as never}
        provedoresDaInstalacao={["anthropic"]}
        channelSessions={[options.canal ?? channel({ mode: "pre_go_live", testNumbersCount: 0 })] as never}
        draft={DRAFT as never}
        published={null}
        base={DRAFT as never}
        draftObsoleto={null}
        readOnly={options.readOnly}
      />
    </QueryClientProvider>,
  );
}

describe("agent editor — the channel in test mode", () => {
  it("with the EMPTY test list, it says that the AI does not respond to anyone and where to resolve it", () => {
    openEditor();

    const notice = screen.getByTestId("aviso-modo-de-teste");
    expect(notice).toHaveTextContent(/TEST MODE/i);
    expect(notice).toHaveTextContent(/No number authorized on this channel:/i);



    const link = screen.getByRole("link", { name: /Configure AI access/i });
    expect(link).toHaveAttribute("href", "/app/connections");
  });

  it("channel open to the public: no warning", () => {
    openEditor({ canal: channel({ mode: "open", testNumbersCount: 0 }) });
    expect(screen.queryByTestId("aviso-modo-de-teste")).toBeNull();
  });

  it("test mode WITH authorized number: no warning", () => {


    openEditor({ canal: channel({ mode: "pre_go_live", testNumbersCount: 2 }) });
    expect(screen.queryByTestId("aviso-modo-de-teste")).toBeNull();
  });

  it("without permission to edit, the reason appears without a link that gives 403", () => {
    openEditor({
      canal: channel({ mode: "pre_go_live", testNumbersCount: 0 }),
      readOnly: true,
    });

    const notice = screen.getByTestId("aviso-modo-de-teste");
    expect(notice).toHaveTextContent(/No number authorized on this channel:/i);
    expect(screen.queryByRole("link", { name: /Configure AI access/i })).toBeNull();
    expect(notice).toHaveTextContent(/Ask an administrator to add the test number on this channel's card in Connections\./i);
  });

  it("channel reading not measured: does not indicate test mode", () => {
    openEditor({ canal: channel({ mode: null, testNumbersCount: null }) });
    expect(screen.queryByTestId("aviso-modo-de-teste")).toBeNull();
  });
});
