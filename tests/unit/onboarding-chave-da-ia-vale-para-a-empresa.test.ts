import { beforeEach, describe, expect, it, vi } from "vitest";

interface Consulta {
  table: string;
  op: "select" | "update";
  payload: Record<string, unknown> | null;
  filtros: Record<string, unknown>;
  colunas: string;
}
type ErroDb = { code?: string; message: string } | null;
interface Resposta {
  data: unknown;
  error: ErroDb;
}

const ORG = "22222222-2222-4222-8222-222222222222";
/** A organização "de outro cliente", que o corpo do formulário não pode alcançar. */
const OUTRA_ORG = "99999999-9999-4999-8999-999999999999";
const USER = "11111111-1111-4111-8111-111111111111";

let responder: (c: Consulta) => Resposta;
/** Toda UPDATE que o passo mandou — é sobre isto que as asserções falam. */
let escritas: { orgId: string; settings: Record<string, unknown> }[] = [];
/** O org id que o `.eq("id", …)` do UPDATE recebeu. */
let orgIdAtualizado: string | null = null;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: USER, email: "dono@qa.local", full_name: "Owner" })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "QA", role: "admin" })),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => clienteFalso() }));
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

/** Construtor de consulta no formato do PostgREST: encadeável, thenable. */
function clienteFalso() {
  const abrir = (table: string) => {
    const c: Consulta = { table, op: "select", payload: null, filtros: {}, colunas: "" };
    const resolver = () => Promise.resolve(responder(c));
    const b = {
      select: (colunas?: string) => {
        if (typeof colunas === "string") c.colunas = colunas;
        return b;
      },
      update: (payload: Record<string, unknown>) => {
        c.op = "update";
        c.payload = payload;
        return b;
      },
      eq: (coluna: string, valor: unknown) => {
        c.filtros[coluna] = valor;
        return b;
      },
      is: (coluna: string, valor: unknown) => {
        c.filtros[`is:${coluna}`] = valor;
        return b;
      },
      limit: () => b,
      single: () => resolver(),
      maybeSingle: () => resolver(),
      then: (ok: (r: Resposta) => unknown, no?: (e: unknown) => unknown) => resolver().then(ok, no),
    };
    return b;
  };
  return { from: abrir } as never;
}

interface Mundo {
  /** O modelo curado (`is_default_for_provider`) de cada provedor. */
  modelosPorProvedor?: Record<string, string>;
  /** O `settings` que a organização já tinha antes do passo. */
  settings?: Record<string, unknown> | null;
  /** Erro na leitura do settings. */
  erroLeitura?: ErroDb;
  /** A UPDATE casa zero linhas (o modo de falha mudo do PostgREST). */
  escritaCasaZeroLinhas?: boolean;
}

function montarBanco(mundo: Mundo = {}) {
  const modelos = mundo.modelosPorProvedor ?? { anthropic: "claude-sonnet-5" };
  const settingsAtuais = mundo.settings === undefined ? { llm: { provider: "anthropic", default_model: "claude-sonnet-5" } } : mundo.settings;

  responder = (c) => {
    if (c.table === "ai_models") {
      const provider = String(c.filtros.provider ?? "");
      const modelId = modelos[provider];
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
        orgIdAtualizado = orgId;
        const settings = (c.payload?.settings ?? {}) as Record<string, unknown>;
        if (mundo.escritaCasaZeroLinhas) return { data: null, error: null };
        escritas.push({ orgId, settings });
        return { data: { settings }, error: null };
      }
      if (mundo.erroLeitura) return { data: null, error: mundo.erroLeitura };
      return { data: { settings: settingsAtuais }, error: null };
    }

    throw new Error(`tabela não dublada no teste: ${c.table}`);
  };
}

