// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const KS_ID = "66666666-6666-4666-8666-666666666666";

const state = vi.hoisted(() => ({
  fonteExiste: true,
  auditorias: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (entrada: Record<string, unknown>) => {
    state.auditorias.push(entrada);
  }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({
  apiActiveOrganization: vi.fn(),
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID, role: "manager" },
  })),
}));
vi.mock("@/lib/ai/embeddings/chave", () => ({ temChaveDeEmbedding: vi.fn(async () => true) }));
vi.mock("@/lib/ai/rag/ingest/documento", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  extrairTextoDoArquivo: vi.fn(async () => "texto"),
}));

/** Fake chainable client: any chain ends in `{ id }`, with no error. */
function chain(data: unknown): unknown {
  const result = { data: data, error: null };
  const proxy: unknown = new Proxy(() => undefined, {
    get: (_target, name) => {
      if (name === "then") return (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok);
      if (name === "single" || name === "maybeSingle") return async () => result;
      return () => proxy;
    },
  });
  return proxy;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from: () =>
      chain(state.fonteExiste ? { id: KS_ID, source_type: "faq", agent_id: null } : null),
  })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => chain({ id: KS_ID }),
    rpc: async () => ({ error: null }),
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
  }),
}));

import { POST as create } from "./route";
import { PATCH as edit, DELETE as archive } from "./[id]/route";
import { POST as reindex } from "./[id]/reindex/route";
import { POST as sendFile } from "./upload/route";

const ctxId = { params: Promise.resolve({ id: KS_ID }) };

function json(method: string, body?: unknown) {
  return new NextRequest(`http://localhost/api/v1/ai/knowledge/sources/${KS_ID}`, {
    method: method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const SECRET_TEXT = "Aceitamos troca em 7 dias com a etiqueta";

function expectOneRecord(action: string) {
  expect(state.auditorias).toHaveLength(1);
  expect(state.auditorias[0]).toMatchObject({
    action: action,
    organizationId: ORG_ID,
    actorUserId: USER_ID,
    resourceType: "ai_knowledge_source",
    resourceId: KS_ID,
  });
  // The material's text never enters the record (the table is append-only).
  expect(JSON.stringify(state.auditorias[0])).not.toContain(SECRET_TEXT);
}

beforeEach(() => {
  state.fonteExiste = true;
  state.auditorias = [];
});

describe("audit of the library's material routes", () => {
  it("create: records ai.knowledge_source_created", async () => {
    const res = await create(
      new NextRequest("http://localhost/api/v1/ai/knowledge/sources", {
        method: "POST",
        body: JSON.stringify({
          source_type: "faq",
          name: "FAQ de trocas",
          items: [{ question: "Troca?", answer: SECRET_TEXT }],
        }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(res.status).toBe(201);
    expectOneRecord("ai.knowledge_source_created");
  });

  it("create with an invalid body (422): doesn't record", async () => {
    const res = await create(
      new NextRequest("http://localhost/api/v1/ai/knowledge/sources", {
        method: "POST",
        body: JSON.stringify({ source_type: "faq" }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(res.status).toBe(422);
    expect(state.auditorias).toEqual([]);
  });

  it("send file: records ai.knowledge_source_created", async () => {
    const form = new FormData();
    form.set("name", "Exchange policy");
    form.set("file", new File([SECRET_TEXT], "politica.md", { type: "text/markdown" }));
    const res = await sendFile(
      new NextRequest("http://localhost/api/v1/ai/knowledge/sources/upload", { method: "POST", body: form }),
    );
    expect(res.status).toBe(201);
    expectOneRecord("ai.knowledge_source_created");
  });

  it("edit: records ai.knowledge_source_updated", async () => {
    const res = await edit(json("PATCH", { name: "Nome novo" }), ctxId);
    expect(res.status).toBe(200);
    expectOneRecord("ai.knowledge_source_updated");
  });

  it("edit of material that doesn't exist (404): doesn't record", async () => {
    state.fonteExiste = false;
    const res = await edit(json("PATCH", { name: "Nome novo" }), ctxId);
    expect(res.status).toBe(404);
    expect(state.auditorias).toEqual([]);
  });

  it("archive: records ai.knowledge_source_archived", async () => {
    const res = await archive(json("DELETE"), ctxId);
    expect(res.status).toBe(200);
    expectOneRecord("ai.knowledge_source_archived");
  });

  it("archive of material that doesn't exist (404): doesn't record", async () => {
    state.fonteExiste = false;
    const res = await archive(json("DELETE"), ctxId);
    expect(res.status).toBe(404);
    expect(state.auditorias).toEqual([]);
  });

  it("reindex: records ai.knowledge_source_reindexed", async () => {
    const res = await reindex(json("POST"), ctxId);
    expect(res.status).toBe(200);
    expectOneRecord("ai.knowledge_source_reindexed");
  });
});
