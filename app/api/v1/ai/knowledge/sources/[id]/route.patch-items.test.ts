import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const SOURCE_ID = "66666666-6666-4666-8666-666666666666";

const state = vi.hoisted(() => ({
  tipo: "faq",
  escritas: [] as Array<{ tabela: string; operacao: string; dados?: unknown }>,
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "u-1", idioma: "pt-BR" },
    org: { orgId: ORG_ID },
  })),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => {
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = () => b;
    b.maybeSingle = async () => ({
      data: { id: SOURCE_ID, source_type: state.tipo, agent_id: null },
      error: null,
    });
    return { from: () => b };
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      q.eq = () => q;
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok);
      q.update = (data: unknown) => {
        state.escritas.push({ tabela: table, operacao: "update", dados: data });
        return q;
      };
      q.delete = () => {
        state.escritas.push({ tabela: table, operacao: "delete" });
        return q;
      };
      q.insert = (data: unknown) => {
        state.escritas.push({ tabela: table, operacao: "insert", dados: data });
        return Promise.resolve({ error: null });
      };
      return q;
    },
    rpc: async () => ({ error: null }),
  }),
}));

import { PATCH } from "./route";

const ITEMS = [{ question: "Troca?", answer: "Em 7 dias." }];

function patch(body: unknown) {
  return PATCH(
    new NextRequest(`http://localhost/api/v1/ai/knowledge/sources/${SOURCE_ID}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: SOURCE_ID }) },
  );
}

beforeEach(() => {
  state.tipo = "faq";
  state.escritas = [];
});

const materialWrites = () => state.escritas.filter((e) => e.tabela !== "api_audit_log");

describe("material PATCH with `items`", () => {
  it("document: refuses 422 and writes nothing (today: 200 with no effect)", async () => {
    state.tipo = "documento";
    const res = await patch({ items: ITEMS });

    expect(res.status).toBe(422);
    expect(state.escritas).toEqual([]);
  });

  it("catalog with { name, items }: refuses 422 and the name is NOT written", async () => {
    state.tipo = "catalogo";
    const res = await patch({ name: "Nome novo", items: ITEMS });

    expect(res.status).toBe(422);
    expect(state.escritas).toEqual([]);
  });

  it("control: faq with items swaps the pairs (200)", async () => {
    state.tipo = "faq";
    const res = await patch({ items: ITEMS });

    expect(res.status).toBe(200);
    expect((await res.json()).data.items_count).toBe(1);
    expect(materialWrites().map((e) => `${e.tabela}:${e.operacao}`)).toEqual([
      "ai_faq_items:delete",
      "ai_faq_items:insert",
    ]);
  });

  it("control: document with only { name } renames (200)", async () => {
    state.tipo = "documento";
    const res = await patch({ name: "Manual novo" });

    expect(res.status).toBe(200);
    expect(materialWrites()).toEqual([
      { tabela: "ai_knowledge_sources", operacao: "update", dados: { name: "Manual novo" } },
    ]);
  });
});
