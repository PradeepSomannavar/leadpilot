import { beforeEach, describe, expect, it, vi } from "vitest";

interface Query {
  table: string;
  op: "select" | "insert" | "update";
  payload: Record<string, unknown> | null;
  filtros: Record<string, unknown>;
  colunas: string;
}
type ErrorDb = { code?: string; message: string } | null;
interface Answer {
  data: unknown;
  error: ErrorDb;
}

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";

const redirects: string[] = [];
let responder: (c: Query) => Answer;
let responderRpc: (name: string, args: Record<string, unknown>) => Answer;

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    redirects.push(url);
    const err = new Error(`NEXT_REDIRECT: ${url}`);
    (err as { digest?: string }).digest = `NEXT_REDIRECT;replace;${url}`;
    throw err;
  },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/server", () => ({
  isMfaOutstanding: vi.fn(async () => false),
  loadAuthUser: vi.fn(async () => ({ id: USER, email: "dono@qa.local", full_name: "Owner" })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "QA", role: "admin" })),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerFalse() }));

import { createDefaultAgent, type CreateAgentResult } from "@/app/actions/onboarding/createDefaultAgent";
import { audit } from "@/lib/audit";

function customerFalse() {
  const open = (table: string) => {
    const c: Query = { table, op: "select", payload: null, filtros: {}, colunas: "" };
    const resolve = () => Promise.resolve(responder(c));
    const b = {
      select: (columns?: string) => {
        if (typeof columns === "string") c.colunas = columns;
        return b;
      },
      insert: (payload: Record<string, unknown>) => {
        c.op = "insert";
        c.payload = payload;
        return b;
      },
      update: (payload: Record<string, unknown>) => {
        c.op = "update";
        c.payload = payload;
        return b;
      },


      upsert: (payload: Record<string, unknown>) => {
        c.op = "insert";
        c.payload = payload;
        return b;
      },
      eq: (column: string, value: unknown) => {
        c.filtros[column] = value;
        return b;
      },
      is: (column: string, value: unknown) => {
        c.filtros[column] = value;
        return b;
      },


      in: (column: string, values: readonly unknown[]) => {
        c.filtros[`in:${column}`] = [...values];
        return b;
      },


      not: (column: string, op: string, value: unknown) => {
        c.filtros[`not:${column}`] = value;
        return b;
      },
      order: () => b,
      limit: () => b,
      single: () => resolve(),
      maybeSingle: () =>
        resolve().then((r) => ({
          ...r,
          data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data,
        })),
      then: (ok: (r: Answer) => unknown, inValue?: (e: unknown) => unknown) => resolve().then(ok, inValue),
    };
    return b;
  };
  return {
    from: open,
    rpc: (name: string, args: Record<string, unknown>) =>
      Promise.resolve(responderRpc(name, args)),
  } as never;
}

interface State {

  memoria: Record<string, unknown>[];

  ponteiroDaMemoria: string;
  agentes: Record<string, unknown>[];
  versoes: Record<string, unknown>[];
  eventos: Record<string, unknown>[];
  onboardingState: Record<string, unknown>;
}

interface World {
  credencial?: { id: string } | null;
  credenciais?: {
    id: string;
    provider?: string;
    validated_at?: string | null;
    is_active?: boolean;
    created_at?: string;
  }[];
  chaveDaInstalacao?: boolean;

  canais?: Answer;

  erroVersao?: ErrorDb;
  agentes?: Record<string, unknown>[];
  versoes?: Record<string, unknown>[];
  settings?: Record<string, unknown>;

  erroSettings?: ErrorDb;
  modelosPorProvedor?: Record<string, string>;
  funilPadrao?: { id: string } | null;

  erroMemoria?: ErrorDb;
  onboardedAt?: string | null;
}

const CHANNEL = {
  id: "canal-1",
  display_name: "Sales",
  status: "WORKING",
  phone_number: "5511999999999",
  waha_session_name: "org_2222_aaa",
};

