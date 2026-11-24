import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  FamiliaDaBaseIlegivelError,
  familiaDaBase,
  resolverChaveDeEmbedding,
} from "@/lib/ai/embeddings/chave";
import { enfileirarTodosOsMateriais } from "@/lib/ai/knowledge/reprepara-tudo";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/knowledge/reprepara-tudo", () => ({ enfileirarTodosOsMateriais: vi.fn() }));
vi.mock("@/lib/ai/embeddings/chave", () => ({
  resolverChaveDeEmbedding: vi.fn(),
  familiaDaBase: vi.fn(),
  FamiliaDaBaseIlegivelError: class FamiliaDaBaseIlegivelError extends Error {},
  // Copy of the pure function: the real module pulls env and database on import.
  provedorDaBase: (c: { provedor: string }) => (c.provedor === "google" ? "google" : "openai"),
}));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

let settingsInDb: Record<string, unknown> | null;
let updates: Array<{ valores: Record<string, unknown>; filtros: Array<[string, unknown]> }>;
let writtenRows: number;

function request(body: unknown): Request {
  return new Request("http://x/api/v1/ai/knowledge/provedor", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

async function callRoute(body: unknown): Promise<Response> {
  const { PUT } = await import("./route");
  return PUT(request(body) as never);
}

/** Which family has a key: the resolver restricted to it answers, or not. */
function availableKeys(...families: Array<"openai" | "google">) {
  vi.mocked(resolverChaveDeEmbedding).mockImplementation((async (
    _org: string,
    _point: string,
    options?: { familia?: "openai" | "google" | null },
  ) => {
    const f = options?.familia;
    if (f) return families.includes(f) ? { provedor: f } : null;
    return families[0] ? { provedor: families[0] } : null;
  }) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  settingsInDb = { branding: { name: "Clínica X" }, base_de_conhecimento: { outro: 1 } };
  updates = [];
  writtenRows = 1;

  vi.mocked(requireSupportWrite).mockResolvedValue(null as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID, role: "admin" },
  } as never);
  vi.mocked(enfileirarTodosOsMateriais).mockResolvedValue({
    total: 3,
    prioridade1: 0,
    prioridade2: 3,
    emitidos: 3,
  });
  // Today: base indexed with OpenAI, and both families have a key.
  vi.mocked(familiaDaBase).mockResolvedValue({ familia: "openai", origem: "indice" });
  availableKeys("openai", "google");

  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => {
      if (table !== "organizations") throw new Error(`tabela não dublada: ${table}`);
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({
          data: settingsInDb === null ? null : { settings: settingsInDb },
          error: null,
        }),
        update: (values: Record<string, unknown>) => {
          const filters: Array<[string, unknown]> = [];
          updates.push({ valores: values, filtros: filters });
          const u = {
            eq: (c: string, v: unknown) => (filters.push([c, v]), u),
            select: () => u,
            maybeSingle: async () => ({
              data: writtenRows ? { id: ORG_ID } : null,
              error: null,
            }),
          };
          return u;
        },
      };
      return q;
    },
  } as never);
});

