import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const CREDENTIAL = "11111111-1111-4111-8111-111111111111";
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
import { versionPatchSchema } from "@/lib/ai/agents/validation";



const CREDENTIALS = [
  {
    id: CREDENTIAL,
    provider: "anthropic",
    label: "chave da casa",
    is_active: true,
    validation_error: null,
    validated_at: "2026-01-01T00:00:00Z",
    created_at: "2026-01-01T00:00:00Z",
  },
];
const SESSIONS = [{ id: CHANNEL, label: "WhatsApp da clínica", status: "WORKING" }];

const AGENT_ROW = {
  id: AGENT,
  organization_id: ORG,
  name: "Recepção",
  description: "atende quem chega",
  priority: 3,
  model: "claude-sonnet-5",
  system_prompt: "x",
  is_active: true,
  is_default: false,
  config: {},
  guardrails: [],
  active_kb_version_id: null,
  kind: "mcp_agent",
  published_version_id: "v1",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const PROMPT = "Você é a recepção da clínica. Atenda com educação.";

const VERSION_1 = {
  id: "v1",
  organization_id: ORG,
  agent_id: AGENT,
  version_number: 1,
  status: "published",
  system_prompt: PROMPT,
  provider: "anthropic",
  model: "claude-sonnet-5",
  credential_id: CREDENTIAL,
  tool_ids: [],
  channel_session_id: CHANNEL,
  max_steps: 10,
  token_budget: 50000,
  cost_budget_cents: 50,
  history_message_window: 20,
  history_token_window: 8000,
  handoff_keywords: [],
  handoff_tool_enabled: true,
  handoff_legal_enabled: true,
  proposal_ai_draft_enabled: true,
  cases_enabled: false,
  split_messages: false,
  split_max_chars: 600,
  followup: { enabled: false, flow_pointer_ids: [], send_window: null, callback_enabled: true },
  voz_enabled: false,
  voz_quando: "espelhar",
  operator_enabled: false,
  operator_model: null,
  operator_tool_ids: [],
  pipeline_ids: [],
  knowledge_source_ids: [],
  trigger_config: null,
  published_at: "2026-01-01T00:00:00Z",
  superseded_at: null,
  created_at: "2026-01-01T00:00:00Z",
  created_by: null,
  inbound_debounce_ms: null,
  reply_min_interval_ms: null,
};

interface Scene {
  agent?: unknown;
  draft?: unknown;
  base?: unknown;
  published?: unknown;
}

function tree(scene: Scene) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="edit"
        agent={(scene.agent ?? AGENT_ROW) as never}
        credentials={CREDENTIALS as never}
        channelSessions={SESSIONS as never}
        draft={(scene.draft ?? null) as never}
        published={(scene.published ?? VERSION_1) as never}
        base={(scene.base ?? VERSION_1) as never}
        draftObsoleto={null}
      />
    </QueryClientProvider>
  );
}

function open(scene: Scene = {}) {
  const { container, rerender } = render(tree(scene));
  return {
    container,
    rerender: (newValue: Scene) => rerender(tree(newValue)),


    prompt: () => container.querySelector<HTMLTextAreaElement>("textarea.font-mono")!,
    publicar: () => screen.getByRole("button", { name: /^Publish/ }),
    salvar: () => screen.getByRole("button", { name: /Save draft/i }),
    motivo: () => container.querySelector('[data-testid="motivo-do-publicar"]')?.textContent ?? null,
  };
}

function versionRecorded(versionNumber = 2) {
  const sent = actions.salvar.mock.calls.at(-1)![1] as Record<string, unknown>;
  const recorded = versionPatchSchema.parse(sent);
  return {
    ...VERSION_1,
    ...recorded,
    id: `v${versionNumber}`,
    version_number: versionNumber,
    status: "draft",
    published_at: null,
  };
}

async function saveDraft(c: ReturnType<typeof open>) {
  fireEvent.click(c.salvar());
  await waitFor(() => expect(actions.salvar).toHaveBeenCalledTimes(1));

  await waitFor(() => expect(actions.salvar.mock.results.at(-1)?.value).toBeDefined());
}

