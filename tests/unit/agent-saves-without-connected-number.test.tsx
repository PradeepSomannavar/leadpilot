import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

const actions = vi.hoisted(() => ({ salvar: vi.fn(), publicar: vi.fn(), criar: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/app/ai/agents/${AGENT}`,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("@/app/app/ai/agents/[id]/_actions", () => ({
  saveAgentDraftAction: actions.salvar,
  publishAgentAction: actions.publicar,
  createMcpAgentAction: actions.criar,
}));

import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";
import { versionCreateSchema } from "@/lib/ai/agents/validation";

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
  channel_session_id: null,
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

function openEditor(
  options: { canais?: Array<Record<string, unknown>>; versao?: Record<string, unknown> } = {},
) {
  const version = options.versao ?? DRAFT;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="edit"
        agent={AGENT_ROW as never}


        credentials={[] as never}
        provedoresDaInstalacao={["anthropic"]}
        channelSessions={(options.canais ?? []) as never}
        draft={version as never}
        published={null}
        base={version as never}
        draftObsoleto={null}
      />
    </QueryClientProvider>,
  );
  const buttonSave = () => screen.getByRole("button", { name: /Save draft/i });
  const buttonPublish = () => screen.getByRole("button", { name: /Publish/i });
  return { botaoSalvar: buttonSave, botaoPublicar: buttonPublish, container };
}

describe("agent editor with no number connected", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.salvar.mockResolvedValue({ ok: true, data: { version_id: "v1", version_number: 1 } });
  });

  it("lets you SAVE the draft even without any number connected", async () => {
    const { botaoSalvar: buttonSave } = openEditor();
    fireEvent.change(screen.getByDisplayValue(DRAFT.system_prompt), {
      target: { value: "Você é a Sofia. Nunca fale de preço; convide para a avaliação." },
    });

    expect(
      buttonSave(),
      "o botão de salvar está desabilitado sem número: o dono escreve o prompt inteiro e não consegue guardar nada",
    ).toBeEnabled();

    fireEvent.click(buttonSave());
    await waitFor(() => expect(actions.salvar).toHaveBeenCalled());

    const sent = actions.salvar.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(sent).toHaveProperty("channel_session_id", null);
    expect(versionCreateSchema.safeParse(sent).success, "o servidor recusaria este envio").toBe(
      true,
    );
  });

  it("explains what is missing without showing an error, and points out where to connect", () => {
    openEditor();
    expect(screen.getByText(/No number connected yet/i)).toBeInTheDocument();
    const shortcut = screen.getByRole("link", { name: /Connect WhatsApp/i });
    expect(shortcut).toHaveAttribute("href", "/app/connections");
  });

  it("DO NOT let it be published without a number, and the tip says that the draft is saved", () => {
    const { botaoPublicar: buttonPublish } = openEditor();
    expect(buttonPublish()).toBeDisabled();
    const hint = buttonPublish().closest("span")?.getAttribute("title") ?? "";
    expect(hint).toMatch(/WhatsApp number/i);
    expect(hint, "a dica não diz que o trabalho está guardado").toMatch(/the draft is saved/i);
  });


  it("PUBLISH with the installation key, without any registered credentials", () => {
    const { botaoPublicar: buttonPublish } = openEditor({
      canais: [{ id: CHANNEL, display_name: "WhatsApp da clínica", status: "WORKING" }],
      versao: { ...DRAFT, channel_session_id: CHANNEL },
    });
    const hint = buttonPublish().closest("span")?.getAttribute("title") ?? "";
    expect(
      buttonPublish(),
      `o botão de publicar está travado para quem usa a chave do .env — dica: "${hint}"`,
    ).toBeEnabled();
    expect(hint).toBe("");
  });

  it("keeps blocking number that exists but is not connected", () => {
    const { botaoPublicar: buttonPublish } = openEditor({
      canais: [{ id: CHANNEL, display_name: "WhatsApp da clínica", status: "SCAN_QR_CODE" }],
      versao: { ...DRAFT, channel_session_id: CHANNEL },
    });
    expect(buttonPublish()).toBeDisabled();
    expect(buttonPublish().closest("span")?.getAttribute("title") ?? "").toMatch(/SCAN_QR_CODE/);
  });
});

describe("versionCreateSchema — the number is optional, the rest are not", () => {
  const base = {
    system_prompt: DRAFT.system_prompt,
    provider: "anthropic",
    model: "claude-sonnet-5",
    credential_id: null,
  };

  it("accepts null channel_session_id", () => {
    expect(versionCreateSchema.safeParse({ ...base, channel_session_id: null }).success).toBe(true);
  });

  it("continues accepting a uuid", () => {
    expect(versionCreateSchema.safeParse({ ...base, channel_session_id: CHANNEL }).success).toBe(
      true,
    );
  });

  it("refuses empty string — null is the only form of 'haven't chosen yet'", () => {
    expect(versionCreateSchema.safeParse({ ...base, channel_session_id: "" }).success).toBe(false);
  });

  it("refuses the absence of the field — omitting is not deciding", () => {
    expect(versionCreateSchema.safeParse(base).success).toBe(false);
  });
});
