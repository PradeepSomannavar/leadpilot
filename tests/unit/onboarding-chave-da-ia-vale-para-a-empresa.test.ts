import { beforeEach, describe, expect, it, vi } from "vitest";

interface Query {
  table: string;
  op: "select" | "update";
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

const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const USER = "11111111-1111-4111-8111-111111111111";

let responder: (c: Query) => Answer;

let writes: { orgId: string; settings: Record<string, unknown> }[] = [];

let orgIdUpdated: string | null = null;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: USER, email: "dono@qa.local", full_name: "Owner" })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "QA", role: "admin" })),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerFalse() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => {
    throw new Error(
      "o passo NÃO pode gravar em `organizations` pelo client de sessão (policy orgs_write_platform_admin)",
    );
  },
}));
vi.mock("@/lib/ai/credenciais/guardar", () => ({
  guardarCredencial: vi.fn(async () => ({ ok: true, id: "cred-1", last4: "7193" })),
}));

import { salvarChaveDaIa } from "@/app/actions/onboarding/chaveDaIa";
import { guardarCredencial } from "@/lib/ai/credenciais/guardar";


function customerFalse() {
  const open = (table: string) => {
    const c: Query = { table, op: "select", payload: null, filtros: {}, colunas: "" };
    const resolve = () => Promise.resolve(responder(c));
    const b = {
      select: (columns?: string) => {
        if (typeof columns === "string") c.colunas = columns;
        return b;
      },
      update: (payload: Record<string, unknown>) => {
        c.op = "update";
        c.payload = payload;
        return b;
      },
      eq: (column: string, value: unknown) => {
        c.filtros[column] = value;
        return b;
      },
      is: (column: string, value: unknown) => {
        c.filtros[`is:${column}`] = value;
        return b;
      },
      limit: () => b,
      single: () => resolve(),
      maybeSingle: () => resolve(),
      then: (ok: (r: Answer) => unknown, inValue?: (e: unknown) => unknown) => resolve().then(ok, inValue),
    };
    return b;
  };
  return { from: open } as never;
}

interface World {

  modelosPorProvedor?: Record<string, string>;

  settings?: Record<string, unknown> | null;

  erroLeitura?: ErrorDb;

  escritaCasaZeroLinhas?: boolean;
}

function buildDatabase(world: World = {}) {
  const templates = world.modelosPorProvedor ?? { anthropic: "claude-sonnet-5" };
  const settingsCurrent = world.settings === undefined ? { llm: { provider: "anthropic", default_model: "claude-sonnet-5" } } : world.settings;

  responder = (c) => {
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
                input_price_per_million_cents: 150,
                output_price_per_million_cents: 600,
              },
            ]
          : [],
        error: null,
      };
    }

    if (c.table === "organizations") {
      if (c.op === "update") {
        const orgId = String(c.filtros.id ?? "");
        orgIdUpdated = orgId;
        const settings = (c.payload?.settings ?? {}) as Record<string, unknown>;
        if (world.escritaCasaZeroLinhas) return { data: null, error: null };
        writes.push({ orgId, settings });
        return { data: { settings }, error: null };
      }
      if (world.erroLeitura) return { data: null, error: world.erroLeitura };
      return { data: { settings: settingsCurrent }, error: null };
    }

    throw new Error(`tabela não dublada no teste: ${c.table}`);
  };
}

function form(fields: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.set("provider", "openai");
  fd.set("api_key", "sk-de-teste-1234567");
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  writes = [];
  orgIdUpdated = null;
  (guardarCredencial as unknown as { mockResolvedValue: (v: unknown) => void }).mockResolvedValue({
    ok: true,
    id: "cred-1",
    last4: "7193",
  });
});