function formulario(campos: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.set("provider", "openai");
  fd.set("api_key", "sk-de-teste-1234567");
  for (const [k, v] of Object.entries(campos)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  escritas = [];
  orgIdAtualizado = null;
  (guardarCredencial as unknown as { mockResolvedValue: (v: unknown) => void }).mockResolvedValue({
    ok: true,
    id: "cred-1",
    last4: "7193",
  });
});

describe("onboarding: a IA escolhida no passo da chave vale para a empresa inteira", () => {
  it("#1007: colar a chave da OpenAI grava o PAR — provedor e o modelo do catálogo DELE", async () => {
    montarBanco({ modelosPorProvedor: { anthropic: "claude-sonnet-5", openai: "gpt-5-mini" } });

    const r = await salvarChaveDaIa(formulario());

    expect(r.ok).toBe(true);
    expect(escritas).toHaveLength(1);
    expect(escritas[0]!.settings.llm).toEqual({
      provider: "openai",
      default_model: "gpt-5-mini",
    });
    expect(r.ok && r.padrao).toEqual({ provider: "openai", modelo: "gpt-5-mini" });
  });

  it("o modelo sai do catálogo do provedor escolhido, não do que já estava no settings", async () => {
    montarBanco({
      settings: { llm: { provider: "anthropic", default_model: "claude-sonnet-5" } },
      modelosPorProvedor: { anthropic: "claude-sonnet-5", openai: "gpt-5-mini" },
    });

    await salvarChaveDaIa(formulario());

    const llm = escritas[0]!.settings.llm as Record<string, unknown>;
    expect(llm.default_model).toBe("gpt-5-mini");
    expect(llm.default_model).not.toBe("claude-sonnet-5");
  });

  it("não sobrescreve o resto do settings nem o resto do llm — é MERGE nos dois níveis", async () => {
    montarBanco({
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

    await salvarChaveDaIa(formulario());

    const s = escritas[0]!.settings;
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

  it("grava na organização da SESSÃO: o `organization_id` do corpo é ignorado", async () => {
    montarBanco({ modelosPorProvedor: { anthropic: "claude-sonnet-5", openai: "gpt-5-mini" } });

    await salvarChaveDaIa(formulario({ organization_id: OUTRA_ORG, org_id: OUTRA_ORG }));

    expect(orgIdAtualizado).toBe(ORG);
    expect(escritas.map((e) => e.orgId)).toEqual([ORG]);
  });

  it("catálogo do provedor escolhido VAZIO: não troca o provedor pela metade — e a tela diz por quê", async () => {
    montarBanco({ modelosPorProvedor: { anthropic: "claude-sonnet-5" } });

    const r = await salvarChaveDaIa(formulario({ provider: "openrouter" }));

    expect(r.ok).toBe(true);
    expect(escritas).toHaveLength(0);
    expect(r.ok && r.padrao).toBeNull();
    expect(r.ok && r.aviso).toBe("sem_modelo_no_catalogo");
    // A chave continua salva: o desfecho principal não é perdido pelo segundo.
    expect(r.ok && r.final).toBe("7193");
    expect(guardarCredencial).toHaveBeenCalledTimes(1);
  });

  it("falha nossa ao gravar: a chave segue salva e a tela recebe o aviso, não o silêncio", async () => {
    montarBanco({
      modelosPorProvedor: { anthropic: "claude-sonnet-5", openai: "gpt-5-mini" },
      escritaCasaZeroLinhas: true,
    });

    const r = await salvarChaveDaIa(formulario());

    expect(r.ok).toBe(true);
    expect(r.ok && r.padrao).toBeNull();
    expect(r.ok && r.aviso).toBe("nao_gravou");
  });

  it("a chave do Jev NÃO vira a IA da empresa: ele decide, não conversa", async () => {
    montarBanco();

    const r = await salvarChaveDaIa(formulario({ provider: "typesafe", api_key: "apikey_de_teste_1234567" }));

    expect(r.ok).toBe(false);
    expect(guardarCredencial).not.toHaveBeenCalled();
    expect(escritas).toEqual([]);
  });
});
