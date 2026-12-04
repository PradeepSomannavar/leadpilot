import { beforeEach, describe, expect, it, vi } from "vitest";

const bindings = vi.hoisted(() => ({ linha: null as Record<string, unknown> | null }));
const credentials = vi.hoisted(() => ({ linha: null as Record<string, unknown> | null }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const target = table === "ai_purpose_bindings" ? bindings : credentials;
      const chain = {
        select: () => chain,
        eq: () => chain,
        not: () => chain,
        maybeSingle: async () => ({ data: target.linha }),
      };
      return chain;
    },
  }),
}));

vi.mock("@/lib/crypto/aes_gcm", () => ({
  decryptKey: () => "chave-decifrada-da-organizacao",
  byteaToBuffer: (v: unknown) => v,
}));

vi.mock("@/lib/ai/gateway", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,


    resolveLanguageModel: (m: string) => ({ __padrao: true, modelId: m }),
  };
});

const { resolverModeloDoPonto: resolveTemplatePoint } = await import("@/lib/ai/gateway-binding");

const ORG = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  bindings.linha = null;
  credentials.linha = null;
});

describe("without binding and without organization credentials, the installation key is valid", () => {
  it("falls into the pattern and says it fell", async () => {


    const r = await resolveTemplatePoint("sentiment_classify", ORG, "anthropic/claude-haiku-4-5");
    expect(r?.origem).toBe("padrao");
    expect(r?.modelId).toBe("anthropic/claude-haiku-4-5");
  });
});

describe("with binding, the panel sends", () => {
  it("uses the model and provider chosen on the screen", async () => {
    bindings.linha = {
      provider: "openrouter",
      credential_id: "cred-1",
      model_id: "meta-llama/llama-3.3-70b-instruct",
      base_url: null,
    };
    credentials.linha = { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" };

    const r = await resolveTemplatePoint("sentiment_classify", ORG, "anthropic/claude-haiku-4-5");
    expect(r?.origem).toBe("binding");
    expect(r?.modelId).toBe("meta-llama/llama-3.3-70b-instruct");


    expect((r?.model as { __padrao?: boolean }).__padrao).toBeUndefined();
  });

  it("the binding model is what goes into the cost log", async () => {


    bindings.linha = {
      provider: "openai",
      credential_id: "cred-1",
      model_id: "gpt-5-mini",
      base_url: null,
    };
    credentials.linha = { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" };
    const r = await resolveTemplatePoint("bot_respond", ORG, "anthropic/claude-sonnet-5");
    expect(r?.modelId).toBe("gpt-5-mini");
  });
});

describe("the broken binding DOES NOT drop the service", () => {
  it("binding without usable credential falls into standard", async () => {


    bindings.linha = {
      provider: "openai",
      credential_id: "cred-que-sumiu",
      model_id: "gpt-5-mini",
      base_url: null,
    };
    credentials.linha = null;
    const r = await resolveTemplatePoint("sentiment_classify", ORG, "anthropic/claude-haiku-4-5");
    expect(r?.origem).toBe("padrao");
  });

  it("unknown provider falls into default, not another provider", async () => {


    bindings.linha = {
      provider: "provedor-que-nao-existe",
      credential_id: "cred-1",
      model_id: "x/y",
      base_url: null,
    };
    credentials.linha = { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" };
    const r = await resolveTemplatePoint("sentiment_classify", ORG, "anthropic/claude-haiku-4-5");
    expect(r?.origem).toBe("padrao");
    expect(r?.modelId).toBe("anthropic/claude-haiku-4-5");
  });

  it("binding without credential NONE (null) uses the installation key", async () => {


    bindings.linha = {
      provider: "anthropic",
      credential_id: null,
      model_id: "claude-haiku-4-5",
      base_url: null,
    };
    const r = await resolveTemplatePoint("sentiment_classify", ORG, "anthropic/claude-haiku-4-5");
    expect(r?.origem).toBe("padrao");
  });
});

describe("each point reads YOUR binding", () => {
  it("the query is scoped by organization and point", async () => {


    const calls: string[] = [];
    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: () => ({
        from: (t: string) => {
          calls.push(t);
          const chain = {
            select: () => chain,
            eq: (col: string, val: unknown) => {
              calls.push(`${col}=${String(val)}`);
              return chain;
            },
            not: () => chain,
            maybeSingle: async () => ({ data: null }),
          };
          return chain;
        },
      }),
    }));
    vi.resetModules();
    const mod = await import("@/lib/ai/gateway-binding");
    await mod.resolverModeloDoPonto("jailbreak_detect", ORG, "anthropic/claude-haiku-4-5");
    expect(calls).toContain("ai_purpose_bindings");
    expect(calls).toContain(`organization_id=${ORG}`);
    expect(calls).toContain("purpose=jailbreak_detect");
  });
});

