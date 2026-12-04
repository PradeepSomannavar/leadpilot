import { readFileSync } from "node:fs";
import { join } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const CREDENTIAL = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

const actions = vi.hoisted(() => ({ salvar: vi.fn(), publicar: vi.fn(), criar: vi.fn() }));

const scene = vi.hoisted(() => ({ escopo: { ok: true } as { ok: boolean } }));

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
  validarEscopoDaVersao: vi.fn(async () => scene.escopo),
  mensagemDoEscopo: () => "Invalid scope.",
  codigoDoEscopo: () => "validation_failed",
}));

import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { revalidatePath } from "next/cache";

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

function openEditor(locale?: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <IdiomaProvider locale={locale}>
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="edit"
        agent={AGENT_ROW as never}
        credentials={CREDENTIALS as never}
        channelSessions={SESSIONS as never}
        draft={null}
        published={VERSION as never}
        base={VERSION as never}
        draftObsoleto={null}
      />
    </QueryClientProvider>
    </IdiomaProvider>,
  );
  const field = (id: string) => {
    const el = container.querySelector(`#${id}`);
    if (!el) throw new Error(`campo #${id} não existe na tela`);
    return el as HTMLInputElement | HTMLTextAreaElement;
  };
  return { campo: field };
}

async function saveDraft() {
  fireEvent.click(screen.getByRole("button", { name: /Save draft/i }));
  await waitFor(() => expect(actions.salvar).toHaveBeenCalled());

  return actions.salvar.mock.calls[0]?.[2] as Record<string, unknown> | undefined;
}

describe("agent editor — the screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.salvar.mockResolvedValue({ ok: true, data: { version_id: "v2", version_number: 2 } });
  });

  it("takes the new name to the server when the person saves the draft", async () => {
    const { campo: field } = openEditor();
    fireEvent.change(field("name"), { target: { value: "Vitória da Recepção" } });
    const registration = await saveDraft();
    expect(
      registration,
      "o envio não levou o cadastro: a pessoa digita o nome, vê 'Rascunho salvo.' e o nome continua o antigo",
    ).toBeDefined();
    expect(registration).toHaveProperty("name", "Vitória da Recepção");
  });

  it("name repeated in Save draft: the phrase goes to the field in the user's language (#3952)", async () => {

    actions.salvar.mockResolvedValue({
      ok: false,
      error: "agent_name_taken",
      message: "An agent with this name already exists. The draft was saved; the agent's name did not change.",
    });
    const { campo: field } = openEditor("es");
    fireEvent.change(field("name"), { target: { value: "Recepción" } });
    fireEvent.click(screen.getByRole("button", { name: /save draft/i }));
    await waitFor(() => expect(actions.salvar).toHaveBeenCalled());
    expect(await screen.findByTestId("erro-do-nome")).toHaveTextContent(
      "An agent with this name already exists. The draft was saved; the agent's name did not change.",
    );
  });

  it("also includes the description and order of preference", async () => {
    const { campo: field } = openEditor();
    fireEvent.change(field("description"), { target: { value: "cuida do primeiro contato" } });
    fireEvent.change(field("priority"), { target: { value: "700" } });
    const registration = await saveDraft();
    expect(registration).toMatchObject({
      description: "cuida do primeiro contato",


      priority: 700,
    });
  });

  it("lets delete the description — empty on the screen is null in the bank, not the old one", async () => {
    const { campo: field } = openEditor();
    fireEvent.change(field("description"), { target: { value: "   " } });
    const registration = await saveDraft();
    expect(registration).toHaveProperty("description", null);
  });

  it("refuses a preference order outside 0..1000 by the same server ruler", async () => {


    const { campo: field } = openEditor();
    fireEvent.change(field("priority"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: /Save draft/i }));
    await waitFor(() =>
      expect(screen.getByText(/preference order ranges from 0 to 1000/i)).toBeInTheDocument(),
    );
    expect(actions.salvar, "mandou um valor que o servidor recusa").not.toHaveBeenCalled();
  });
});

