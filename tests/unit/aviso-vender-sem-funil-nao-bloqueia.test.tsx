import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const CREDENTIAL = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const PIPELINE = "55555555-5555-4555-8555-555555555555";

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
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

const CREDENTIALS = [
  { id: CREDENTIAL, provider: "anthropic", label: "chave da casa", is_active: true },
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


function version(extra: Record<string, unknown> = {}) {
  return {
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
    cases_enabled: false,
    split_messages: false,
    split_max_chars: 600,
    followup: { enabled: false, flow_pointer_ids: [] },
    operator_enabled: true,
    operator_model: null,
    operator_tool_ids: ["crm_move_lead_stage"],
    pipeline_ids: [],
    knowledge_source_ids: [],
    trigger_config: null,
    published_at: "2026-01-01T00:00:00Z",
    superseded_at: null,
    created_at: "2026-01-01T00:00:00Z",
    created_by: null,
    ...extra,
  };
}

const PIPELINES = [{ id: PIPELINE, name: "Clínicas", is_default: true }];

function openEditor(v: Record<string, unknown> = version(), locale?: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <IdiomaProvider locale={locale}>
      <QueryClientProvider client={qc}>
        <AgentForm
          mode="edit"
          agent={AGENT_ROW as never}
          credentials={CREDENTIALS as never}
          channelSessions={SESSIONS as never}
          draft={version({ id: "v2", version_number: 2, status: "draft" }) as never}
          published={v as never}
          base={v as never}
          draftObsoleto={null}
          funis={PIPELINES as never}
        />
      </QueryClientProvider>
    </IdiomaProvider>,
  );


  fireEvent.click(screen.getByTestId("papel-operacao"));
}


function statusOfPublish() {
  const button = screen.getByRole("button", { name: /^Publish/ });
  const reason = screen.queryByTestId("motivo-do-publicar");
  return { habilitado: !(button as HTMLButtonElement).disabled, motivo: reason?.textContent ?? null };
}

beforeEach(() => {
  vi.clearAllMocks();
  actions.salvar.mockResolvedValue({ ok: true, data: { version_id: "v2", version_number: 2 } });
});
afterEach(cleanup);

describe("agent with 'Sell and move funnel' and no funnel checked", () => {
  it("warns in the 'Organize the system' tab and names the package", () => {
    openEditor();
    const notice = screen.getByTestId("aviso-vender-sem-funil");
    expect(notice).toBeVisible();
    expect(notice).toHaveTextContent(/Sell and move the pipeline/);
    expect(notice).toHaveTextContent(/The "Sell and move the pipeline" bundle is on, but no pipeline is checked just below:/);

    expect(notice).toHaveTextContent(/It's not a block — you can save and publish now and check the pipeline later\./);
  });

  it("Does NOT block saving: the draft goes to the server even with the warning on the screen", async () => {
    openEditor();
    expect(screen.getByTestId("aviso-vender-sem-funil")).toBeVisible();

    const name = document.querySelector("#name") as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Recepção nova" } });
    fireEvent.click(screen.getByRole("button", { name: /Save draft/i }));

    await waitFor(() => expect(actions.salvar).toHaveBeenCalled());
    expect(screen.getByTestId("aviso-vender-sem-funil")).toBeVisible();
  });

  it("DOES NOT block publishing: the Publish status is the same with and without the warning", () => {
    openEditor();
    expect(screen.getByTestId("aviso-vender-sem-funil")).toBeVisible();
    const withNotice = statusOfPublish();
    cleanup();



    openEditor(version({ operator_tool_ids: ["crm_get_lead"] }));
    expect(screen.queryByTestId("aviso-vender-sem-funil")).toBeNull();
    const withoutNotice = statusOfPublish();

    expect(withNotice).toEqual(withoutNotice);


    expect(withNotice.motivo ?? "").not.toMatch(/Pipeline/i);
  });

  it("disappears when the first funnel is marked", () => {
    openEditor();
    expect(screen.getByTestId("aviso-vender-sem-funil")).toBeVisible();

    fireEvent.click(screen.getByTestId(`funil-${PIPELINE}`));

    expect(screen.queryByTestId("aviso-vender-sem-funil")).toBeNull();
  });

  it("does not appear when the package is not connected (agent that only talks)", () => {
    openEditor(version({ operator_tool_ids: ["crm_get_lead"] }));
    expect(screen.queryByTestId("aviso-vender-sem-funil")).toBeNull();
  });

  it("does not appear when there is already a funnel marked", () => {
    openEditor(version({ pipeline_ids: [PIPELINE] }));
    expect(screen.queryByTestId("aviso-vender-sem-funil")).toBeNull();
  });

  it("in Spanish the warning is also Spanish", () => {
    openEditor(version(), "es");
    const notice = screen.getByTestId("aviso-vender-sem-funil");
    expect(notice).toHaveTextContent(/Sell and move the pipeline/);
    expect(notice).toHaveTextContent(/It's not a block/);
  });
});
