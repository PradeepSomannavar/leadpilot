// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import type { Role } from "@/lib/auth/types";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { validateBearerToken } from "@/lib/mcp/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  cadeiasDeEscrita,
  cadeiasForaDaOrganizacao,
  criarClienteAdminFalso,
  rpcsForaDaOrganizacao,
  arquivosForaDaOrganizacao,
} from "@/tests/unit/helpers/cliente-admin-falso";

import { POST } from "./route";

const { SESSAO_NO_TOKEN: SESSION_NO_TOKEN } = vi.hoisted(() => ({
  SESSAO_NO_TOKEN: "cliente de sessão usado no ramo do token",
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(() => {
    throw new Error(SESSION_NO_TOKEN);
  }),
}));
vi.mock("@/lib/auth/server", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/server")>("@/lib/auth/server");
  return {
    ...actual,
    loadAuthUser: () => {
      throw new Error(SESSION_NO_TOKEN);
    },
  };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: vi.fn() };
});
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));

const ORG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TOKEN_A = "a0a0a0a0-0000-4000-8000-0000000000a1";
const TOKEN_B = "b0b0b0b0-0000-4000-8000-0000000000b1";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_A = "c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1";
const CONVERSATION_B = "c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2";
const OTHER_CONVERSATION_OF_A = "f1f1f1f1-1111-4111-8111-f1f1f1f1f1f1";
const DRAFT_A = "d1d1d1d1-1111-4111-8111-d1d1d1d1d1d1";
const DRAFT_B = "d2d2d2d2-2222-4222-8222-d2d2d2d2d2d2";

/** None: this route's only table (`conversation_drafts`) has `organization_id` (baseline.sql). */
const TABLES_WITHOUT_ORGANIZATION: readonly string[] = [];

// The header value is assembled at runtime: the prefix and value do not need
// to appear together as a literal in the file to prove the PATH.
const AS_ORG_A = { authorization: ["Bearer", "dsk_teste_a"].join(" ") };
const AS_ORG_B = { authorization: ["Bearer", "dsk_teste_b"].join(" ") };

type Fake = ReturnType<typeof criarClienteAdminFalso>;

let fake: Fake;

function draft(id: string, organizationId: string, conversationId: string): Record<string, unknown> {
  return {
    id,
    organization_id: organizationId,
    conversation_id: conversationId,
    body: "texto sugerido",
    source: "erp",
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    consumed_at: null,
    consumed_by_user_id: null,
  };
}

/** One draft for A and one for B in the same table. */
function createFake(): Fake {
  return criarClienteAdminFalso({
    orgDona: ORG_A,
    linhas: {
      conversation_drafts: [draft(DRAFT_A, ORG_A, CONVERSATION_A), draft(DRAFT_B, ORG_B, CONVERSATION_B)],
    },
    tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION,
  });
}

function findRow(database: Fake, id: string): Record<string, unknown> | undefined {
  return database.linhas.conversation_drafts?.find((row) => row.id === id);
}

function setToken(
  organizationId: string,
  tokenId: string,
  options: { role?: Role; scopes?: string[] } = {},
): void {
  const role = options.role ?? "agent";
  vi.mocked(validateBearerToken).mockResolvedValue({
    organizationId,
    role,
    actor: { type: "api_token", id: tokenId, role },
    apiTokenId: tokenId,
    scopes: options.scopes ?? ["mcp:write"],
  });
}