describe("without binding, the organization's credential dictates", () => {
  function buildAdmin(
    orgSettings: unknown,
    credential: Record<string, unknown> | null,
    spy?: { tabelas: string[]; filtros: string[] },
  ) {
    return () => ({
      from: (table: string) => {
        spy?.tabelas.push(table);
        const chain = {
          select: () => chain,
          eq: (col: string, val: unknown) => {
            spy?.filtros.push(`${col}=${String(val)}`);
            return chain;
          },
          not: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: async () => ({
            data:
              table === "ai_purpose_bindings"
                ? null
                : table === "organizations"
                  ? { settings: orgSettings }
                  : credential,
          }),
        };
        return chain;
      },
    });
  }

  it("uses the organization's active provider credential, not the installation key", async () => {
    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: buildAdmin({ llm: { provider: "openrouter" } }, {
        api_key_encrypted: "x",
        api_key_iv: "y",
        api_key_tag: "z",
      }),
    }));
    vi.resetModules();
    const mod = await import("@/lib/ai/gateway-binding");
    const r = await mod.resolverModeloDoPonto(
      "sentiment_classify",
      ORG,
      "anthropic/claude-haiku-4-5",
    );
    expect(r?.origem).toBe("credencial_da_organizacao");


    expect(r?.modelId).toBe("anthropic/claude-haiku-4-5");

    expect((r?.model as { __padrao?: boolean }).__padrao).toBeUndefined();
  });

  it("the credential is searched for by organization and by the organization's provider", async () => {


    const spy = { tabelas: [] as string[], filtros: [] as string[] };
    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: buildAdmin(
        { llm: { provider: "openrouter" } },
        { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" },
        spy,
      ),
    }));
    vi.resetModules();
    const mod = await import("@/lib/ai/gateway-binding");
    await mod.resolverModeloDoPonto("sentiment_classify", ORG, "anthropic/claude-haiku-4-5");
    expect(spy.tabelas).toContain("ai_provider_credentials");
    expect(spy.filtros).toContain(`organization_id=${ORG}`);
    expect(spy.filtros).toContain("provider=openrouter");
  });

  it("organization without the provider's own credentials falls into the installation key", async () => {


    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: buildAdmin({ llm: { provider: "openrouter" } }, null),
    }));
    vi.resetModules();
    const mod = await import("@/lib/ai/gateway-binding");
    const r = await mod.resolverModeloDoPonto(
      "sentiment_classify",
      ORG,
      "anthropic/claude-haiku-4-5",
    );
    expect(r?.origem).toBe("padrao");
  });
});

