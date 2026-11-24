import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { fail } from "@/lib/api/wrappers";
import {
  FalhaAoListarModelosDaAssinatura,
  listarModelosDaAssinatura,
} from "@/lib/ai/catalogo/modelos-da-assinatura";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
// The real module stays importable (the route uses `FalhaAoListarModelosDaAssinatura`
// to pass the failure reason to the operator, #2602); only the listing is a double.
vi.mock("@/lib/ai/catalogo/modelos-da-assinatura", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/catalogo/modelos-da-assinatura")>()),
  listarModelosDaAssinatura: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG_ID = "33333333-3333-4333-8333-333333333333";

/** An `ai_models` row — only what the route reads. */
interface ModelRow {
  id: string;
  provider: string;
  model_id: string;
  display_name: string;
  supports_tools: boolean;
  is_default_for_provider: boolean;
}

/** What the `openai` catalog returns today, including the defect row. */
const CATALOG: ModelRow[] = [
  {
    id: "m1",
    provider: "openai",
    model_id: "gpt-5-mini",
    display_name: "GPT-5 Mini",
    supports_tools: true,
    is_default_for_provider: true,
  },
  {
    id: "m2",
    provider: "openai",
    model_id: "text-embedding-3-small",
    display_name: "Text Embedding 3 Small",
    supports_tools: false,
    is_default_for_provider: false,
  },
  {
    id: "m3",
    provider: "openai",
    model_id: "text-embedding-3-large",
    display_name: "Text Embedding 3 Large",
    supports_tools: false,
    is_default_for_provider: false,
  },
];

function stubDatabase(rows: ModelRow[]) {
  return {
    from(table: string) {
      if (table !== "ai_models") throw new Error(`tabela inesperada: ${table}`);
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "is", "order", "limit"]) {
        chain[method] = () => chain;
      }
      chain.then = (onOk: unknown, onErr: unknown) =>
        Promise.resolve({ data: rows, error: null }).then(onOk as never, onErr as never);
      return chain;
    },
  };
}

function authorized() {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      email: "dono@example.com",
      full_name: null,
      avatar_url: null,
      is_platform_admin: false,
      idioma: "en",
      organizations: [],
    } as AuthUser,
    org: { orgId: ORG_ID, name: "Org", role: "admin" },
  });
}

/** What the real `requireRole` returns to whoever is below the minimum role. */
function insufficientRole() {
  vi.mocked(requireRole).mockResolvedValue({
    ok: false,
    response: fail("forbidden", "Papel insuficiente.", 403),
  });
}

function listModels(provider = "openai") {
  const req = new NextRequest(`http://localhost/api/v1/ai/providers/${provider}/models`);
  return import("./route").then(({ GET }) =>
    GET(req, { params: Promise.resolve({ provider }) }),
  );
}

