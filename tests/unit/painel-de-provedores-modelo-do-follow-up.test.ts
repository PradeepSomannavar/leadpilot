import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";

const database = vi.hoisted(() => ({
  bindings: [] as Array<Record<string, unknown>>,
  versao: null as null | { provider: string; model: string; credential_id: string | null },
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const list = table === "ai_purpose_bindings" ? database.bindings : [];
      const one =
        table === "organizations"
          ? { settings: { llm: { provider: "anthropic", default_model: "claude-padrao-da-org" } } }
          : table === "ai_agents" && database.versao !== null
            ? { id: "agente-1", name: "Vendedor", published_version_id: "v1", versao: database.versao }
            : null;
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: one, error: null }),
        then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
          Promise.resolve({ data: list, error: null }).then(ok, error),
      };
      for (const m of ["select", "eq", "is", "not", "order", "limit"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

import { GET } from "@/app/api/v1/ai/providers/route";

interface PointOfScreen {
  id: string;
  papel: string;
  exige: { tools?: boolean };
  mandadoPeloAgente: boolean;
  efetivo: { provider: string; modelId: string | null; origem: string; porQue: string };
}

async function points(): Promise<Map<string, PointOfScreen>> {
  const response = await GET();
  expect(response.status).toBe(200);
  const body = (await response.json()) as { data: { pontos: PointOfScreen[] } };
  return new Map(body.data.pontos.map((p) => [p.id, p]));
}

const CHOICE = {
  purpose: "followup_turn",
  provider: "openai",
  credential_id: null,
  model_id: "gpt-5.6-luna",
  base_url: null,
  is_enabled: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  database.bindings = [];
  database.versao = { provider: "anthropic", model: "claude-sonnet-5", credential_id: "cred-anthropic" };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "actor", idioma: "pt-BR" },
    org: { orgId: "11111111-1111-4111-8111-111111111111", role: "admin" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
});

describe("follow-up on the provider panel", () => {
  it("is under 'Customer Service', requires tools and is editable — it doesn't read like the answer", async () => {
    const p = await points();
    const followUp = p.get("followup_turn");
    expect(followUp, "o ponto não chegou à tela").toBeDefined();
    expect(followUp!.papel).toBe("atender");
    expect(followUp!.exige.tools).toBe(true);
    expect(followUp!.mandadoPeloAgente).toBe(false);

    expect(p.get("agent_turn")!.mandadoPeloAgente).toBe(true);
  });

  it("no choice: announces the published version template, not the organization default", async () => {
    const followUp = (await points()).get("followup_turn")!;
    expect(followUp.efetivo).toMatchObject({
      provider: "anthropic",
      modelId: "claude-sonnet-5",
      origem: "agente_publicado",
      porQue: "Set in the agent's published version.",
    });
  });

  it("with choice: announces the panel model", async () => {
    database.bindings = [CHOICE];
    const followUp = (await points()).get("followup_turn")!;
    expect(followUp.efetivo).toMatchObject({
      provider: "openai",
      modelId: "gpt-5.6-luna",
      origem: "binding",
      porQue: "Chosen by you in the providers panel.",
    });
  });

  it("control: the choice of follow-up does not change what the screen announces for the customer response", async () => {
    database.bindings = [CHOICE, { ...CHOICE, purpose: "agent_turn" }];
    const answer = (await points()).get("agent_turn")!;
    expect(answer.efetivo).toMatchObject({ modelId: "claude-sonnet-5", origem: "agente_publicado" });
  });

  it("without published agent: the follow-up falls into the organization's standard, as the response", async () => {
    database.versao = null;
    const p = await points();
    expect(p.get("followup_turn")!.efetivo).toMatchObject({
      modelId: "claude-padrao-da-org",
      origem: "padrao_da_organizacao",
    });
    expect(p.get("followup_turn")!.efetivo.modelId).toBe(p.get("agent_turn")!.efetivo.modelId);
  });
});