describe("the organization's credential is only valid for the model that its provider runs", () => {
  function adminWithOrg(provider: string) {
    return () => ({
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: async () => ({
            data:
              table === "ai_purpose_bindings"
                ? null
                : table === "organizations"
                  ? { settings: { llm: { provider } } }
                  : { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" },
          }),
        };
        return chain;
      },
    });
  }

  it("ANOTHER provider's id does not use the organization's credential", async () => {
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: adminWithOrg("anthropic") }));
    vi.resetModules();
    const mod = await import("@/lib/ai/gateway-binding");
    const r = await mod.resolverModeloDoPonto("bot_respond", ORG, "openai/gpt-5-mini");
    expect(r?.origem).toBe("padrao");
  });

  it("ID of the provider OWN is entered without the prefix, which is the name of the route and not the model", async () => {
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: adminWithOrg("anthropic") }));
    vi.resetModules();
    const mod = await import("@/lib/ai/gateway-binding");
    const r = await mod.resolverModeloDoPonto(
      "sentiment_classify",
      ORG,
      "anthropic/claude-haiku-4-5",
    );
    expect(r?.origem).toBe("credencial_da_organizacao");
    expect((r?.model as { modelId?: string }).modelId).toBe("claude-haiku-4-5");


    expect(r?.modelId).toBe("anthropic/claude-haiku-4-5");
  });

  it("in OpenRouter the canonical id is integer — there the prefix IS the route", async () => {
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: adminWithOrg("openrouter") }));
    vi.resetModules();
    const mod = await import("@/lib/ai/gateway-binding");
    const r = await mod.resolverModeloDoPonto(
      "sentiment_classify",
      ORG,
      "anthropic/claude-haiku-4-5",
    );
    expect(r?.origem).toBe("credencial_da_organizacao");
    expect((r?.model as { modelId?: string }).modelId).toBe("anthropic/claude-haiku-4-5");
  });
});

describe("naFaltaUsarOPadraoDaOrganizacao", () => {
  function adminOpenAI() {
    return () => ({
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: async () => ({
            data:
              table === "ai_purpose_bindings"
                ? null
                : table === "organizations"
                  ? { settings: { llm: { provider: "openai", default_model: "gpt-5.6-terra" } } }
                  : { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" },
          }),
        };
        return chain;
      },
    });
  }

  async function importWithoutKeyOfInstallation() {
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: adminOpenAI() }));

    vi.doMock("@/lib/ai/gateway", async (orig) => ({
      ...((await orig()) as Record<string, unknown>),
      resolveLanguageModel: () => null,
    }));
    vi.resetModules();
    return import("@/lib/ai/gateway-binding");
  }

  it("without the option, the id of another provider without any key returns null (control)", async () => {
    const mod = await importWithoutKeyOfInstallation();
    expect(await mod.resolverModeloDoPonto("bot_respond", ORG, "anthropic/claude-haiku-4-5")).toBeNull();
  });

  it("with the option, use the organization's default with its credential", async () => {
    const mod = await importWithoutKeyOfInstallation();
    const r = await mod.resolverModeloDoPonto("sentiment_classify", ORG, "anthropic/claude-haiku-4-5", {
      naFaltaUsarOPadraoDaOrganizacao: true,
    });
    expect(r?.origem).toBe("credencial_da_organizacao");
    expect(r?.modelId).toBe("openai/gpt-5.6-terra");
    expect((r?.model as { modelId?: string }).modelId).toBe("gpt-5.6-terra");
  });
});