function buildDatabase(world: World = {}): State {
  const state: State = {
    memoria: [],
    ponteiroDaMemoria: "",
    agentes: world.agentes ?? [],
    versoes: world.versoes ?? [],
    eventos: [],
    onboardingState: {},
  };
  const channels = world.canais ?? { data: [CHANNEL], error: null };

  const templates = world.modelosPorProvedor ?? { anthropic: "claude-sonnet-9" };

  responderRpc = (name, args) => {
    if (name !== "fn_publish_ai_agent_version") {
      throw new Error(`rpc não dublada no teste: ${name}`);
    }
    const version = state.versoes.find(
      (v) =>
        v.id === args.p_version_id &&
        v.agent_id === args.p_agent_id &&
        v.organization_id === args.p_org_id,
    );
    if (!version) return { data: null, error: { message: "version_not_found" } };
    if (
      args.p_expected_provenance &&
      version.provisioning_origin !== args.p_expected_provenance
    ) {
      return { data: null, error: { message: "existing_version_requires_review" } };
    }
    const agent = state.agentes.find(
      (a) => a.id === args.p_agent_id && a.organization_id === args.p_org_id,
    );
    if (!agent) return { data: null, error: { message: "agent_not_found" } };
    const previous = (agent.published_version_id as string | null | undefined) ?? null;
    version.status = "published";
    agent.published_version_id = version.id;
    return {
      data: [{
        agent_id: agent.id,
        version_id: version.id,
        previous_version_id: previous,
        published_at: "2026-09-06T12:00:00.000Z",
      }],
      error: null,
    };
  };

  const hasKey = world.chaveDaInstalacao !== false;
  for (const v of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"]) {
    if (hasKey) process.env[v] = "sk-de-teste";
    else delete process.env[v];
  }

  responder = (c) => {
    if (c.table === "channel_sessions") return channels;
    if (c.table === "ai_models") {
      const provider = String(c.filtros.provider ?? "");
      const modelId = templates[provider];
      return {
        data: modelId
          ? [
              {
                model_id: modelId,
                is_default_for_provider: true,
                supports_tools: true,
                input_price_per_million_cents: 100,
                output_price_per_million_cents: 200,
              },
            ]
          : [],
        error: null,
      };
    }

    if (c.table === "ai_agents") {
      if (c.op === "insert") {
        const row = { id: `agente-${state.agentes.length + 1}`, published_version_id: null, ...c.payload };
        state.agentes.push(row);
        return { data: { id: row.id, published_version_id: null }, error: null };
      }

      const target =
        c.filtros.is_default === true
          ? state.agentes.find((a) => a.is_default === true && a.organization_id === c.filtros.organization_id)
          : state.agentes.find((a) => a.id === c.filtros.id);
      if (!target) return { data: null, error: null };
      if (c.op === "update") Object.assign(target, c.payload);
      return { data: { id: target.id, published_version_id: target.published_version_id ?? null }, error: null };
    }

    if (c.table === "ai_agent_versions") {
      if (c.op === "insert") {
        if (world.erroVersao) return { data: null, error: world.erroVersao };
        const colide = state.versoes.some(
          (v) => v.agent_id === c.payload?.agent_id && v.version_number === c.payload?.version_number,
        );

        if (colide) {
          return {
            data: null,
            error: {
              code: "23505",
              message: 'duplicate key value violates unique constraint "ai_agent_versions_unique_number"',
            },
          };
        }
        const row = { id: `versao-${state.versoes.length + 1}`, ...c.payload };
        state.versoes.push(row);
        return { data: { id: row.id }, error: null };
      }
      const candidatas = state.versoes.filter(
        (v) =>
          v.agent_id === c.filtros.agent_id &&
          (!c.filtros.organization_id || v.organization_id === c.filtros.organization_id),
      );
      if (c.filtros.id) {
        return { data: candidatas.find((v) => v.id === c.filtros.id) ?? null, error: null };
      }
      if (c.filtros.version_number !== undefined) {
        const found = candidatas.find((v) => v.version_number === c.filtros.version_number);
        return { data: found ? { id: found.id } : null, error: null };
      }
      return { data: candidatas, error: null };
    }

    if (c.table === "organizations") {
      if (c.op === "update") {


        if ("onboarded_at" in c.filtros && c.filtros.onboarded_at === null && world.onboardedAt) {
          return { data: [], error: null };
        }
        state.onboardingState = (c.payload?.onboarding_state as Record<string, unknown>) ?? {};
        return { data: null, error: null };
      }
      if (c.colunas.includes("settings")) {
        if (world.erroSettings) return { data: null, error: world.erroSettings };
        return { data: { settings: world.settings ?? null }, error: null };
      }
      return { data: { onboarding_state: state.onboardingState, onboarded_at: world.onboardedAt ?? null }, error: null };
    }

    if (c.table === "org_memory_versions") {
      if (c.op === "insert") {
        if (world.erroMemoria) return { data: null, error: world.erroMemoria };
        const row: Record<string, unknown> = {
          id: `mem-${state.memoria.length + 1}`,
          ...c.payload,
        };
        state.memoria.push(row);
        return { data: { id: row.id, version_number: row.version_number }, error: null };
      }

      const last = state.memoria[state.memoria.length - 1];
      return { data: last ? { version_number: last.version_number } : null, error: null };
    }

    if (c.table === "org_memory_pointers") {
      state.ponteiroDaMemoria = String((c.payload as { version_id?: unknown })?.version_id ?? "");
      return { data: null, error: null };
    }



    if (c.table === "ai_provider_credentials") {
      const ANY_PROVIDER = "qualquer-provedor-perguntado";
      const rows = (
        world.credenciais ??
        (world.credencial
          ? [{ id: world.credencial.id, provider: ANY_PROVIDER, validated_at: "2026-09-10T00:00:00.000Z" }]
          : [])
      ).map((l) => ({
        id: l.id,
        provider: l.provider ?? ANY_PROVIDER,
        validated_at: l.validated_at ?? null,
        is_active: l.is_active ?? true,
        created_at: l.created_at ?? "2026-09-10T00:00:00.000Z",
      }));

      let filtradas = rows;
      if (c.filtros.provider !== undefined) {
        filtradas = filtradas.filter(
          (l) => l.provider === ANY_PROVIDER || l.provider === c.filtros.provider,
        );
      }
      if (c.filtros.is_active !== undefined) {
        filtradas = filtradas.filter((l) => l.is_active === c.filtros.is_active);
      }
      if ("validated_at" in c.filtros) {
        filtradas = filtradas.filter((l) => l.validated_at === c.filtros.validated_at);
      }
      if ("not:validated_at" in c.filtros) {
        filtradas = filtradas.filter((l) => l.validated_at !== c.filtros["not:validated_at"]);
      }

      filtradas = [...filtradas].sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { data: filtradas, error: null };
    }

    if (c.table === "crm_pipelines") {
      const pipeline = world.funilPadrao === undefined ? { id: "funil-1" } : world.funilPadrao;
      return { data: pipeline, error: null };
    }

    if (c.table === "event_log") {
      state.eventos.push(c.payload ?? {});
      return { data: null, error: null };
    }

    throw new Error(`tabela não dublada no teste: ${c.table}`);
  };

  return state;
}