describe("GET /api/v1/ai/providers/:provider/models — what the agent can choose", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authorized();
    vi.mocked(createClient).mockResolvedValue(
      stubDatabase(CATALOG) as unknown as Awaited<ReturnType<typeof createClient>>,
    );
  });

  it("doesn't offer a search model to the attendant", async () => {
    const res = await listModels();
    expect(res.status).toBe(200);

    const body = (await res.json()) as { data: { models: ModelRow[] } };
    const ids = body.data.models.map((m) => m.model_id);

    expect(ids, "embedding entrou na lista de modelos do agente").toEqual(["gpt-5-mini"]);
    expect(ids).not.toContain("text-embedding-3-small");
    expect(JSON.stringify(body)).not.toContain("Text Embedding");
  });

  it("doesn't offer the :batch variant, which the chat endpoint refuses with 404", async () => {
    const openrouter: ModelRow[] = [
      ["openai/gpt-6-luna", "OpenAI: GPT-6 Luna"],
      ["openai/gpt-6-luna:batch", "OpenAI: GPT-6 Luna (batch)"],
      ["deepseek/deepseek-v4.1-flash", "DeepSeek: DeepSeek V4.1 Flash"],
      ["deepseek/deepseek-v4.1-flash:batch", "DeepSeek: DeepSeek V4.1 Flash (batch)"],
    ].map(([model_id, display_name], i) => ({
      id: `or${i}`,
      provider: "openrouter",
      model_id: model_id as string,
      display_name: display_name as string,
      supports_tools: true,
      is_default_for_provider: false,
    }));
    vi.mocked(createClient).mockResolvedValue(
      stubDatabase(openrouter) as unknown as Awaited<ReturnType<typeof createClient>>,
    );

    const res = await listModels("openrouter");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { models: ModelRow[] } };
    const ids = body.data.models.map((m) => m.model_id);

    expect(ids, "variante :batch entrou na lista de modelos do agente").toEqual([
      "openai/gpt-6-luna",
      "deepseek/deepseek-v4.1-flash",
    ]);
  });

  it("the provider default keeps coming first", async () => {
    const res = await listModels();
    const body = (await res.json()) as { data: { models: ModelRow[] } };
    expect(body.data.models[0]?.is_default_for_provider).toBe(true);
  });

  it("a catalog with only search models returns an empty list, not the embedding", async () => {
    vi.mocked(createClient).mockResolvedValue(
      stubDatabase(CATALOG.filter((m) => !m.supports_tools)) as unknown as Awaited<
        ReturnType<typeof createClient>
      >,
    );

    const res = await listModels();
    const body = (await res.json()) as { data: { models: ModelRow[] } };

    // An empty list is the state where the `ModelPicker` falls back to the text field —
    // better than offering a model that doesn't converse.
    expect(body.data.models).toEqual([]);
  });

  it("a provider the list doesn't know stays 404", async () => {
    const res = await listModels("provedor-fantasma");
    expect(res.status).toBe(404);
  });
});

describe("GET /api/v1/ai/providers/:provider/models — who can list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createClient).mockResolvedValue(
      stubDatabase(CATALOG) as unknown as Awaited<ReturnType<typeof createClient>>,
    );
  });

  it("requires manager, the same bar as AI configuration", async () => {
    authorized();
    await listModels();
    expect(vi.mocked(requireRole)).toHaveBeenCalledWith(
      "manager",
      expect.objectContaining({ resource: "ai_providers" }),
    );
  });

  it("below manager, the company subscription isn't queried", async () => {
    insufficientRole();
    const res = await listModels("openai-assinatura");
    expect(res.status).toBe(403);
    expect(vi.mocked(listarModelosDaAssinatura)).not.toHaveBeenCalled();
    expect(vi.mocked(createClient)).not.toHaveBeenCalled();
  });

  it("below manager, an unknown provider is also 403 — authorization comes before validation", async () => {
    insufficientRole();
    const res = await listModels("provedor-fantasma");
    expect(res.status).toBe(403);
  });

  it("manager lists the subscription of the organization the gate resolved", async () => {
    authorized();
    vi.mocked(listarModelosDaAssinatura).mockResolvedValue([]);
    const res = await listModels("openai-assinatura");
    expect(res.status).toBe(200);
    expect(vi.mocked(listarModelosDaAssinatura)).toHaveBeenCalledWith(ORG_ID);
  });
});

describe("GET /api/v1/ai/providers/:provider/models — the listing failure shows up", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authorized();
    vi.mocked(createClient).mockResolvedValue(
      stubDatabase(CATALOG) as unknown as Awaited<ReturnType<typeof createClient>>,
    );
  });

  it("a failing listing is 502 with the reason, not \"connect the subscription\"", async () => {
    vi.mocked(listarModelosDaAssinatura).mockRejectedValue(
      new FalhaAoListarModelosDaAssinatura("http_403", { status: 403 }),
    );

    const res = await listModels("openai-assinatura");

    expect(res.status).toBe(502);
    const body = (await res.json()) as {
      error: { code: string; message: string; details?: { motivo?: string } };
    };
    expect(body.error.code).toBe("internal_error");
    expect(body.error.message).toContain("http_403");
    // The model selector reads the reason from here, not from the sentence.
    expect(body.error.details?.motivo).toBe("http_403");
    expect(body.error.message).not.toContain("Conecte a assinatura");
  });

  it("without a connected account it's still 409 \"Connect the subscription\" — the null didn't change meaning", async () => {
    vi.mocked(listarModelosDaAssinatura).mockResolvedValue(null);

    const res = await listModels("openai-assinatura");

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("Connect the ChatGPT subscription to list the models.");
  });
});
