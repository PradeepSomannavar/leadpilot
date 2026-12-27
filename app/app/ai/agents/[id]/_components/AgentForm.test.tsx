import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";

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

function version(followup: Record<string, unknown>) {
  return {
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
    followup,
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
}

function openEditor(followup: Record<string, unknown>) {
  const v = version(followup);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="edit"
        agent={AGENT_ROW as never}
        credentials={[] as never}
        provedoresDaInstalacao={["anthropic"]}
        channelSessions={[] as never}
        draft={v as never}
        published={null}
        base={v as never}
        draftObsoleto={null}
      />
    </QueryClientProvider>,
  );
  return {
    botaoSalvar: () => screen.getByRole("button", { name: /Save draft/i }),
    botaoAdiar: () => screen.getByRole("radio", { name: /Delay and send after the appointment/i }),
    botaoEnviar: () => screen.getByRole("radio", { name: /Send anyway/i }),
    botaoNaoEnviar: () => screen.getByRole("radio", { name: /^Don't send/i }),
  };
}

function sujarOPrompt() {
  fireEvent.change(
    screen.getByDisplayValue("Você é a Sofia, assistente do consultório. Atenda com acolhimento."),
    { target: { value: "Você é a Sofia. Convide para a avaliação." } },
  );
}

async function saveAndGetPayload() {
  fireEvent.click(screen.getByRole("button", { name: /Save draft/i }));
  await waitFor(() => expect(actions.salvar).toHaveBeenCalled());
  const submitted = actions.salvar.mock.calls[0]?.[1] as {
    followup?: Record<string, unknown>;
  };
  return submitted;
}

const FOLLOWUP_ENABLED = { enabled: true, flow_pointer_ids: [] };

describe("agent follow-up — when the contact has an appointment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.salvar.mockResolvedValue({ ok: true, data: { version_id: "v1", version_number: 1 } });
  });

  it("offers all THREE options with adiar selected by default", () => {
    const { botaoAdiar: delayButton, botaoEnviar: sendButton, botaoNaoEnviar: noSendButton } = openEditor(FOLLOWUP_ENABLED);

    expect(delayButton()).toBeChecked();
    expect(sendButton()).not.toBeChecked();
    expect(noSendButton()).not.toBeChecked();
      // The group label is the one from the issue, not the key name.
    expect(screen.getByText("When the contact has an appointment booked")).toBeInTheDocument();
  });

  it("choosing DO NOT SEND saves the setting in the saved version's followup", async () => {
    const { botaoNaoEnviar: noSendButton } = openEditor(FOLLOWUP_ENABLED);

    fireEvent.click(noSendButton());
    const submitted = await saveAndGetPayload();

    expect(submitted.followup?.quando_ha_compromisso).toBe("nao_enviar");
      // And the VERSION's Zod schema — the same one used by the server — does not discard the key.
    const parsed = versionCreateSchema.safeParse(submitted);
    expect(parsed.success, "o servidor recusaria este envio").toBe(true);
    expect(parsed.success && parsed.data.followup.quando_ha_compromisso).toBe("nao_enviar");
  });

  it("round-trip: a version saved with `enviar` reopens with `enviar` selected", async () => {
    const { botaoEnviar: sendButton } = openEditor({ ...FOLLOWUP_ENABLED, quando_ha_compromisso: "enviar" });

    expect(sendButton()).toBeChecked();
    sujarOPrompt();
    const submitted = await saveAndGetPayload();
    expect(submitted.followup?.quando_ha_compromisso).toBe("enviar");
  });

  it("backward compatibility: an old version WITHOUT the setting reopens as `adiar`", async () => {
    const { botaoAdiar: delayButton } = openEditor(FOLLOWUP_ENABLED);

    expect(delayButton()).toBeChecked();
    sujarOPrompt();
      // If no one changed it, the key is not added to jsonb — the payload stays as before.
    const submitted = await saveAndGetPayload();
    expect(submitted.followup).not.toHaveProperty("quando_ha_compromisso");
  });

  it("switching from `enviar` back to `adiar` SAVES `adiar` (PATCH merges followup)", async () => {
    const { botaoAdiar: delayButton } = openEditor({ ...FOLLOWUP_ENABLED, quando_ha_compromisso: "enviar" });

    fireEvent.click(delayButton());
    const submitted = await saveAndGetPayload();

      // Omitting the default would not clear the old server-side choice
      // (`{...existing, ...patch}`): the person would be stuck with "send".
    expect(submitted.followup?.quando_ha_compromisso).toBe("adiar");
  });

  it("the selector is disabled when follow-up is OFF", () => {
    const { botaoAdiar: delayButton, botaoEnviar: sendButton, botaoNaoEnviar: noSendButton } = openEditor({
      enabled: false,
      flow_pointer_ids: [],
    });

    expect(delayButton()).toBeDisabled();
    expect(sendButton()).toBeDisabled();
    expect(noSendButton()).toBeDisabled();
  });
});