function form(name = "Atendente IA", rules?: string): FormData {
  const fd = new FormData();
  fd.set("name", name);
  fd.set("prompt_template", "ecommerce_friendly");
  if (rules !== undefined) fd.set("regras_da_casa", rules);
  return fd;
}


async function click(name?: string, rules?: string): Promise<CreateAgentResult | "redirecionou"> {
  try {
    return await createDefaultAgent(form(name, rules));
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("NEXT_REDIRECT")) return "redirecionou";
    throw err;
  }
}

const FAILURE_TO_LIST: Answer = {
  data: null,
  error: { code: "42501", message: "permission denied for table channel_sessions" },
};

beforeEach(() => {
  redirects.length = 0;
});

describe("onboarding: impossible publication cannot end in silence", () => {
  it("error when listing channels becomes a reason in the response — does not exceed the contract", async () => {
    const state = buildDatabase({ canais: FAILURE_TO_LIST });

    const response = await click();

    expect(response).not.toBe("redirecionou");
    const r = response as CreateAgentResult;
    expect(r.ok).toBe(true);
    expect(r.ok && r.publish_error).toMatch(/permission denied for table channel_sessions/);

    expect(state.versoes).toHaveLength(0);
    expect(state.agentes[0]?.published_version_id ?? null).toBeNull();

    expect(redirects).toEqual([]);
  });

  it("the step is recorded even without publishing — state, event and agent exist", async () => {
    const state = buildDatabase({ canais: FAILURE_TO_LIST });

    await click();

    const ai = (state.onboardingState.ai ?? {}) as { agent_id?: string };
    expect(ai.agent_id).toBe(state.agentes[0]?.id);
    expect(state.eventos).toHaveLength(1);
    expect(state.eventos[0]?.payload).toMatchObject({ source: "onboarding", published: false });
  });

  it("second click does NOT create a second agent — the real damage from failure", async () => {
    const state = buildDatabase({ canais: FAILURE_TO_LIST });

    const first = (await click("Atendente IA")) as CreateAgentResult;
    const second = (await click("Atendente IA")) as CreateAgentResult;

    expect(state.agentes).toHaveLength(1);
    expect(first.ok && first.agent_id).toBe(second.ok && second.agent_id);

    expect(state.agentes.filter((a) => a.is_default === true)).toHaveLength(1);
  });

  it("repeating with the changed name edits the same agent, instead of multiplying", async () => {
    const state = buildDatabase({ canais: FAILURE_TO_LIST });

    await click("Atendente IA");
    await click("Sofia do Suporte");

    expect(state.agentes).toHaveLength(1);
    expect(state.agentes[0]?.name).toBe("Sofia do Suporte");
  });

  it("with channel available: publish and follow the wizard (the path that cannot be broken)", async () => {
    const state = buildDatabase();

    const response = await click();

    expect(response).toBe("redirecionou");
    expect(redirects).toEqual(["/onboarding"]);
    expect(state.versoes).toHaveLength(1);
    expect(state.versoes[0]).toMatchObject({ channel_session_id: "canal-1", status: "published" });
    expect(state.agentes[0]?.published_version_id).toBe("versao-1");
  });

  it("old step tab in an already configured org: the published agent leaves state, audit and event", async () => {
    const state = buildDatabase({ onboardedAt: "2026-01-01T00:00:00.000Z" });
    vi.mocked(audit).mockClear();

    const response = await click();

    expect(response).toBe("redirecionou");
    expect(state.versoes).toHaveLength(1);
    expect(state.eventos).toHaveLength(1);
    expect(vi.mocked(audit)).toHaveBeenCalled();
  });

  it("without any channel it is a KNOWN draft: follow the wizard and do not alarm", async () => {
    const state = buildDatabase({ canais: { data: [], error: null } });

    const response = await click();



    expect(response).toBe("redirecionou");
    expect(state.versoes).toHaveLength(0);
    expect(state.eventos[0]?.payload).toMatchObject({ published: false });
  });

  it("version of the onboarding itself already recorded: complete the retry without duplicating", async () => {
    const state = buildDatabase({
      agentes: [{ id: "agente-1", organization_id: ORG, is_default: true, published_version_id: null }],
      versoes: [{
        id: "versao-1",
        organization_id: ORG,
        agent_id: "agente-1",
        version_number: 1,
        provisioning_origin: "onboarding",
        status: "draft",
        provider: "anthropic",
        credential_id: null,
      }],
    });

    const response = await click();

    expect(response).toBe("redirecionou");
    expect(state.versoes).toHaveLength(1);
    expect(state.versoes[0]?.status).toBe("published");
    expect(state.agentes[0]?.published_version_id).toBe("versao-1");
  });

  it("draft created by a person is not published by onboarding retry", async () => {
    const state = buildDatabase({
      agentes: [{ id: "agente-1", organization_id: ORG, is_default: true, published_version_id: null }],
      versoes: [{
        id: "versao-1",
        organization_id: ORG,
        agent_id: "agente-1",
        version_number: 1,
        provisioning_origin: null,
        status: "draft",
        provider: "anthropic",
        credential_id: null,
      }],
    });

    const response = await click();

    expect(response).not.toBe("redirecionou");
    const r = response as CreateAgentResult;
    expect(r.ok).toBe(true);
    expect(r.ok && r.publish_error).toBe("existing_version_requires_review");
    expect(state.versoes).toHaveLength(1);
    expect(state.versoes[0]?.status).toBe("draft");
    expect(state.agentes[0]?.published_version_id ?? null).toBeNull();
  });

  it("failure to save the version also reaches the screen (it was a silent return)", async () => {
    buildDatabase({ erroVersao: { code: "42501", message: "permission denied for table ai_agent_versions" } });

    const response = (await click()) as CreateAgentResult;

    expect(response.ok && response.publish_error).toMatch(/permission denied for table ai_agent_versions/);
    expect(redirects).toEqual([]);
  });
});