describe("PUT /api/v1/ai/knowledge/provedor", () => {
  it("requires admin and refuses whoever isn't", async () => {
    vi.mocked(requireRole).mockResolvedValueOnce({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    const r = await callRoute({ provedor: "google" });
    expect(r.status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith(
      "admin",
      expect.objectContaining({ resource: "ai_knowledge" }),
    );
    expect(updates).toHaveLength(0);
    expect(enfileirarTodosOsMateriais).not.toHaveBeenCalled();
  });

  it("body outside the contract: 422, and organization in the body is refused (strict)", async () => {
    expect((await callRoute({ provedor: "anthropic" })).status).toBe(422);
    expect((await callRoute({ provedor: "google", organization_id: "outra" })).status).toBe(422);
    expect(updates).toHaveLength(0);
  });

  it("for Google: WRITES the session organization's family, as a merge, redoes the base and audits", async () => {
    const r = await callRoute({ provedor: "google" });
    expect(r.status).toBe(200);

    expect(updates).toHaveLength(1);
    expect(updates[0]!.filtros).toEqual([["id", ORG_ID]]);
    expect(updates[0]!.valores).toEqual({
      settings: {
        branding: { name: "Clínica X" },
        base_de_conhecimento: { outro: 1, familia: "google" },
      },
    });
    expect(enfileirarTodosOsMateriais).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG_ID, motivo: "troca_de_provedor" }),
    );
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.knowledge_provider_changed",
        organizationId: ORG_ID,
        metadata: expect.objectContaining({ de: "openai", para: "google" }),
      }),
    );
  });

  it("for Google without a validated Google key: 422 and nothing changes", async () => {
    availableKeys("openai");
    const r = await callRoute({ provedor: "google" });
    expect(r.status).toBe(422);
    expect(updates).toHaveLength(0);
    expect(enfileirarTodosOsMateriais).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("asking for the provider already in force writes nothing, doesn't redo the base and doesn't audit", async () => {
    const r = await callRoute({ provedor: "openai" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: { mudou: boolean } }).data.mudou).toBe(false);
    expect(updates).toHaveLength(0);
    expect(enfileirarTodosOsMateriais).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("with no base and no choice, the current provider is the ladder's", async () => {
    vi.mocked(familiaDaBase).mockResolvedValue(null);
    availableKeys("google");
    const r = await callRoute({ provedor: "google" });
    expect(((await r.json()) as { data: { mudou: boolean } }).data.mudou).toBe(false);
    expect(updates).toHaveLength(0);
  });

  it("back to OpenAI: writes the openai family and redoes the base", async () => {
    vi.mocked(familiaDaBase).mockResolvedValue({ familia: "google", origem: "escolha" });
    const r = await callRoute({ provedor: "openai" });
    expect(r.status).toBe(200);
    expect(updates[0]!.valores).toMatchObject({
      settings: { base_de_conhecimento: { familia: "openai" } },
    });
    expect(enfileirarTodosOsMateriais).toHaveBeenCalledTimes(1);
  });

  it("back to OpenAI with no OpenAI key: 422 and the Google choice stays", async () => {
    vi.mocked(familiaDaBase).mockResolvedValue({ familia: "google", origem: "escolha" });
    availableKeys("google");
    const r = await callRoute({ provedor: "openai" });
    expect(r.status).toBe(422);
    expect(updates).toHaveLength(0);
    expect(enfileirarTodosOsMateriais).not.toHaveBeenCalled();
  });

  it("a write that matches zero rows is 500, not 'switched'", async () => {
    writtenRows = 0;
    const r = await callRoute({ provedor: "google" });
    expect(r.status).toBe(500);
    expect(enfileirarTodosOsMateriais).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("organization not read: doesn't write blank settings over everything", async () => {
    settingsInDb = null;
    const r = await callRoute({ provedor: "google" });
    expect(r.status).toBe(500);
    expect(updates).toHaveLength(0);
  });

  it("the switch holds even if the queue fails — and the answer says the base hasn't started being redone", async () => {
    vi.mocked(enfileirarTodosOsMateriais).mockRejectedValueOnce(
      new Error("listar_materiais_falhou"),
    );
    const r = await callRoute({ provedor: "google" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: { fila: unknown } }).data.fila).toBeNull();
    expect(updates).toHaveLength(1);
  });

  it("the family couldn't be read: 503, no write, no redoing the base", async () => {
    vi.mocked(familiaDaBase).mockRejectedValue(new FamiliaDaBaseIlegivelError(ORG_ID, "banco fora"));

    const res = await callRoute({ provedor: "google" });

    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("upstream_unavailable");
    expect(updates).toEqual([]);
    expect(enfileirarTodosOsMateriais).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