describe("agent editor — skills per agent (9107)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.salvar.mockResolvedValue({ ok: true, data: { version_id: "v2", version_number: 2 } });
  });

  async function versionSaves(skillNames: string[] | null | undefined) {
    const version = skillNames === undefined ? VERSION : { ...VERSION, skill_names: skillNames };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <AgentForm
          mode="edit"
          agent={AGENT_ROW as never}
          credentials={CREDENTIALS as never}
          channelSessions={SESSIONS as never}
          draft={null}
          published={version as never}
          base={version as never}
          draftObsoleto={null}
          skills={[{ name: "agendamento", description: "Marca horário." }]}
        />
      </QueryClientProvider>,
    );
    const name = container.querySelector("#name");
    if (!name) throw new Error("campo #name não existe na tela");
    fireEvent.change(name, { target: { value: "Recepção 2" } });
    fireEvent.click(screen.getByRole("button", { name: /Save draft/i }));
    await waitFor(() => expect(actions.salvar).toHaveBeenCalled());
    return actions.salvar.mock.calls[0]?.[1] as Record<string, unknown>;
  }

  it("version before 9107 (without the column) saved with skill_names null = all", async () => {
    expect(await versionSaves(undefined)).toHaveProperty("skill_names", null);
  });

  it("the version's own list returns intact in the saved draft", async () => {
    expect(await versionSaves(["agendamento"])).toHaveProperty("skill_names", ["agendamento"]);
  });
});

describe("agent editor — view photos the client uploads (9108)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.salvar.mockResolvedValue({ ok: true, data: { version_id: "v2", version_number: 2 } });
  });

  async function save(view: boolean | undefined, clickInKey: boolean) {
    const version = view === undefined ? VERSION : { ...VERSION, image_vision_enabled: view };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <AgentForm
          mode="edit"
          agent={AGENT_ROW as never}
          credentials={CREDENTIALS as never}
          channelSessions={SESSIONS as never}
          draft={null}
          published={version as never}
          base={version as never}
          draftObsoleto={null}
        />
      </QueryClientProvider>,
    );
    const key = container.querySelector("#image_vision_enabled");
    if (!key) throw new Error("a chave #image_vision_enabled não existe na tela");
    if (clickInKey) fireEvent.click(key);
    else {
      const name = container.querySelector("#name");
      if (!name) throw new Error("campo #name não existe na tela");
      fireEvent.change(name, { target: { value: "Recepção 2" } });
    }
    fireEvent.click(screen.getByRole("button", { name: /Save draft/i }));
    await waitFor(() => expect(actions.salvar).toHaveBeenCalled());
    return actions.salvar.mock.calls[0]?.[1] as Record<string, unknown>;
  }

  it("help tells the cost and what happens off", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AgentForm
          mode="edit"
          agent={AGENT_ROW as never}
          credentials={CREDENTIALS as never}
          channelSessions={SESSIONS as never}
          draft={null}
          published={VERSION as never}
          base={VERSION as never}
          draftObsoleto={null}
        />
      </QueryClientProvider>,
    );
    const help = screen.getByTestId("visao-de-foto-ajuda").textContent ?? "";
    expect(help).toContain("each described photo is a paid call to an AI model with vision.");
    expect(help).toContain("Off, it knows a photo arrived but doesn't see what it shows, and can ask the client to describe it.");
  });

  it("version before 9108 (without the column) opens ON and saves true", async () => {
    expect(await save(undefined, false)).toHaveProperty("image_vision_enabled", true);
  });

  it("turn off the key and save writes false to the draft", async () => {
    expect(await save(true, true)).toHaveProperty("image_vision_enabled", false);
  });

  it("turning the key back on from an off version writes true", async () => {
    expect(await save(false, true)).toHaveProperty("image_vision_enabled", true);
  });
});

interface Recordings {
  cadastro: Record<string, unknown> | null;
  filtros: Array<[string, unknown]>;
  versao: Record<string, unknown> | null;
}