describe("the agent editor save state (#3951)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.salvar.mockResolvedValue({ ok: true, data: { version_id: "v2", version_number: 2 } });
  });

  it("save the draft turns on Publish and turns off Save, without reloading", async () => {
    const c = open();
    expect(c.publicar(), "o caso do relato começa com Publicar apagado").toBeDisabled();

    fireEvent.change(c.prompt(), { target: { value: `${PROMPT} Seja breve.` } });
    await saveDraft(c);


    await waitFor(() => expect(c.publicar()).toBeEnabled());
    expect(c.publicar()).toHaveTextContent("Publish v2");
    expect(c.salvar()).toBeDisabled();
    expect(c.motivo(), "a tela continua mandando salvar o rascunho").toBeNull();
  });

  it("edit again turns off Publish and turns on Save (the ruler is pending change)", async () => {
    const c = open();
    fireEvent.change(c.prompt(), { target: { value: `${PROMPT} Seja breve.` } });
    await saveDraft(c);
    await waitFor(() => expect(c.publicar()).toBeEnabled());

    fireEvent.change(c.prompt(), { target: { value: `${PROMPT} Seja breve e formal.` } });

    expect(c.publicar()).toBeDisabled();
    expect(c.salvar()).toBeEnabled();
    expect(c.motivo()).toBe("Save the draft before publishing.");
  });

  it("save failure does not light up Publish or clear change mark", async () => {
    actions.salvar.mockResolvedValue({ ok: false, error: "internal_error" });
    const c = open();
    fireEvent.change(c.prompt(), { target: { value: `${PROMPT} Seja breve.` } });
    await saveDraft(c);

    await waitFor(() => expect(actions.salvar.mock.results.at(-1)?.value).toBeDefined());
    expect(c.publicar(), "a tela mentiu que salvou").toBeDisabled();
    expect(c.salvar(), "a alteração continua pendente e precisa poder ser reenviada").toBeEnabled();
    expect(c.motivo()).not.toBeNull();
  });

  it("reloading the page with a saved draft is already born with Publish lit", () => {
    const recordedLocal = {
      ...VERSION_1,
      id: "v2",
      version_number: 2,
      status: "draft",
      system_prompt: `${PROMPT} Seja breve.`,
      published_at: null,
    };
    const c = open({ draft: recordedLocal, base: recordedLocal });
    expect(c.publicar()).toBeEnabled();
    expect(c.publicar()).toHaveTextContent("Publish v2");
    expect(c.salvar()).toBeDisabled();
    expect(c.motivo()).toBeNull();
  });

  it("the SAVED draft (with schema defaults) does not count as a pending change", async () => {
    const c = open();
    fireEvent.change(c.prompt(), { target: { value: `${PROMPT} Seja breve.` } });
    await saveDraft(c);
    await waitFor(() => expect(c.publicar()).toBeEnabled());

    const recordedLocal = versionRecorded(2);
    c.rerender({ draft: recordedLocal, base: recordedLocal, agent: { ...AGENT_ROW, name: "Recepção" } });

    expect(c.publicar(), "o refresh chegou e apagou o botão que já estava aceso").toBeEnabled();
    expect(c.salvar()).toBeDisabled();


    fireEvent.change(c.prompt(), { target: { value: `${PROMPT} Seja breve e formal.` } });
    expect(c.salvar()).toBeEnabled();
    expect(c.publicar()).toBeDisabled();
  });

  it("editing only the description and only the burst interval also releases Publish", async () => {
    const c = open();
    const description = c.container.querySelector<HTMLTextAreaElement>("#description")!;
    fireEvent.change(description, { target: { value: "primeiro contato da clínica" } });
    await saveDraft(c);
    await waitFor(() => expect(c.publicar()).toBeEnabled());

    const burst = c.container.querySelector<HTMLInputElement>("#inbound_debounce_ms")!;
    fireEvent.change(burst, { target: { value: "2" } });
    expect(c.publicar()).toBeDisabled();
    expect(c.salvar()).toBeEnabled();
  });
  it("After publishing, Publish deletes it and does not offer the already published version again", async () => {
    actions.publicar.mockResolvedValue({ ok: true, data: { version_id: "v2", previous_version_id: "v1" } });
    const c = open();
    fireEvent.change(c.prompt(), { target: { value: `${PROMPT} Seja breve.` } });
    await saveDraft(c);
    await waitFor(() => expect(c.publicar()).toBeEnabled());
    const recordedLocal = versionRecorded(2);
    c.rerender({ draft: recordedLocal, base: recordedLocal });

    const published = { ...recordedLocal, status: "published", published_at: "2026-01-02T00:00:00Z" };
    c.rerender({ draft: null, base: published, published: published, agent: { ...AGENT_ROW, published_version_id: "v2" } });
    expect(c.publicar().textContent).toBe("Publish");
    expect(c.publicar()).toBeDisabled();
  });
});
