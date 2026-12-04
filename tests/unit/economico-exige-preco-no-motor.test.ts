import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import {
  EXPLICACAO_DA_ORIGEM,
  escolherModeloEconomico,
  type ModeloDoCatalogoEconomico,
} from "@/lib/ai/pontos/resolver";
import { traduzir } from "@/lib/i18n/dicionario";
import { decidirParaOSeam, esquecerCatalogoEconomico } from "@/lib/agent-engine/edge/llm/binding-do-ponto";
import { precoDoModelo, temPrecoNoMotor } from "@/lib/agent-engine/edge/llm/pricing";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
const database = vi.hoisted(() => ({
  lista: {} as Record<string, unknown[]>,
  unica: {} as Record<string, unknown>,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: database.unica[table] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
          Promise.resolve({ data: database.lista[table] ?? [], error: null }).then(ok, error),
      };
      for (const m of ["select", "eq", "is", "not", "order", "limit"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

import { GET } from "@/app/api/v1/ai/providers/route";

const ORG = "11111111-1111-4111-8111-111111111111";

const m = (model_id: string, input: number, output: number): ModeloDoCatalogoEconomico => ({
  provider: "openai",
  model_id,
  input_price_per_million_cents: input,
  output_price_per_million_cents: output,
  supports_tools: true,
  supports_embedding: false,
});


const CATALOG = [
  m("gpt-5.6-terra", 200, 1200),
  m("gpt-5-mini", 150, 600),
  m("gpt-5.6-luna", 20, 120),
  m("gpt-5.4-nano", 20, 125),
];

const ONLY_MINI = ["gpt-5.6-terra", "gpt-5-mini"];



it("premise: the engine charges the ground and does not charge the gpt-5-mini", () => {
  expect(precoDoModelo("gpt-5.6-terra")).toBeDefined();
  expect(precoDoModelo("gpt-5-mini")).toBeUndefined();
});

describe("chooseModeloEconomico with temPrecoNoEngine", () => {
  it("Don’t choose a candidate without a price on the engine when the current one has one — stay with the one from before", () => {
    expect(escolherModeloEconomico(CATALOG, "openai", "gpt-5.6-terra", ONLY_MINI, temPrecoNoMotor)).toBeNull();
  });

  it("choose the cheapest AMONG those charged by the engine, even if there is a cheaper one with no price", () => {

    const withFantasma = [...CATALOG, m("gpt-fantasma", 10, 40)];
    expect(
      escolherModeloEconomico(
        withFantasma,
        "openai",
        "gpt-5.6-terra",
        [...ONLY_MINI, "gpt-5.4-nano", "gpt-fantasma"],
        temPrecoNoMotor,
      ),
    ).toBe("gpt-5.4-nano");
  });

  it("current no price on the engine: the restriction does not apply (the cost was already null)", () => {
    const withCurrentWithoutPrice = [...CATALOG, m("gpt-5-sem-tabela", 300, 1500)];
    expect(
      escolherModeloEconomico(withCurrentWithoutPrice, "openai", "gpt-5-sem-tabela", ["gpt-5-sem-tabela", "gpt-5-mini"], temPrecoNoMotor),
    ).toBe("gpt-5-mini");
  });
});

async function templateSeam(enabled: readonly string[]): Promise<string | null> {
  const query = vi.fn(async (sql: string) => (sql.includes("from ai_models") ? { rows: CATALOG } : { rows: [] }));
  const d = await decidirParaOSeam({ query } as never, {
    organizationId: ORG,
    purpose: "stage_classifier",
    modeloDoCallSite: undefined,
    overrideDoAgente: null,
    padraoDaOrganizacao: { provider: "openai", defaultModel: "gpt-5.6-terra" },
    modelosHabilitados: enabled,
  });
  return d.modelId;
}

async function templateOfScreen(enabled: readonly string[]): Promise<string | null> {
  database.lista.ai_models = CATALOG.map((c) => ({
    ...c,
    display_name: c.model_id,
    supports_vision: false,
    context_window: null,
  }));
  database.unica.organizations = {
    settings: { llm: { provider: "openai", default_model: "gpt-5.6-terra", enabled_models: enabled } },
  };
  const response = await GET();
  expect(response.status).toBe(200);
  const { data } = (await response.json()) as { data: { pontos: { id: string; efetivo: { modelId: string | null } }[] } };
  const point = data.pontos.find((p) => p.id === "stage_classifier");
  expect(point, "stage_classifier sumiu do painel").toBeDefined();
  return point!.efetivo.modelId;
}

describe("screen and seam agree", () => {
  beforeEach(() => {
    esquecerCatalogoEconomico();
    database.lista = {};
    database.unica = {};

    vi.stubEnv("STAGE_CLASSIFIER_MODEL", "");
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "actor", idioma: "en" },
      org: { orgId: ORG, role: "admin" },
    } as unknown as Awaited<ReturnType<typeof requireRole>>);
  });

  it("only gpt-5-mini enabled in addition to ground: both are on ground", async () => {
    expect(await templateSeam(ONLY_MINI)).toBe("gpt-5.6-terra");
    expect(await templateOfScreen(ONLY_MINI)).toBe("gpt-5.6-terra");
  });

  it("control: with the nano enabled, the two descend to the nano", async () => {
    const withNano = [...ONLY_MINI, "gpt-5.4-nano"];
    expect(await templateSeam(withNano)).toBe("gpt-5.4-nano");
    expect(await templateOfScreen(withNano)).toBe("gpt-5.4-nano");
  });
});

describe("the economic error line only states what is already true when recorded", () => {


  const text = EXPLICACAO_DA_ORIGEM.economico_coberto_pela_reserva;

  it("does not promise the outcome of the reservation", () => {
    expect(text).not.toMatch(/nada se perdeu/i);
    expect(text).toMatch(/The cheaper model didn't respond; the call was repeated with the previous model, and the result of that retry appears on its own line\./);
  });

});
