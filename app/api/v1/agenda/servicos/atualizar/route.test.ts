// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { atualizarFontesDoServico } from "@/lib/agenda/servicos/consulta";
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
  cadeiasForaDaOrganizacao,
  criarClienteAdminFalso,
  rpcsForaDaOrganizacao,
} from "@/tests/unit/helpers/cliente-admin-falso";

import { POST } from "./route";

const { SESSAO_NO_TOKEN: SESSION_WITHOUT_TOKEN } = vi.hoisted(() => ({
  SESSAO_NO_TOKEN: "cliente de sessão usado no ramo do token",
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(() => {
    throw new Error(SESSION_WITHOUT_TOKEN);
  }),
}));
vi.mock("@/lib/auth/server", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/server")>("@/lib/auth/server");
  return {
    ...actual,
    loadAuthUser: () => {
      throw new Error(SESSION_WITHOUT_TOKEN);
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
// Only this function performs network calls (Google sync). The route's RPCs are NOT replaced.
vi.mock("@/lib/agenda/servicos/consulta", async () => {
  const actual = await vi.importActual<typeof import("@/lib/agenda/servicos/consulta")>(
    "@/lib/agenda/servicos/consulta",
  );
  return { ...actual, atualizarFontesDoServico: vi.fn() };
});

const ORG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TOKEN_A = "a0a0a0a0-0000-4000-8000-0000000000a1";
const TOKEN_B = "b0b0b0b0-0000-4000-8000-0000000000b1";
const USER_ID = "11111111-1111-4111-8111-111111111111";
/** The service (event type) belongs to organization A. */
const SERVICE_FROM_A = "e1e1e1e1-1111-4111-8111-e1e1e1e1e1e1";

const PATH = "/api/v1/agenda/servicos/atualizar";

/** No tables: this route communicates with the database only through RPCs. */
const TABLES_WITHOUT_ORGANIZATION: readonly string[] = [];

// The header value is assembled at runtime: the literal prefix and value do
// not need to appear together in the file to prove the PATH.
const AS_A = { authorization: ["Bearer", "dsk_teste_a"].join(" ") };
const AS_B = { authorization: ["Bearer", "dsk_teste_b"].join(" ") };

type FakeClientType = ReturnType<typeof criarClienteAdminFalso>;

let fakeClient: FakeClientType;

function makeFakeClient(): FakeClientType {
  return criarClienteAdminFalso({
    orgDona: ORG_A,
    // `fn_calendar_service_assert_actor` returns void: the fake client resolves it with null data.
    rpc: { fn_calendar_service_assert_actor: null },
    tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION,
  });
}

function tokenDe(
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

function call(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return POST(
    new NextRequest(`http://localhost${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

type RequestBody = { data?: { complete?: boolean; calendars?: number }; error?: { code?: string } };

async function jsonDe(res: Response): Promise<RequestBody> {
  return (await res.json()) as RequestBody;
}

/** The `fn_calendar_service_assert_actor` RPC calls recorded by the fake client. */
function rpcsDeAssertActor(database: FakeClientType) {
  return database.rpcs.filter((rpc) => rpc.nome === "fn_calendar_service_assert_actor");
}

/** The organizations received by `atualizarFontesDoServico` (second argument). */
function receivedOrganizations(): unknown[] {
  return vi.mocked(atualizarFontesDoServico).mock.calls.map((rpcCallA) => rpcCallA[1]);
}

beforeEach(() => {
  vi.clearAllMocks();
  fakeClient = makeFakeClient();
  vi.mocked(createAdminClient).mockReturnValue(fakeClient.cliente as never);
  vi.mocked(createClient).mockImplementation(() => {
    throw new Error(SESSION_WITHOUT_TOKEN);
  });
  vi.mocked(checkRateLimit).mockReset();
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, count: 1, limit: 30, window_sec: 60 });
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockReset();
  vi.mocked(validateBearerToken).mockReset();
  // Models `fn_calendar_service_sources_to_refresh` (`where k.organization_id = p_org`): both
  // service sources belong to A, and a request for another organization finds none.
  vi.mocked(atualizarFontesDoServico).mockReset();
  vi.mocked(atualizarFontesDoServico).mockImplementation(async (_db, organizationId) => ({
    complete: true,
    calendars: organizationId === ORG_A ? 2 : 0,
  }));
});

describe("POST /api/v1/agenda/servicos/atualizar — integration token", () => {
  it("A's token can access A's resource: checks the actor by RPC under A and refreshes A's sources", async () => {
    tokenDe(ORG_A, TOKEN_A);
    const res = await call({ event_type_id: SERVICE_FROM_A }, AS_A);

    expect(res.status, await res.clone().text()).toBe(200);
    expect(await jsonDe(res)).toEqual({ data: { complete: true, calendars: 2 } });
    // The token is not rejected by the support read-only guard: it runs and returns null.
    expect(requireSupportWrite).toHaveBeenCalledTimes(1);

    // The actor RPC ran through the fake client with the organization and actor from the token row.
    const assertores = rpcsDeAssertActor(fakeClient);
    expect(assertores).toHaveLength(1);
    expect(assertores[0]?.args).toEqual({
      p_org: ORG_A,
      p_actor: { type: "api_token", id: TOKEN_A, role: "agent" },
      p_role: "agent",
    });

    // `atualizarFontesDoServico` received the admin client, token organization, and service from the body.
    expect(atualizarFontesDoServico).toHaveBeenCalledTimes(1);
    const rpcCallA = vi.mocked(atualizarFontesDoServico).mock.calls[0];
    expect(Object.is(rpcCallA?.[0], fakeClient.cliente)).toBe(true);
    expect(rpcCallA?.[1]).toBe(ORG_A);
    expect(rpcCallA?.[2]).toBe(SERVICE_FROM_A);

    expect(rpcsForaDaOrganizacao(fakeClient.rpcs, ORG_A)).toEqual([]);
    expect(
      cadeiasForaDaOrganizacao(fakeClient.cadeias, ORG_A, { tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION }),
    ).toEqual([]);
    expect(arquivosForaDaOrganizacao(fakeClient.uploads, ORG_A)).toEqual([]);

    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "agenda.service_refresh",
        actorUserId: null,
        actorApiTokenId: TOKEN_A,
        organizationId: ORG_A,
        metadata: { complete: true },
      }),
    );
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("B's token cannot access A's resource: no call uses organization A, and A's sources are absent", async () => {
    tokenDe(ORG_B, TOKEN_B);
    // The requested service belongs to A; the token belongs to B.
    const res = await call({ event_type_id: SERVICE_FROM_A }, AS_B);

    // There is no table query to return 404: the database function filters by `p_org` and the
    // route returns 200 with zero sources. The route controls which organization it passes.
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await jsonDe(res)).toEqual({ data: { complete: true, calendars: 0 } });

    const assertores = rpcsDeAssertActor(fakeClient);
    expect(assertores).toHaveLength(1);
    expect(assertores[0]?.args.p_org).toBe(ORG_B);
    expect(assertores[0]?.args.p_actor).toEqual({ type: "api_token", id: TOKEN_B, role: "agent" });
    expect(rpcsForaDaOrganizacao(fakeClient.rpcs, ORG_B)).toEqual([]);

    // Every organization passed to the refresh function is B; A is never passed.
    expect(receivedOrganizations()).toEqual([ORG_B]);
    expect(receivedOrganizations()).not.toContain(ORG_A);

    // No tables: no query chain, and therefore no writes.
    expect(fakeClient.cadeias).toEqual([]);
    // The route audits every completed refresh; this record belongs to B.
    expect(vi.mocked(audit).mock.calls.every(([entrada]) => entrada.organizationId === ORG_B)).toBe(true);
    expect(audit).not.toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG_A }));
  });

  it("an organization in the body is rejected with 422: it is never accepted", async () => {
    tokenDe(ORG_B, TOKEN_B);
    const res = await call({ event_type_id: SERVICE_FROM_A, organization_id: ORG_A }, AS_B);

    expect(res.status).toBe(422);
    expect((await jsonDe(res)).error?.code).toBe("validation_failed");
    expect(fakeClient.rpcs).toEqual([]);
    expect(atualizarFontesDoServico).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("a token without mcp:write is rejected with 403, without RPC or refresh", async () => {
    tokenDe(ORG_A, TOKEN_A, { scopes: ["mcp:read"] });
    const res = await call({ event_type_id: SERVICE_FROM_A }, AS_A);

    expect(res.status).toBe(403);
    expect((await jsonDe(res)).error?.code).toBe("forbidden_role");
    expect(fakeClient.rpcs).toEqual([]);
    expect(fakeClient.cadeias).toEqual([]);
    expect(atualizarFontesDoServico).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("a viewer token is rejected with 403, without RPC or refresh", async () => {
    tokenDe(ORG_A, TOKEN_A, { role: "viewer" });
    const res = await call({ event_type_id: SERVICE_FROM_A }, AS_A);

    expect(res.status).toBe(403);
    expect((await jsonDe(res)).error?.code).toBe("forbidden_role");
    expect(fakeClient.rpcs).toEqual([]);
    expect(atualizarFontesDoServico).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("over the token limit → 429 with Retry-After, without RPC or query", async () => {
    tokenDe(ORG_A, TOKEN_A);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, count: 31, limit: 30, window_sec: 60 });
    const res = await call({ event_type_id: SERVICE_FROM_A }, AS_A);

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(vi.mocked(checkRateLimit).mock.calls[0]?.[0]).toBe(`agenda:tok:${TOKEN_A}`);
    expect(fakeClient.cadeias).toEqual([]);
    expect(fakeClient.rpcs).toEqual([]);
    expect(atualizarFontesDoServico).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/agenda/servicos/atualizar — browser session", () => {
  it("session keeps the same gate: requireRole agent, the person as actor, and no limit", async () => {
    const session = criarClienteAdminFalso({ orgDona: ORG_A, tabelasSemOrganizacao: TABLES_WITHOUT_ORGANIZATION });
    vi.mocked(createClient).mockResolvedValue(session.cliente as never);
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: USER_ID, idioma: "pt-BR" },
      org: { orgId: ORG_A, name: "Org", role: "agent" },
    } as never);

    const res = await call({ event_type_id: SERVICE_FROM_A });

    expect(res.status, await res.clone().text()).toBe(200);
    expect(await jsonDe(res)).toEqual({ data: { complete: true, calendars: 2 } });

    expect(requireRole).toHaveBeenCalledTimes(1);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
    expect(requireRole).toHaveBeenCalledWith("agent", expect.objectContaining({ resource: "agenda" }));
    expect(validateBearerToken).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();

    // The organization comes from the session and the actor is the user; RPCs still use the admin client.
    const assertores = rpcsDeAssertActor(fakeClient);
    expect(assertores).toHaveLength(1);
    expect(assertores[0]?.args).toEqual({
      p_org: ORG_A,
      p_actor: { type: "user", id: USER_ID },
      p_role: "agent",
    });
    expect(receivedOrganizations()).toEqual([ORG_A]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "agenda.service_refresh",
        actorUserId: USER_ID,
        actorApiTokenId: null,
        organizationId: ORG_A,
      }),
    );
  });
});
