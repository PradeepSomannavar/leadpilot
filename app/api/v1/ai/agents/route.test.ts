import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({
  support: vi.fn(),
  authz: vi.fn(),
  teto: vi.fn(),
  admin: vi.fn(),
  audit: vi.fn(),
  escopo: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: deps.authz,
  tetoDeEscritaDoToken: deps.teto,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/ai/agents/escopo", () => ({
  validarEscopoDaVersao: deps.escopo,
  codigoDoEscopo: () => "validation_failed",
  mensagemDoEscopo: () => "Invalid scope.",
}));

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const NEIGHBOR_ORG = "22222222-2222-4222-8222-222222222222";

/** Body for the `version` format (Mode B) — the path used by the UI. */
const BODY = {
  name: "Recepção",
  version: {
    system_prompt: "Você é a recepção da clínica. Atenda com educação.",
    provider: "anthropic",
    model: "claude-sonnet-5",
    credential_id: null,
    channel_session_id: null,
  },
};

type DatabaseError = { code: string; message: string; details?: string; hint?: string | null };

function fakeDatabase(forcedError?: DatabaseError) {
  const byKey = new Map<string, string>();
  const inserts: Array<{ tabela: string; payload: Record<string, unknown> }> = [];
  let seq = 0;

  const from = (table: string) => ({
    insert: (payload: Record<string, unknown>) => {
      inserts.push({ tabela: table, payload });
      let response: { data: unknown; error: DatabaseError | null };
      if (table !== "ai_agents") {
        response = { data: { id: `versao-${++seq}` }, error: forcedError ?? null };
      } else if (forcedError) {
        response = { data: null, error: forcedError };
      } else {
        const key = `${String(payload.organization_id)}|${String(payload.name)}`;
        const existing = byKey.get(key);
        if (existing) {
          response = {
            data: null,
            error: {
              code: "23505",
              message: 'duplicate key value violates unique constraint "ai_agents_name_unique"',
              details: `Key (organization_id, name)=(${key}) already exists.`,
              hint: null,
            },
          };
        } else {
          const id = `agente-${++seq}`;
          byKey.set(key, id);
          response = { data: { id, ...payload }, error: null };
        }
      }
      return { select: () => ({ single: async () => response }) };
    },
    update: () => ({ eq: () => ({ eq: async () => ({ data: null, error: null }) }) }),
  });

  return { from, insercoes: inserts, porChave: byKey };
}

function request(body: unknown = BODY) {
  return new NextRequest("http://localhost/api/v1/ai/agents", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.teto.mockResolvedValue(null);
  deps.escopo.mockResolvedValue({ ok: true });
  deps.authz.mockResolvedValue({
    ok: true,
    organizationId: ORG,
    idioma: "pt-BR",
    actor: { type: "user", id: "usuario-1" },
    apiTokenId: null,
  });
});

describe("POST /api/v1/ai/agents — duplicate name in organization", () => {
  it("name already used in the SAME organization: 409 agent_name_taken, not 500", async () => {
    const database = fakeDatabase();
    deps.admin.mockReturnValue(database);

    const first = await POST(request());
    expect(first.status, "o primeiro create tem de passar").toBe(201);

    const second = await POST(request());
    expect(second.status, "nome repetido é conflito, não erro de sistema").toBe(409);

    const responseBody = await second.json();
    expect(responseBody).toMatchObject({
      error: { code: "agent_name_taken", message: "An agent with this name already exists." },
    });
    // The envelope is the one from `lib/api/wrappers.ts`: no loose top-level keys.
    expect(Object.keys(responseBody)).toEqual(["error"]);
    expect(Object.keys(responseBody.error).sort()).toEqual(["code", "message"]);
    // The 409 must not have created a second row.
    expect(database.insercoes.filter((insert) => insert.tabela === "ai_agents")).toHaveLength(2);
    expect(database.porChave.size).toBe(1);
    // And it must not audit a creation that did not happen.
    expect(deps.audit).toHaveBeenCalledTimes(1);
  });

  it("same name in ANOTHER organization: creates (the index is per organization)", async () => {
    const database = fakeDatabase();
    deps.admin.mockReturnValue(database);

    const current = await POST(request());
    expect(current.status).toBe(201);

    deps.authz.mockResolvedValue({
      ok: true,
      organizationId: NEIGHBOR_ORG,
      idioma: "pt-BR",
      actor: { type: "user", id: "usuario-2" },
      apiTokenId: null,
    });
    const neighbor = await POST(request());
    expect(neighbor.status, "409 aqui seria pior que o 500: a outra empresa pode ter o mesmo nome").toBe(
      201,
    );
    expect(database.porChave.size).toBe(2);
  });

  it("23505 from ANOTHER index does not become 'duplicate name': still 500 internal_error", async () => {
    deps.admin.mockReturnValue(
      fakeDatabase({
        code: "23505",
        message: 'duplicate key value violates unique constraint "ai_agents_slug_unique"',
        details: "Key (organization_id, slug)=(org, recepcao) already exists.",
      }),
    );

    const res = await POST(request());
    expect(res.status, "outra unicidade não é este conflito").toBe(500);
    const responseBody = await res.json();
    expect(responseBody.error.code).toBe("internal_error");
    expect(responseBody.error.message).not.toBe("An agent with this name already exists.");
  });

  it("non-duplicate error (23503, FK): still returns a handled 500", async () => {
    deps.admin.mockReturnValue(
      fakeDatabase({
        code: "23503",
        message:
          'insert or update on table "ai_agents" violates foreign key constraint "ai_agents_created_by_fkey"',
        details: "Key (created_by)=(usuario-1) is not present in table \"users\".",
      }),
    );

    const res = await POST(request());
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("internal_error");
  });

  it("translates the message when the caller uses Spanish", async () => {
    deps.authz.mockResolvedValue({
      ok: true,
      organizationId: ORG,
      idioma: "es",
      actor: { type: "user", id: "usuario-1" },
      apiTokenId: null,
    });
    const database = fakeDatabase();
    deps.admin.mockReturnValue(database);

    await POST(request());
    const second = await POST(request());
    expect(second.status).toBe(409);
    expect((await second.json()).error).toEqual({
      code: "agent_name_taken",
      message: "Ya existe un agente con este nombre.",
    });
  });
});

describe("the index premise", () => {
  it("ai_agents_name_unique is (organization_id, name) — per organization, not global", () => {
    const baseline = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");
    const line = baseline
      .split("\n")
      .find((l) => l.includes('ADD CONSTRAINT "ai_agents_name_unique"'));
    expect(line, "o índice mudou de nome ou sumiu do baseline").toBeDefined();
    expect(line!.replace(/\s+/g, " ")).toContain(
      'UNIQUE ("organization_id", "name")',
    );
  });
});