describe("onboarding: the agent is born in the provider that the installation chose", () => {
  it("installation in OpenRouter publishes in OpenRouter — with the DELE model", async () => {
    const state = buildDatabase({
      settings: { llm: { provider: "openrouter", default_model: "claude-sonnet-5" } },
      modelosPorProvedor: { anthropic: "claude-sonnet-9", openrouter: "z-ai/glm-4.7" },
    });

    const response = await click();

    expect(response).toBe("redirecionou");
    expect(state.versoes).toHaveLength(1);
    expect(state.versoes[0]).toMatchObject({
      provider: "openrouter",
      model: "z-ai/glm-4.7",
      status: "published",
    });
  });

  it("the `default_model` from settings is NOT the source of the model", async () => {
    const state = buildDatabase({
      settings: { llm: { provider: "openrouter", default_model: "algum/modelo-do-settings" } },
      modelosPorProvedor: { anthropic: "claude-sonnet-9", openrouter: "z-ai/glm-4.7" },
    });

    await click();

    expect(state.versoes[0]?.model).toBe("z-ai/glm-4.7");
    expect(state.versoes[0]?.model).not.toBe("algum/modelo-do-settings");
  });

  it("Fresh VPS on OpenRouter: no model in the catalogue, it’s a draft and TELL me why", async () => {
    const state = buildDatabase({
      settings: { llm: { provider: "openrouter" } },
      modelosPorProvedor: { anthropic: "claude-sonnet-9" },
    });

    const response = await click();

    expect(response).not.toBe("redirecionou");
    const r = response as CreateAgentResult;
    expect(r.ok).toBe(true);
    expect(r.ok && r.publish_blocked_by).toBe("modelo");
    expect(state.versoes).toHaveLength(0);
    expect(state.agentes[0]?.published_version_id ?? null).toBeNull();

    expect(redirects).toEqual([]);
  });

  it("control: installation without registered choice follows on Anthropic, and publishes", async () => {


    const state = buildDatabase();

    const response = await click();

    expect(response).toBe("redirecionou");
    expect(state.versoes[0]).toMatchObject({ provider: "anthropic", model: "claude-sonnet-9" });
  });

  it("born being able to change CRM: linked capabilities and funnel in scope", async () => {
    const state = buildDatabase();

    await click();

    const version = state.versoes[0] as { tool_ids?: string[]; pipeline_ids?: string[] };
    expect(version.tool_ids?.length ?? 0).toBeGreaterThan(0);
    expect(version.pipeline_ids).toEqual(["funil-1"]);
  });

  it("the capabilities recorded are those of the standard — not a parallel list", async () => {
    const { defaultOnboardingCapabilities: capabilitiesPatternOnboarding } = await import("@/lib/ai/agents/capabilities-padrao");
    const state = buildDatabase();

    await click();

    expect((state.versoes[0] as { tool_ids?: string[] }).tool_ids).toEqual(
      capabilitiesPatternOnboarding(),
    );
  });

  it("without an input funnel, the scope is born EMPTY — never a kicked funnel", async () => {


    const state = buildDatabase({ funilPadrao: null });

    await click();

    expect((state.versoes[0] as { pipeline_ids?: string[] }).pipeline_ids).toEqual([]);
  });

  it("cannot READ the provider: it does not publish — publishing with a kick is the original defect", async () => {
    const state = buildDatabase({
      erroSettings: { code: "42501", message: "permission denied for table organizations" },
    });

    const response = await click();

    expect(response).not.toBe("redirecionou");
    const r = response as CreateAgentResult;
    expect(r.ok && r.publish_error).toMatch(/permission denied for table organizations/);
    expect(state.versoes).toHaveLength(0);
  });
});