let recorded: Recordings;

function adminDouble(agent: Record<string, unknown>) {
  return {
    from: (table: string) => {
      if (table === "ai_agents") {
        const sel: Record<string, unknown> = {
          eq: () => sel,
          maybeSingle: async () => ({ data: agent, error: null }),
        };
        const upd = {
          eq: (col: string, val: unknown) => {
            recorded.filtros.push([col, val]);
            return upd;
          },
          then: (r: (v: { error: null }) => unknown) => r({ error: null }),
        };
        return {
          select: () => sel,
          update: (payload: Record<string, unknown>) => {
            recorded.cadastro = payload;
            return upd;
          },
        };
      }
      const selOf = () => {
        const sel: Record<string, unknown> = {
          eq: () => sel,
          order: () => sel,
          limit: () => sel,
          maybeSingle: async () => ({ data: { version_number: 1 }, error: null }),
          then: (r: (v: { data: unknown[]; error: null }) => unknown) =>
            r({ data: [], error: null }),
        };
        return sel;
      };
      return {
        select: () => selOf(),
        insert: (payload: Record<string, unknown>) => {
          recorded.versao = payload;
          return {
            select: () => ({
              single: async () => ({ data: { id: "v2", version_number: 2 }, error: null }),
            }),
          };
        },
      };
    },
  };
}

const VERSION_PAYLOAD = {
  system_prompt: VERSION.system_prompt,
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
  operator_enabled: false,
  operator_model: null,
  operator_tool_ids: [],
  pipeline_ids: [],
  knowledge_source_ids: [],
};

const REGISTRATION_CURRENT = { id: AGENT, kind: "mcp_agent", archived_at: null, name: "Recepção", description: "atende quem chega", priority: 3, published_version_id: null };

async function saveInServer(registration: unknown, agent = REGISTRATION_CURRENT) {
  vi.mocked(createAdminClient).mockReturnValue(adminDouble(agent) as never);
  const real = await vi.importActual<typeof import("@/app/app/ai/agents/[id]/_actions")>(
    "@/app/app/ai/agents/[id]/_actions",
  );
  return (real.saveAgentDraftAction as (a: string, b: unknown, c: unknown) => Promise<unknown>)(
    AGENT,
    VERSION_PAYLOAD,
    registration,
  );
}

describe("saveAgentDraftAction — the agent registration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scene.escopo = { ok: true };
    recorded = { cadastro: null, filtros: [], versao: null };
  });

  it("writes name, description and order to ai_agents, filtering the organization", async () => {
    const response = (await saveInServer({
      name: "Vitória",
      description: "primeiro contato",
      priority: 700,
    })) as { ok: boolean };

    expect(response.ok, JSON.stringify(response)).toBe(true);
    expect(recorded.cadastro, "nada foi gravado no cadastro do agente").not.toBeNull();
    expect(recorded.cadastro).toMatchObject({
      name: "Vitória",
      description: "primeiro contato",
      priority: 700,
    });

    expect(
      recorded.filtros,
      "UPDATE em ai_agents sem filtro de organização — service role bypassa RLS",
    ).toContainEqual(["organization_id", ORG]);
    expect(recorded.filtros).toContainEqual(["id", AGENT]);
    expect(vi.mocked(audit).mock.calls.map((c) => (c[0] as { action: string }).action)).toContain(
      "ai_agent.updated",
    );


    expect(vi.mocked(revalidatePath).mock.calls.flat()).toContain("/app/ai/agents");
  });

  it("does not write anything when version scope is invalid", async () => {
    scene.escopo = { ok: false };
    const response = (await saveInServer({
      name: "Vitória",
      description: null,
      priority: 700,
    })) as { ok: boolean };

    expect(response.ok).toBe(false);
    expect(recorded.cadastro, "gravou o nome mesmo recusando o salvamento").toBeNull();
    expect(recorded.versao).toBeNull();
  });

  it("refuses a preference order outside 0..1000", async () => {
    const response = (await saveInServer({
      name: "Vitória",
      description: null,
      priority: 5000,
    })) as { ok: boolean; error?: string };
    expect(response.ok).toBe(false);
    expect(response.error).toBe("validation_failed");
    expect(recorded.cadastro).toBeNull();
  });

  it("round that did not change the registration does not become an audit line", async () => {
    const response = (await saveInServer({
      name: "Recepção",
      description: "atende quem chega",
      priority: 3,
    })) as { ok: boolean };
    expect(response.ok).toBe(true);
    expect(recorded.cadastro, "gravou um UPDATE que não mudou nada").toBeNull();
    expect(
      vi.mocked(audit).mock.calls.map((c) => (c[0] as { action: string }).action),
    ).not.toContain("ai_agent.updated");
  });
});

