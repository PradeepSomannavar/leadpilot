import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));


vi.mock("@/lib/ai/embeddings/chave", () => ({ temChaveDeEmbedding: vi.fn(async () => false) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const KS_ID = "33333333-3333-4333-8333-333333333333";

const MARKDOWN = "## Pergunta: Qual o prazo?\n## Resposta: Dois dias.";

interface ErrorOfDatabase {
  code?: string;
  message: string;
}


function sessionOk(): void {
  const user = { id: "user-1", email: "u@example.com" } as unknown as AuthUser;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  });
}

function dublarDatabase(opts: { agenteExiste?: boolean; erroDoInsert?: ErrorOfDatabase | null } = {}) {
  const { agenteExiste: agentThere = true, erroDoInsert: errorOfInsert = null } = opts;

  const chainOfReading = {
    select: () => chainOfReading,
    eq: () => chainOfReading,
    maybeSingle: async () => ({ data: agentThere ? { id: AGENT_ID } : null, error: null }),
  };
  vi.mocked(createClient).mockResolvedValue({
    from: () => chainOfReading,
  } as unknown as Awaited<ReturnType<typeof createClient>>);

  const writes: Array<{ tabela: string; linhas: unknown }> = [];
  const admin = {
    from: (table: string) => ({
      insert: (rows: unknown) => {
        writes.push({ tabela: table, linhas: rows });
        const error = table === "ai_knowledge_sources" ? errorOfInsert : null;
        const result = { data: error ? null : { id: KS_ID }, error: error };
        return {
          select: () => ({ single: async () => result }),

          then: (f: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(f),
        };
      },
    }),
    rpc: async () => ({ error: null }),
  };
  vi.mocked(createAdminClient).mockReturnValue(admin as unknown as ReturnType<typeof createAdminClient>);

  return { escritas: writes };
}

function req(body: Record<string, unknown>): NextRequest {
  return new NextRequest("http://localhost/api/v1/ai/knowledge/sources", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/ai/knowledge/sources — single index collision", () => {
  it("23505 becomes 409 knowledge_source_name_in_use, in Portuguese and without Postgres text", async () => {
    sessionOk();
    dublarDatabase({
      erroDoInsert: {
        code: "23505",
        message:
          'duplicate key value violates unique constraint "ai_knowledge_sources_nome_unico_por_org"',
      },
    });
    const { POST } = await import("@/app/api/v1/ai/knowledge/sources/route");
    const res = await POST(
      req({ agent_id: AGENT_ID, source_type: "faq", name: "FAQ da loja", markdown_blob: MARKDOWN }),
    );

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("knowledge_source_name_in_use");
    expect(body.error.message).toContain("FAQ da loja");


    expect(body.error.message).not.toContain("unique");
    expect(body.error.message).not.toContain("constraint");
    expect(body.error.message).not.toContain("duplicate");
  });

  it("another error from the bank continues 500 — the translation is only for the conflict", async () => {
    sessionOk();
    dublarDatabase({ erroDoInsert: { code: "08006", message: "connection failure" } });
    const errorOfConsole = vi.spyOn(console, "error").mockImplementation(() => {});
    const { POST } = await import("@/app/api/v1/ai/knowledge/sources/route");
    const res = await POST(
      req({ agent_id: AGENT_ID, source_type: "faq", name: "FAQ da loja", markdown_blob: MARKDOWN }),
    );
    errorOfConsole.mockRestore();

    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("internal_error");
  });
});

describe("POST /api/v1/ai/knowledge/sources — requested type is the recorded type", () => {
  it("writes the type REQUEST (canonicalized), never another", async () => {
    sessionOk();
    const { escritas: writes } = dublarDatabase();
    const { POST } = await import("@/app/api/v1/ai/knowledge/sources/route");
    const res = await POST(
      req({ agent_id: AGENT_ID, source_type: "faq", name: "FAQ da loja", markdown_blob: MARKDOWN }),
    );

    expect(res.status).toBe(201);
    expect(writes[0]).toMatchObject({
      tabela: "ai_knowledge_sources",
      linhas: { source_type: "faq", organization_id: ORG_ID, agent_id: AGENT_ID },
    });
    expect(writes[1]?.tabela).toBe("ai_faq_items");
  });

  it("legacy name is translated, not silently swapped with another type", async () => {
    sessionOk();
    const { escritas: writes } = dublarDatabase();
    const { POST } = await import("@/app/api/v1/ai/knowledge/sources/route");
    const res = await POST(
      req({ agent_id: AGENT_ID, source_type: "conversations", name: "Conversations" }),
    );

    expect(res.status).toBe(201);


    expect(writes[0]).toMatchObject({ linhas: { source_type: "conversas" } });
  });

  it("unknown type is REFUSED with list of what exists, not converted", async () => {
    sessionOk();
    const { escritas: writes } = dublarDatabase();
    const { POST } = await import("@/app/api/v1/ai/knowledge/sources/route");
    const res = await POST(req({ source_type: "planilha", name: "Tabela de preços" }));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("faq");
    expect(writes).toHaveLength(0);
  });

  it("type without text ingestion + pasted content → 422, and NOTHING is recorded", async () => {
    sessionOk();
    const { escritas: writes } = dublarDatabase();
    const { POST } = await import("@/app/api/v1/ai/knowledge/sources/route");
    const res = await POST(
      req({ agent_id: AGENT_ID, source_type: "catalog", name: "Catalog", markdown_blob: MARKDOWN }),
    );

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("unprocessable_entity");
    expect(body.error.message.toLowerCase()).toContain("catalog");

    expect(writes).toHaveLength(0);
  });

  it("type without text ingestion and NO content can still be created", async () => {
    sessionOk();
    const { escritas: writes } = dublarDatabase();
    const { POST } = await import("@/app/api/v1/ai/knowledge/sources/route");
    const res = await POST(req({ agent_id: AGENT_ID, source_type: "catalog", name: "Catalog" }));

    expect(res.status).toBe(201);
    expect(writes[0]).toMatchObject({ linhas: { source_type: "catalogo" } });
  });
});