describe("the organization's standard with the pair (provider, model) inconsistent", () => {
  const CATALOG_OPENAI = [
    { provider: "openai", model_id: "gpt-5-mini", supports_tools: true, input_price_per_million_cents: 25, output_price_per_million_cents: 200 },
    {
      provider: "openai",
      model_id: "gpt-5.6-terra",
      is_default_for_provider: true,
      supports_tools: true,
      input_price_per_million_cents: 250,
      output_price_per_million_cents: 1000,
    },
  ];

  function admin(
    llm: Record<string, unknown>,
    catalog: Array<Record<string, unknown>> | "falha",
    credential: boolean,
  ) {
    return () => ({
      from: (table: string) => {
        const filters: Record<string, unknown> = {};
        const catalogLocal = () =>
          catalog === "falha"
            ? []
            : catalog.filter((m) => m.provider === filters.provider && (filters.model_id === undefined || m.model_id === filters.model_id));
        const error = catalog === "falha" && table === "ai_models" ? { message: "relation does not exist" } : null;
        const chain = {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            filters[column] = value;
            return chain;
          },
          not: () => chain,
          is: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: async () => ({
            error: error,
            data:
              table === "ai_purpose_bindings"
                ? null
                : table === "organizations"
                  ? { settings: { llm } }
                  : table === "ai_models"
                    ? (catalogLocal()[0] ?? null)
                    : credential
                      ? { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" }
                      : null,
          }),


          then: (ok: (r: { data: unknown; error: unknown }) => void) => ok({ data: catalogLocal(), error: error }),
        };
        return chain;
      },
    });
  }

  const ORDER = "anthropic/claude-haiku-4-5";

  async function resolve(
    llm: Record<string, unknown>,
    catalog: Array<Record<string, unknown>> | "falha",
    credential = true,
  ) {
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: admin(llm, catalog, credential) }));


    vi.doMock("@/lib/ai/gateway", async (orig) => ({
      ...((await orig()) as Record<string, unknown>),
      resolveLanguageModel: (m: string) => (m === ORDER ? null : { __padrao: true, modelId: m }),
    }));
    vi.resetModules();
    const mod = await import("@/lib/ai/gateway-binding");
    return mod.resolverModeloDoPonto("sentiment_classify", ORG, ORDER, {
      naFaltaUsarOPadraoDaOrganizacao: true,
    });
  }

  it("{openai, claude-sonnet-5} resolves OpenAI's curated, not Anthropic's id", async () => {
    const r = await resolve({ provider: "openai", default_model: "claude-sonnet-5" }, CATALOG_OPENAI);
    expect(r?.modelId).toBe("openai/gpt-5.6-terra");
    expect((r?.model as { modelId?: string }).modelId).toBe("gpt-5.6-terra");
  });

  it("coherent pair passes intact, even when it is not the cured one", async () => {


    const r = await resolve({ provider: "openai", default_model: "gpt-5-mini" }, CATALOG_OPENAI);
    expect(r?.modelId).toBe("openai/gpt-5-mini");
  });

  it("the id recorded with the provider's own prefix is checked without it", async () => {
    const r = await resolve({ provider: "openai", default_model: "openai/gpt-5-mini" }, CATALOG_OPENAI);
    expect(r?.modelId).toBe("openai/gpt-5-mini");
  });

  describe("in OpenRouter the id with slash is the catalog id", () => {


    const CATALOG_OPENROUTER = [
      { provider: "openrouter", model_id: "anthropic/claude-sonnet-5", supports_tools: true, input_price_per_million_cents: 300, output_price_per_million_cents: 1500 },
      { provider: "openrouter", model_id: "outro/barato", supports_tools: true, input_price_per_million_cents: 1, output_price_per_million_cents: 1 },
    ];

    it("and passes intact when it is in the catalog", async () => {
      const r = await resolve({ provider: "openrouter", default_model: "anthropic/claude-sonnet-5" }, CATALOG_OPENROUTER, false);
      expect(r?.modelId).toBe("anthropic/claude-sonnet-5");
    });

    it("Anthropic's bare id, which OpenRouter doesn't know, becomes the one in its catalog", async () => {
      const r = await resolve({ provider: "openrouter", default_model: "claude-sonnet-5" }, CATALOG_OPENROUTER, false);
      expect(r?.modelId).toBe("outro/barato");
    });
  });

  it("empty catalog does NOT keep the incoherent pair: openai + claude is rejected", async () => {
    const r = await resolve({ provider: "openai", default_model: "claude-sonnet-5" }, []);
    expect(r).toBeNull();
  });

  it("illegible catalog does not launch and does not deliver the incoherent pair", async () => {
    const r = await resolve({ provider: "openai", default_model: "claude-sonnet-5" }, "falha");
    expect(r).toBeNull();
  });
});