describe("every form field travels in some payload", () => {
  it("FormState keys are covered by submission constructors", () => {
    const source = readFileSync(
      join(process.cwd(), "app/app/ai/agents/[id]/_components/AgentForm.tsx"),
      "utf8",
    );

    const block = (re: RegExp, label: string) => {
      const m = re.exec(source);
      if (!m?.[1]) throw new Error(`não achei ${label} em AgentForm.tsx`);
      return m[1];
    };

    const state = block(/interface FormState \{\n([\s\S]*?)\n\}/, "interface FormState");
    const fields = [...state.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]!);


    expect(fields.length, "não li os campos de FormState").toBeGreaterThan(20);

    const sent = new Set(
      [...source.matchAll(/function to\w*Payload\(s: FormState\) \{\n([\s\S]*?)\n\}/g)]
        .flatMap((m) => [...m[1]!.matchAll(/^ {4}(\w+):/gm)])
        .map((m) => m[1]!),
    );
    expect(sent.size, "não li nenhum construtor de payload").toBeGreaterThan(20);

    const esquecidos = fields.filter((c) => !sent.has(c));
    expect(
      esquecidos,
      `estes campos são editáveis na tela e NENHUM payload os leva ao servidor: ${esquecidos.join(", ")}`,
    ).toEqual([]);
  });
});

describe("agent editor — when to speak: the client asks (#4345)", () => {
  function openWithVoice(when: string, locale?: string) {
    actions.salvar.mockResolvedValue({ ok: true, data: { version_id: "v2", version_number: 2 } });
    const version = { ...VERSION, voz_enabled: true, voz_quando: when };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <IdiomaProvider locale={locale}>
        <QueryClientProvider client={qc}>
          <AgentForm
            mode="edit"
            agent={AGENT_ROW as never}
            credentials={CREDENTIALS as never}
            channelSessions={SESSIONS as never}
            draft={null}
            published={version as never}
            base={version as never}
            draftObsoleto={null}
          />
        </QueryClientProvider>
      </IdiomaProvider>,
    );
    return container;
  }

  it("the version recorded with the new mode shows the option in the selector", () => {
    const container = openWithVoice("quando_pede");
    expect(container.querySelector("#voz_quando")).toHaveTextContent(
      "When the customer sends or asks for audio",
    );
  });

  it("help says who keeps receiving text", () => {
    openWithVoice("quando_pede");
    expect(
      screen.getByText(/Anyone who asks to continue in text keeps receiving text/i),
    ).toBeInTheDocument();
  });

  it("new mode cuts through Save Draft without falling into default", async () => {
    const container = openWithVoice("quando_pede");


    fireEvent.change(container.querySelector("#name") as HTMLInputElement, {
      target: { value: "Recepção que fala" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save draft/i }));
    await waitFor(() => expect(actions.salvar).toHaveBeenCalled());

    expect(actions.salvar.mock.calls[0]?.[1]).toHaveProperty("voz_quando", "quando_pede");
  });

  it("in Spanish the new label leaves the dictionary", () => {
    const container = openWithVoice("quando_pede", "es");
    expect(container.querySelector("#voz_quando")).toHaveTextContent(
      "When the customer sends or asks for audio",
    );
  });
});
