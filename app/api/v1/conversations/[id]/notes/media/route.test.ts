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
  arquivosForaDaOrganizacao,
  cadeiasDeEscrita,
  cadeiasForaDaOrganizacao,
  criarClienteAdminFalso,
  rpcsForaDaOrganizacao,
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
const CONV_A = "c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1";
const CONV_B = "c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2";

/** None: `conversations` has `organization_id` (baseline.sql). */
const TABLES_WITHOUT_ORGANIZATION: readonly string[] = [];

// The header is assembled at runtime: the prefix and value do not need to
// appear together as a literal in the file to prove the PATH.
const AS_ORG_A = { authorization: ["Bearer", "dsk_teste_a"].join(" ") };
const AS_ORG_B = { authorization: ["Bearer", "dsk_teste_b"].join(" ") };

type Fake = ReturnType<typeof criarClienteAdminFalso>;

let fake: Fake;

/** One conversation for A and one for B in the same table. */
function createFake(): Fake {
  return criarClienteAdminFalso({
    orgDona: ORG_A,
    linhas: {
      conversations: [
        { id: CONV_A, organization_id: ORG_A },
        { id: CONV_B, organization_id: ORG_B },
      ],
    },
    tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION,
  });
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

/** A minimal PNG: the route checks the declared type and size, not the byte signature. */
function pngFile(): File {
  return new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" });
}

function callRoute(conversation: string, headers: Record<string, string> = {}): Promise<Response> {
  const form = new FormData();
  form.set("file", pngFile());
  const req = new NextRequest(`http://localhost/api/v1/conversations/${conversation}/notes/media`, {
    method: "POST",
    headers,
    body: form,
  });
  return POST(req, { params: Promise.resolve({ id: conversation }) });
}

type ResponseBody = {
  data?: { storage_path?: string; media_mime?: string; media_size_bytes?: number; kind?: string };
  error?: { code?: string };
};

async function readJson(response: Response): Promise<ResponseBody> {
  return (await response.json()) as ResponseBody;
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

describe("POST /api/v1/conversations/[id]/notes/media — integration token", () => {
  it("an A token reads A's conversation with the organization filter and uploads to internal-media under A", async () => {
    setToken(ORG_A, TOKEN_A);
    const res = await callRoute(CONV_A, AS_ORG_A);

    expect(res.status, await res.clone().text()).toBe(200);
    const body = await readJson(res);
    expect(body.data).toMatchObject({ media_mime: "image/png", media_size_bytes: 4, kind: "image" });
    expect(body.data?.storage_path).toMatch(new RegExp(`^${ORG_A}/${CONV_A}/note-[0-9a-f-]{36}\\.png$`));
    // The token is not rejected by the support-write guard: it runs and returns null.
    expect(requireSupportWrite).toHaveBeenCalledTimes(1);

    // One upload to the notes bucket (not the customer's channel bucket), under organization A.
    expect(fake.uploads).toHaveLength(1);
    expect(fake.uploads[0]).toMatchObject({ bucket: "internal-media", operacao: "upload" });
    expect(fake.uploads[0]?.caminho.startsWith(`${ORG_A}/`)).toBe(true);
    expect(fake.uploads[0]?.caminho).toBe(body.data?.storage_path);
    expect(arquivosForaDaOrganizacao(fake.uploads, ORG_A)).toEqual([]);

    // One query: the conversation, filtered by the path ID AND the token's organization.
    expect(fake.cadeias).toHaveLength(1);
    expect(fake.cadeias[0]).toMatchObject({ tabela: "conversations", operacao: "select" });
    expect(fake.cadeias[0]?.filtros).toContainEqual(["id", CONV_A]);
    expect(fake.cadeias[0]?.filtros).toContainEqual(["organization_id", ORG_A]);
    expect(
      cadeiasForaDaOrganizacao(fake.cadeias, ORG_A, { tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION }),
    ).toEqual([]);
    expect(rpcsForaDaOrganizacao(fake.rpcs, ORG_A)).toEqual([]);
    // No table rows are written: the attachment is uploaded to the bucket only.
    expect(cadeiasDeEscrita(fake.cadeias)).toEqual([]);
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("a B token cannot access A's resource: 404 not_found, no upload, and no writes", async () => {
    setToken(ORG_B, TOKEN_B);
    const res = await callRoute(CONV_A, AS_ORG_B);

    expect(res.status, await res.clone().text()).toBe(404);
    expect((await readJson(res)).error?.code).toBe("not_found");

    // The route stops at the conversation query: it uses B's filter and does not match A's row.
    expect(fake.cadeias).toHaveLength(1);
    expect(fake.cadeias[0]?.filtros).toContainEqual(["organization_id", ORG_B]);
    expect(cadeiasDeEscrita(fake.cadeias)).toEqual([]);
    expect(
      cadeiasForaDaOrganizacao(fake.cadeias, ORG_B, { tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION }),
    ).toEqual([]);
    expect(rpcsForaDaOrganizacao(fake.rpcs, ORG_B)).toEqual([]);
    expect(fake.uploads).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("control: the same B token accesses B's conversation and uploads under organization B", async () => {
    setToken(ORG_B, TOKEN_B);
    const res = await callRoute(CONV_B, AS_ORG_B);

    expect(res.status, await res.clone().text()).toBe(200);
    const body = await readJson(res);
    expect(body.data?.storage_path?.startsWith(`${ORG_B}/${CONV_B}/note-`)).toBe(true);
    expect(fake.uploads).toHaveLength(1);
    expect(fake.uploads[0]).toMatchObject({ bucket: "internal-media" });
    expect(arquivosForaDaOrganizacao(fake.uploads, ORG_B)).toEqual([]);
    expect(fake.uploads[0]?.caminho.includes(ORG_A)).toBe(false);
  });

  it("rejects a token without mcp:write with 403 without querying or uploading", async () => {
    setToken(ORG_A, TOKEN_A, { scopes: ["mcp:read"] });
    const res = await callRoute(CONV_A, AS_ORG_A);

    expect(res.status).toBe(403);
    expect((await readJson(res)).error?.code).toBe("forbidden_role");
    expect(fake.cadeias).toEqual([]);
    expect(fake.uploads).toEqual([]);
  });

  it("rejects a viewer token with 403 without querying or uploading", async () => {
    setToken(ORG_A, TOKEN_A, { role: "viewer" });
    const res = await callRoute(CONV_A, AS_ORG_A);

    expect(res.status).toBe(403);
    expect((await readJson(res)).error?.code).toBe("forbidden_role");
    expect(fake.cadeias).toEqual([]);
    expect(fake.uploads).toEqual([]);
  });

  it("returns 429 with Retry-After above the token limit without querying or uploading", async () => {
    setToken(ORG_A, TOKEN_A);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, count: 31, limit: 30, window_sec: 60 });
    const res = await callRoute(CONV_A, AS_ORG_A);

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(vi.mocked(checkRateLimit).mock.calls[0]?.[0]).toBe(`conversation_notes:tok:${TOKEN_A}`);
    expect(fake.cadeias).toEqual([]);
    expect(fake.uploads).toEqual([]);
  });
});

describe("POST /api/v1/conversations/[id]/notes/media — browser session", () => {
  it("keeps the same gate: requireRole agent, session client reads the conversation, and no token limit", async () => {
    const session = criarClienteAdminFalso({
      orgDona: ORG_A,
      linhas: { conversations: [{ id: CONV_A, organization_id: ORG_A }] },
      tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION,
    });
    vi.mocked(createClient).mockResolvedValue(session.cliente as never);
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: USER_ID, idioma: "pt-BR" },
      org: { orgId: ORG_A, name: "Org", role: "agent" },
    } as never);

    const res = await callRoute(CONV_A);

    expect(res.status, await res.clone().text()).toBe(200);

    expect(requireRole).toHaveBeenCalledTimes(1);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
    expect(requireRole).toHaveBeenCalledWith("agent", expect.objectContaining({ resource: "conversation_notes" }));
    expect(validateBearerToken).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();

    // The conversation was read by the SESSION client with the organization filter.
    expect(session.cadeias).toHaveLength(1);
    expect(session.cadeias[0]?.filtros).toContainEqual(["organization_id", ORG_A]);
    expect(
      cadeiasForaDaOrganizacao(session.cadeias, ORG_A, { tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION }),
    ).toEqual([]);
    // Upload uses the admin client under the session's organization; admin did not query any tables.
    expect(fake.cadeias).toEqual([]);
    expect(fake.uploads).toHaveLength(1);
    expect(fake.uploads[0]).toMatchObject({ bucket: "internal-media", operacao: "upload" });
    expect(arquivosForaDaOrganizacao(fake.uploads, ORG_A)).toEqual([]);
  });
});