function callRoute(
  body: unknown,
  conversation: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/conversations/${conversation}/drafts/consume`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ id: conversation }) });
}

async function readJson(response: Response): Promise<{ data?: { consumido?: boolean }; error?: { code?: string } }> {
  return (await response.json()) as { data?: { consumido?: boolean }; error?: { code?: string } };
}

beforeEach(() => {
  vi.clearAllMocks();
  fake = createFake();
  vi.mocked(createAdminClient).mockReturnValue(fake.cliente as never);
  vi.mocked(createClient).mockImplementation(() => {
    throw new Error(SESSION_NO_TOKEN);
  });
  vi.mocked(checkRateLimit).mockReset();
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, count: 1, limit: 30, window_sec: 60 });
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockReset();
  vi.mocked(validateBearerToken).mockReset();
});

describe("POST /api/v1/conversations/[id]/drafts/consume — integration token", () => {
  it("an A token accesses A's resource and consumes only A's draft without a session author", async () => {
    setToken(ORG_A, TOKEN_A);
    const response = await callRoute({ draft_id: DRAFT_A }, CONVERSATION_A, AS_ORG_A);

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await readJson(response)).toEqual({ data: { consumido: true } });
    // The token is not rejected by the support-write guard: it runs and returns null.
    expect(requireSupportWrite).toHaveBeenCalledTimes(1);

    expect(
      cadeiasForaDaOrganizacao(fake.cadeias, ORG_A, { tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION }),
    ).toEqual([]);
    expect(rpcsForaDaOrganizacao(fake.rpcs, ORG_A)).toEqual([]);
    expect(arquivosForaDaOrganizacao(fake.uploads, ORG_A)).toEqual([]);

    const writes = cadeiasDeEscrita(fake.cadeias);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ tabela: "conversation_drafts", operacao: "update" });
    expect(writes[0]?.filtros).toContainEqual(["organization_id", ORG_A]);
    expect(writes[0]?.filtros).toContainEqual(["id", DRAFT_A]);

    // A's draft was consumed without a session author: the token ID is not stored in a person column.
    const row = findRow(fake, DRAFT_A);
    expect(typeof row?.consumed_at).toBe("string");
    expect(row?.consumed_by_user_id).toBeNull();
    // B's draft was untouched.
    expect(findRow(fake, DRAFT_B)).toMatchObject({ consumed_at: null, consumed_by_user_id: null });

    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.draft_used",
        actorUserId: null,
        actorApiTokenId: TOKEN_A,
        organizationId: ORG_A,
        resourceId: CONVERSATION_A,
      }),
    );
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("a B token cannot access A's resource: consumed is false, A's draft stays intact, and nothing is audited", async () => {
    setToken(ORG_B, TOKEN_B);
    const response = await callRoute({ draft_id: DRAFT_A }, CONVERSATION_A, AS_ORG_B);

    // A draft outside the token's organization is not an error: it returns `consumido: false`, as with an expired draft.
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await readJson(response)).toEqual({ data: { consumido: false } });

    // The route ALWAYS attempts the UPDATE (that is the consumption). For token B,
    // it runs with B's filter and matches no rows: the only recorded write is scoped to B.
    const writes = cadeiasDeEscrita(fake.cadeias);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.filtros).toContainEqual(["organization_id", ORG_B]);
    expect(
      cadeiasForaDaOrganizacao(fake.cadeias, ORG_B, { tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION }),
    ).toEqual([]);
    expect(rpcsForaDaOrganizacao(fake.rpcs, ORG_B)).toEqual([]);

    expect(findRow(fake, DRAFT_A)).toMatchObject({ consumed_at: null, consumed_by_user_id: null });
    expect(findRow(fake, DRAFT_B)).toMatchObject({ consumed_at: null });
    expect(audit).not.toHaveBeenCalled();
  });

  it("control: the same B token accesses B's draft while A's remains intact", async () => {
    setToken(ORG_B, TOKEN_B);
    const response = await callRoute({ draft_id: DRAFT_B }, CONVERSATION_B, AS_ORG_B);

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await readJson(response)).toEqual({ data: { consumido: true } });
    expect(typeof findRow(fake, DRAFT_B)?.consumed_at).toBe("string");
    expect(findRow(fake, DRAFT_A)).toMatchObject({ consumed_at: null });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG_B, actorApiTokenId: TOKEN_B, actorUserId: null }),
    );
  });

  it("does not consume a draft from another conversation in the same organization", async () => {
    setToken(ORG_A, TOKEN_A);
    const response = await callRoute({ draft_id: DRAFT_A }, OTHER_CONVERSATION_OF_A, AS_ORG_A);

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await readJson(response)).toEqual({ data: { consumido: false } });
    expect(findRow(fake, DRAFT_A)).toMatchObject({ consumed_at: null });
    expect(audit).not.toHaveBeenCalled();
  });

  it("ignores the organization in the body and uses the token's organization", async () => {
    setToken(ORG_B, TOKEN_B);
    const response = await callRoute({ draft_id: DRAFT_A, organization_id: ORG_A }, CONVERSATION_A, AS_ORG_B);

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await readJson(response)).toEqual({ data: { consumido: false } });
    expect(
      cadeiasForaDaOrganizacao(fake.cadeias, ORG_B, { tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION }),
    ).toEqual([]);
    expect(findRow(fake, DRAFT_A)).toMatchObject({ consumed_at: null });
  });

  it("rejects a token without mcp:write with 403 without touching the database", async () => {
    setToken(ORG_A, TOKEN_A, { scopes: ["mcp:read"] });
    const response = await callRoute({ draft_id: DRAFT_A }, CONVERSATION_A, AS_ORG_A);

    expect(response.status).toBe(403);
    expect((await readJson(response)).error?.code).toBe("forbidden_role");
    expect(fake.cadeias).toEqual([]);
    expect(fake.rpcs).toEqual([]);
    expect(findRow(fake, DRAFT_A)).toMatchObject({ consumed_at: null });
    expect(audit).not.toHaveBeenCalled();
  });

  it("rejects a viewer token with 403 without touching the database", async () => {
    setToken(ORG_A, TOKEN_A, { role: "viewer" });
    const response = await callRoute({ draft_id: DRAFT_A }, CONVERSATION_A, AS_ORG_A);

    expect(response.status).toBe(403);
    expect((await readJson(response)).error?.code).toBe("forbidden_role");
    expect(fake.cadeias).toEqual([]);
    expect(findRow(fake, DRAFT_A)).toMatchObject({ consumed_at: null });
    expect(audit).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After above the token limit without querying anything", async () => {
    setToken(ORG_A, TOKEN_A);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, count: 31, limit: 30, window_sec: 60 });
    const response = await callRoute({ draft_id: DRAFT_A }, CONVERSATION_A, AS_ORG_A);

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBeTruthy();
    expect(vi.mocked(checkRateLimit).mock.calls[0]?.[0]).toBe(`drafts.consume:tok:${TOKEN_A}`);
    expect(fake.cadeias).toEqual([]);
    expect(findRow(fake, DRAFT_A)).toMatchObject({ consumed_at: null });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/conversations/[id]/drafts/consume — browser session", () => {
  it("keeps the same gate: requireRole agent, session client, user as author, and no token limit", async () => {
    const session = criarClienteAdminFalso({
      orgDona: ORG_A,
      linhas: { conversation_drafts: [draft(DRAFT_A, ORG_A, CONVERSATION_A)] },
      tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION,
    });
    vi.mocked(createClient).mockResolvedValue(session.cliente as never);
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: USER_ID, idioma: "pt-BR" },
      org: { orgId: ORG_A, name: "Org", role: "agent" },
    } as never);

    const response = await callRoute({ draft_id: DRAFT_A }, CONVERSATION_A);

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await readJson(response)).toEqual({ data: { consumido: true } });

    expect(requireRole).toHaveBeenCalledTimes(1);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
    expect(requireRole).toHaveBeenCalledWith("agent", expect.objectContaining({ resource: "conversations" }));
    expect(validateBearerToken).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();

    // The write used the SESSION client with the person as author; the admin client was untouched.
    const row = session.linhas.conversation_drafts?.find((draftRow) => draftRow.id === DRAFT_A);
    expect(typeof row?.consumed_at).toBe("string");
    expect(row?.consumed_by_user_id).toBe(USER_ID);
    expect(
      cadeiasForaDaOrganizacao(session.cadeias, ORG_A, { tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION }),
    ).toEqual([]);
    expect(fake.cadeias).toEqual([]);

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.draft_used",
        actorUserId: USER_ID,
        actorApiTokenId: null,
        organizationId: ORG_A,
      }),
    );
  });
});
