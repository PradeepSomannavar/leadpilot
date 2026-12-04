import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const CREDENTIAL = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

const CREDENTIALS = [
  { id: CREDENTIAL, provider: "anthropic", label: "chave da casa", is_active: true },
];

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
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: "user-1", email: "u@example.com" })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Org", role: "admin" })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/ai/agents/escopo", () => ({
  validarEscopoDaVersao: vi.fn(async () => ({ ok: true })),
  mensagemDoEscopo: () => "Invalid scope.",
  codigoDoEscopo: () => "validation_failed",
}));

import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";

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

const VERSION = {
  id: "v1",
  organization_id: ORG,
  agent_id: AGENT,
  version_number: 1,
  status: "published",
  system_prompt: "Você é a recepção da clínica. Atenda com educação.",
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
  published_at: "2026-01-01T00:00:00Z",
  superseded_at: null,
  created_at: "2026-01-01T00:00:00Z",
  created_by: null,
};

function openEditor() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="edit"
        agent={AGENT_ROW as never}
        credentials={CREDENTIALS as never}
        channelSessions={[{ id: CHANNEL, label: "WhatsApp da clínica", status: "WORKING" }] as never}
        draft={null}
        published={VERSION as never}
        base={VERSION as never}
        draftObsoleto={null}
      />
    </QueryClientProvider>,
  );
  const switchValue = (id: string) => {
    const el = document.querySelector(`#${id}`);
    if (!el) throw new Error(`interruptor #${id} não existe na tela`);
    return el as HTMLButtonElement;
  };
  return { interruptor: switchValue };
}

async function saveDraft() {
  actions.salvar.mockClear();
  actions.salvar.mockResolvedValue({ ok: true, data: { version_id: "v2", version_number: 2 } });
  fireEvent.click(screen.getByRole("button", { name: /Save draft/i }));
  await vi.waitFor(() => expect(actions.salvar).toHaveBeenCalled());

  return actions.salvar.mock.calls[0]?.[1] as Record<string, unknown> | undefined;
}

describe("the legal matter switch on the screen", () => {
  it("there is under the tool switch, ON by default", () => {
    const { interruptor: switchValue } = openEditor();
    const tool = switchValue("handoff_tool_enabled");
    const legal = switchValue("handoff_legal_enabled");
    expect(tool).toBeChecked();
    expect(legal).toBeChecked();

    expect(
      legal.compareDocumentPosition(tool) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
    expect(legal).toBeEnabled();
  });

  it("is DISABLED when the top switch is off", () => {
    const { interruptor: switchValue } = openEditor();
    const tool = switchValue("handoff_tool_enabled");
    const legal = switchValue("handoff_legal_enabled");

    fireEvent.click(tool);
    expect(tool).not.toBeChecked();
    expect(legal, "sem a ferramenta não há descrição para trocar").toBeDisabled();

    fireEvent.click(tool);
    expect(tool).toBeChecked();
    expect(legal).toBeEnabled();
  });

  it("turn off and save: the new value travels in the version payload", async () => {
    const { interruptor: switchValue } = openEditor();
    fireEvent.click(switchValue("handoff_legal_enabled"));
    expect(switchValue("handoff_legal_enabled")).not.toBeChecked();
    const registration = await saveDraft();
    expect(registration, "o envio não levou a chave — a tela muda e o banco não").toHaveProperty(
      "handoff_legal_enabled",
      false,
    );
  });

  it("The text says what happens on both sides", () => {
    openEditor();
    expect(
      screen.getByText(/Pass to a person when the customer brings up a legal matter/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Turn this off if legal matters are this agent's normal work/i),
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Anyone who asks for a person is still passed on/i),
    ).toBeInTheDocument();
  });

  it("both strings have translation in BOTH catalogs", () => {
    const label = "Passar para uma pessoa quando o cliente falar de assunto jurídico (Procon, advogado, processo)";
    const help =
      "Desligue se assunto jurídico é o trabalho normal deste agente. Quem pede para falar com uma pessoa continua sendo passado.";

    const en = JSON.parse(
      readFileSync(join(process.cwd(), "lib/i18n/traducoes/en.json"), "utf8"),
    ) as Record<string, string>;
    expect(en[label], "sem inglês em en.json").toBeTruthy();
    expect(en[help], "sem inglês em en.json").toBeTruthy();
  });
});
