import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { resolveEffectivePair } from "@/lib/ai/pair-provider-template";

import { resolveAuthDual, tokenWriteLimit } from "@/lib/api/auth-dual";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: vi.fn(),
  tokenWriteLimit: vi.fn(),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";


const readerProhibited = async (): Promise<string | null> => {
  throw new Error("o catálogo não deveria ter sido lido neste caso");
};

describe("resolverParEfetivo — OpenAI", () => {
  it("new installation: the pair leaves the organization's standard, in one piece", async () => {
    const r = await resolveEffectivePair({
      llmDaOrganizacao: { provider: "openai", default_model: "gpt-5.6-luna" },
      lerModeloDoCatalogo: readerProhibited,
    });
    expect(r).toMatchObject({
      ok: true,
      provider: "openai",
      model: "gpt-5.6-luna",
      origem: "padrao_da_organizacao",
    });
  });

  it("update: the provider's own prefix in the record does not become a model", async () => {
    const r = await resolveEffectivePair({
      llmDaOrganizacao: { provider: "openai", default_model: "openai/gpt-5.4" },
      lerModeloDoCatalogo: readerProhibited,
    });
    expect(r).toMatchObject({ ok: true, provider: "openai", model: "gpt-5.4" });
  });

  it("legacy configuration (openai + claude-sonnet-5) goes to the catalog, never to Claude", async () => {
    const read: string[] = [];
    const r = await resolveEffectivePair({


      llmDaOrganizacao: { provider: "openai", default_model: "claude-sonnet-5" },
      lerModeloDoCatalogo: async (provider) => {
        read.push(provider);
        return "gpt-5.6-terra";
      },
    });
    expect(r).toMatchObject({
      ok: true,
      provider: "openai",
      model: "gpt-5.6-terra",
      origem: "catalogo_do_provedor",
    });

    expect(read).toEqual(["openai"]);
  });

  it("legacy configuration without readable catalog REFUSE instead of recording Claude", async () => {
    const r = await resolveEffectivePair({
      llmDaOrganizacao: { provider: "openai", default_model: "claude-sonnet-5" },
      lerModeloDoCatalogo: async () => null,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.provider).toBe("openai");
    expect(r.motivo).toContain("openai");
    expect(r.motivo).toContain("claude-sonnet-5");
    expect(r.motivo).not.toContain('"anthropic"');
  });

  it("BARE id of another family is rejected: the pair must close with the address", async () => {
    const r = await resolveEffectivePair({
      modeloInformado: "claude-sonnet-5",
      llmDaOrganizacao: { provider: "openai", default_model: "gpt-5.6-luna" },
      lerModeloDoCatalogo: readerProhibited,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;

    expect(r.motivo).toContain("anthropic");
    expect(r.motivo).toContain("openai");
  });

  it("no step returns Claude in an OpenAI installation", async () => {
    const entries = [
      { llmDaOrganizacao: { provider: "openai", default_model: "claude-sonnet-5" } },
      { llmDaOrganizacao: { provider: "openai", default_model: "gpt-5.6-luna" } },
      { llmDaOrganizacao: { provider: "openai", default_model: null } },
      { llmDaOrganizacao: { provider: "openai" } },
      { llmDaOrganizacao: null },
    ];
    for (const entry of entries) {
      if (entry.llmDaOrganizacao === null) continue;
      const r = await resolveEffectivePair({
        ...entry,
        lerModeloDoCatalogo: async () => "gpt-5.6-terra",
      });
      expect(r.ok, JSON.stringify(entry)).toBe(true);
      if (!r.ok) continue;
      expect(r.provider).toBe("openai");
      expect(r.model).not.toContain("claude");
    }
  });
});

describe("resolverParEfetivo — Anthropic", () => {
  it("Fresh Installation: Organization Standard Wins", async () => {
    const r = await resolveEffectivePair({
      llmDaOrganizacao: { provider: "anthropic", default_model: "claude-haiku-4-5" },
      lerModeloDoCatalogo: readerProhibited,
    });
    expect(r).toMatchObject({
      ok: true,
      provider: "anthropic",
      model: "claude-haiku-4-5",
      origem: "padrao_da_organizacao",
    });
  });

  it("Anthropic legacy continues to apply — like EXPLICIT provider compatibility", async () => {
    const withoutPattern = await resolveEffectivePair({
      llmDaOrganizacao: { provider: "anthropic" },
      lerModeloDoCatalogo: readerProhibited,
    });
    expect(withoutPattern).toMatchObject({
      ok: true,
      provider: "anthropic",
      model: "claude-sonnet-5",
      origem: "compatibilidade_do_provedor",
    });
  });
});

describe("resolverParEfetivo — OpenRouter", () => {
  it("the `/` of the aggregator id does not change the company's provider", async () => {
    const r = await resolveEffectivePair({
      llmDaOrganizacao: { provider: "openrouter", default_model: "anthropic/claude-sonnet-5" },
      lerModeloDoCatalogo: readerProhibited,
    });
    expect(r).toMatchObject({
      ok: true,
      provider: "openrouter",
      model: "anthropic/claude-sonnet-5",
      origem: "padrao_da_organizacao",
    });
  });

  it("without pattern, the aggregator's synchronized catalog resolves the pair", async () => {
    const r = await resolveEffectivePair({
      llmDaOrganizacao: { provider: "openrouter" },
      lerModeloDoCatalogo: async (provider) =>
        provider === "openrouter" ? "openai/gpt-5-mini" : null,
    });
    expect(r).toMatchObject({
      ok: true,
      provider: "openrouter",
      model: "openai/gpt-5-mini",
      origem: "catalogo_do_provedor",
    });
  });

  it("the INFORMED model in the body is a choice, and the id route is valid", async () => {
    const r = await resolveEffectivePair({
      modeloInformado: "anthropic/claude-sonnet-4-6",
      llmDaOrganizacao: { provider: "openrouter", default_model: "openai/gpt-5-mini" },
      lerModeloDoCatalogo: readerProhibited,
    });
    expect(r).toMatchObject({
      ok: true,
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      origem: "informado",
    });
  });
});


let recorded: Record<string, Record<string, unknown>[]>;

let llmOfOrganization: unknown;

let catalog: Record<string, unknown>[];

function adminFake() {
  recorded = {};
  const customer = {
    from(table: string) {
      const queue = (recorded[table] ??= []);
      const chain: Record<string, unknown> = {};
      const returns = () => chain;
      chain.insert = (payload: Record<string, unknown>) => {
        queue.push(payload);
        return returns();
      };
      chain.update = (payload: Record<string, unknown>) => {
        queue.push({ __rollback: payload });
        return returns();
      };
      chain.select = () => returns();
      chain.eq = () => returns();
      chain.is = () => returns();
      chain.in = () => returns();
      chain.order = () => returns();
      chain.limit = () => returns();
      chain.maybeSingle = async () =>
        table === "organizations"
          ? { data: { settings: { llm: llmOfOrganization } }, error: null }
          : { data: null, error: null };
      chain.single = async () => {
        const payload = queue[queue.length - 1] ?? {};
        return { data: { id: `${table}-id`, organization_id: ORG, ...payload }, error: null };
      };
      chain.then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve(
          table === "ai_models" ? { data: catalog, error: null } : { data: null, error: null },
        ).then(resolve);
      return chain;
    },
  };
  return customer;
}

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/ai/agents", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function recordedLocal(table: string): Record<string, unknown> {
  const queue = recorded[table];
  const row = queue?.[queue.length - 1];
  if (row === undefined) throw new Error(`a rota não gravou nada em ${table}`);
  return row;
}

beforeEach(() => {
  vi.clearAllMocks();
  llmOfOrganization = null;
  catalog = [];
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(tokenWriteLimit).mockResolvedValue(null);
  vi.mocked(resolveAuthDual).mockResolvedValue({
    ok: true,
    organizationId: ORG,
    idioma: "pt-BR",
    actor: { type: "user", id: USER },
    apiTokenId: null,
  } as unknown as Awaited<ReturnType<typeof resolveAuthDual>>);
  vi.mocked(createAdminClient).mockReturnValue(adminFake() as never);
});

describe("POST /api/v1/ai/agents — the effective pair recorded (issue #2377)", () => {
  it("legacy installation (openai + claude-sonnet-5) writes OpenAI, never Claude", async () => {
    llmOfOrganization = { provider: "openai", default_model: "claude-sonnet-5" };
    catalog = [{ model_id: "gpt-5.6-luna", supports_tools: true, is_default_for_provider: true }];

    const response = await (
      await import("@/app/api/v1/ai/agents/route")
    ).POST(post({ name: "Tobias", system_prompt: "Você é o Tobias, atendente da loja." }));

    expect(response.status, await response.clone().text()).toBe(201);
    expect(recordedLocal("ai_agents").model).toBe("openai/gpt-5.6-luna");
    const version = recordedLocal("ai_agent_versions");
    expect(version.provider).toBe("openai");
    expect(version.model).toBe("gpt-5.6-luna");

    expect(JSON.stringify(recorded)).not.toContain("claude");
    expect(JSON.stringify(recorded)).not.toContain("anthropic");

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai_agent.created",
        metadata: expect.objectContaining({ kind: "mcp_agent", formato: "legado" }),
      }),
    );
  });

  it("without sustainable pair creation is REFUSED before any insertion", async () => {
    llmOfOrganization = { provider: "openai", default_model: "claude-sonnet-5" };
    catalog = [];

    const response = await (
      await import("@/app/api/v1/ai/agents/route")
    ).POST(post({ name: "Tobias", system_prompt: "Você é o Tobias, atendente da loja." }));

    expect(response.status, await response.clone().text()).toBe(422);
    const body = (await response.json()) as { error?: { message?: string } };
    expect(body.error?.message).toContain("openai");
    expect(recorded.ai_agents).toBeUndefined();
    expect(recorded.ai_agent_versions).toBeUndefined();
  });

  it("the creation log says provider, model, purpose and origin — and that's it", async () => {
    llmOfOrganization = { provider: "openai", default_model: "gpt-5.6-luna" };
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const response = await (
        await import("@/app/api/v1/ai/agents/route")
      ).POST(
        post({
          name: "Tobias",
          system_prompt: "Você é o Tobias, atendente da loja. Pré-prompt secreto do cliente.",
          model: "anthropic/claude-haiku-4-5",
        }),
      );
      expect(response.status, await response.clone().text()).toBe(201);
      const rows = log.mock.calls
        .map(([first]) => String(first))
        .filter((row) => row.includes("par provedor+modelo"));
      expect(rows).toHaveLength(1);
      const record = JSON.parse(rows[0]!) as Record<string, unknown>;
      expect(record).toMatchObject({
        purpose: "agent_turn",
        provider: "anthropic",
        model: "claude-haiku-4-5",
        origem_da_configuracao: "informado",
        organization_id: ORG,
      });

      expect(rows[0]).not.toContain("secreto");
      expect(rows[0]).not.toContain("sk-");
    } finally {
      log.mockRestore();
    }
  });
});