describe("onboarding: what the employee knows about the business", () => {
  it("the rules written in the step became the memory of the organization, published", async () => {
    const state = buildDatabase();

    await click("Atendente IA", "Horário: 9h às 18h. Nunca prometa desconto.");

    expect(state.memoria).toHaveLength(1);
    expect(state.memoria[0]).toMatchObject({
      organization_id: ORG,
      version_number: 1,
      content: "Horário: 9h às 18h. Nunca prometa desconto.",
    });

    expect(state.ponteiroDaMemoria).toBe("mem-1");
  });

  it("DO NOT go to the agent prompt — otherwise the second agent is born without them", async () => {
    const state = buildDatabase();

    await click("Atendente IA", "Nunca prometa desconto.");

    const prompt = String((state.versoes[0] as { system_prompt?: string }).system_prompt ?? "");
    expect(prompt).not.toContain("Nunca prometa desconto");
  });

  it("blank field does not publish empty memory", async () => {
    const state = buildDatabase();

    await click("Atendente IA", "   ");

    expect(state.memoria).toHaveLength(0);
  });

  it("failure to save the rules DOES NOT drop the step — but it appears on the screen", async () => {


    const state = buildDatabase({
      erroMemoria: { code: "42501", message: "permission denied for table org_memory_versions" },
    });

    const response = await click("Atendente IA", "Horário: 9h às 18h.");

    expect(response).not.toBe("redirecionou");
    const r = response as CreateAgentResult;
    expect(r.ok && r.regras_nao_salvas).toMatch(/permission denied for table org_memory_versions/);

    expect(state.versoes).toHaveLength(1);
    expect(redirects).toEqual([]);
  });

  it("the prompt knows the name of the business (and does not mention an online store)", async () => {


    const state = buildDatabase();

    await click();

    const prompt = String((state.versoes[0] as { system_prompt?: string }).system_prompt ?? "");
    expect(prompt).toContain("QA");
    expect(prompt).not.toMatch(/loja online|e-commerce/i);
  });
});