describe("onboarding: the AI chosen in the key step applies to the entire company", () => {
  it("#1007: Pasting the OpenAI key writes the PAR — provider and DELE catalog model", async () => {
    buildDatabase({ modelosPorProvedor: { anthropic: "claude-sonnet-5", openai: "gpt-5-mini" } });

    const r = await salvarChaveDaIa(form());

    expect(r.ok).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.settings.llm).toEqual({
      provider: "openai",
      default_model: "gpt-5-mini",
    });
    expect(r.ok && r.padrao).toEqual({ provider: "openai", modelo: "gpt-5-mini" });
  });

  it("the model comes from the chosen provider's catalog, not from what was already in the settings", async () => {
    buildDatabase({
      settings: { llm: { provider: "anthropic", default_model: "claude-sonnet-5" } },
      modelosPorProvedor: { anthropic: "claude-sonnet-5", openai: "gpt-5-mini" },
    });

    await salvarChaveDaIa(form());

    const llm = writes[0]!.settings.llm as Record<string, unknown>;
    expect(llm.default_model).toBe("gpt-5-mini");
    expect(llm.default_model).not.toBe("claude-sonnet-5");
  });

  it("does not overwrite the rest of settings or the rest of llm — it is MERGE at both levels", async () => {
    buildDatabase({
      settings: {
        branding: { accent_hex: "#112233" },
        security: { mfa_required: true },
        onboarding_state: { step: "ai" },
        llm: {
          provider: "anthropic",
          default_model: "claude-sonnet-5",
          params: { temperature: 0.2 },
          enabled_models: ["gpt-5-mini"],
        },
      },
      modelosPorProvedor: { anthropic: "claude-sonnet-5", openai: "gpt-5-mini" },
    });

    await salvarChaveDaIa(form());

    const s = writes[0]!.settings;
    expect(s.branding).toEqual({ accent_hex: "#112233" });
    expect(s.security).toEqual({ mfa_required: true });
    expect(s.onboarding_state).toEqual({ step: "ai" });
    expect(s.llm).toEqual({
      provider: "openai",
      default_model: "gpt-5-mini",
      params: { temperature: 0.2 },
      enabled_models: ["gpt-5-mini"],
    });
  });

  it("writes to the SESSION organization: the `organization_id` of the body is ignored", async () => {
    buildDatabase({ modelosPorProvedor: { anthropic: "claude-sonnet-5", openai: "gpt-5-mini" } });

    await salvarChaveDaIa(form({ organization_id: OTHER_ORG, org_id: OTHER_ORG }));

    expect(orgIdUpdated).toBe(ORG);
    expect(writes.map((e) => e.orgId)).toEqual([ORG]);
  });

  it("catalog of the chosen provider EMPTY: does not change the provider halfway — and the screen tells you why", async () => {
    buildDatabase({ modelosPorProvedor: { anthropic: "claude-sonnet-5" } });

    const r = await salvarChaveDaIa(form({ provider: "openrouter" }));

    expect(r.ok).toBe(true);
    expect(writes).toHaveLength(0);
    expect(r.ok && r.padrao).toBeNull();
    expect(r.ok && r.aviso).toBe("sem_modelo_no_catalogo");

    expect(r.ok && r.final).toBe("7193");
    expect(guardarCredencial).toHaveBeenCalledTimes(1);
  });

  it("Our error when recording: the key remains saved and the screen receives the warning, not the silence", async () => {
    buildDatabase({
      modelosPorProvedor: { anthropic: "claude-sonnet-5", openai: "gpt-5-mini" },
      escritaCasaZeroLinhas: true,
    });

    const r = await salvarChaveDaIa(form());

    expect(r.ok).toBe(true);
    expect(r.ok && r.padrao).toBeNull();
    expect(r.ok && r.aviso).toBe("nao_gravou");
  });

  it("Jev's key does NOT become the company's AI: he decides, he doesn't talk", async () => {
    buildDatabase();

    const r = await salvarChaveDaIa(form({ provider: "typesafe", api_key: "apikey_de_teste_1234567" }));

    expect(r.ok).toBe(false);
    expect(guardarCredencial).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });
});