describe("onboarding: which key does the employee use", () => {
  it("without registered credentials, the version uses the INSTALLATION key", () => {


    const state = buildDatabase({ credencial: null, chaveDaInstalacao: true });
    return click().then(() => {
      expect(state.versoes).toHaveLength(1);
      expect(state.versoes[0]!.credential_id).toBeNull();
    });
  });

  it("with the organization's validated credential, it is HER that the version points to", async () => {
    const state = buildDatabase({ credencial: { id: "cred-9" }, chaveDaInstalacao: false });
    await click();
    expect(state.versoes).toHaveLength(1);
    expect(state.versoes[0]!.credential_id).toBe("cred-9");
  });

  it("without EITHER of the two, it does not publish — and the screen receives the right cause", async () => {
    const state = buildDatabase({ credencial: null, chaveDaInstalacao: false });
    const r = await click();
    expect(r).not.toBe("redirecionou");
    const response = r as Exclude<CreateAgentResult, { ok: false }>;
    expect(response.publish_blocked_by).toBe("chave");
    expect(response.provider).toBe("anthropic");

    expect(state.agentes).toHaveLength(1);
    expect(state.versoes).toHaveLength(0);
  });

  it("#1007: key pasted in ANOTHER provider DOES NOT publish — the ORGANIZATION provider applies", async () => {
    const state = buildDatabase({
      chaveDaInstalacao: false,
      credenciais: [
        { id: "cred-openai", provider: "openai", validated_at: "2026-09-15T10:00:00.000Z" },
      ],
      modelosPorProvedor: { anthropic: "claude-sonnet-9", openai: "gpt-5-mini" },
    });

    const r = await click();

    expect(r).not.toBe("redirecionou");
    const response = r as Exclude<CreateAgentResult, { ok: false }>;
    expect(response.publish_blocked_by).toBe("chave");

    expect(response.provider).toBe("anthropic");


    expect(response.chave_em_verificacao).toBeUndefined();

    expect(state.versoes).toHaveLength(0);
    expect(state.agentes[0]?.published_version_id ?? null).toBeNull();
    expect(redirects).toEqual([]);
  });

  it("#1007 (control): with the INSTALLATION key, its provider continues to win", async () => {
    const state = buildDatabase({
      chaveDaInstalacao: true,
      credenciais: [
        { id: "cred-openai", provider: "openai", validated_at: "2026-09-15T10:00:00.000Z" },
      ],
      modelosPorProvedor: { anthropic: "claude-sonnet-9", openai: "gpt-5-mini" },
    });

    await click();

    expect(state.versoes).toHaveLength(1);
    expect(state.versoes[0]!.provider).toBe("anthropic");
    expect(state.versoes[0]!.model).toBe("claude-sonnet-9");
    expect(state.versoes[0]!.credential_id).toBeNull();
  });

  it("#1007: key pasted and NOT yet confirmed — the warning names the ORGANIZATION provider", async () => {
    const otherProvider = buildDatabase({
      chaveDaInstalacao: false,
      credenciais: [{ id: "cred-openai", provider: "openai", validated_at: null }],
      modelosPorProvedor: { anthropic: "claude-sonnet-9" },
    });

    const r1 = await click();

    expect(r1).not.toBe("redirecionou");
    const response1 = r1 as Exclude<CreateAgentResult, { ok: false }>;
    expect(response1.publish_blocked_by).toBe("chave");
    expect(response1.provider).toBe("anthropic");
    expect(response1.chave_em_verificacao).toBeUndefined();
    expect(otherProvider.versoes).toHaveLength(0);

    const providerOfCompany = buildDatabase({
      chaveDaInstalacao: false,
      credenciais: [{ id: "cred-anthropic", provider: "anthropic", validated_at: null }],
      modelosPorProvedor: { anthropic: "claude-sonnet-9" },
    });

    const r2 = await click();

    expect(r2).not.toBe("redirecionou");
    const response2 = r2 as Exclude<CreateAgentResult, { ok: false }>;
    expect(response2.publish_blocked_by).toBe("chave");
    expect(response2.chave_em_verificacao).toBe("anthropic");
    expect(providerOfCompany.versoes).toHaveLength(0);
  });

  it("the employee is born into the CURRENT format of the product, not the legacy", async () => {
    const state = buildDatabase({ credencial: null, chaveDaInstalacao: true });
    await click();
    expect(state.agentes).toHaveLength(1);
    expect(state.agentes[0]!.kind).toBe("mcp_agent");
  });
});
