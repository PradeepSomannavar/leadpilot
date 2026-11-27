import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";

import { POST } from "./route";

vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: vi.fn(),
  tetoDeEscritaDoToken: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const CONVERSATION_A = "aaaaaaaa-1111-4000-8000-000000000001";
const CONVERSATION_B = "bbbbbbbb-1111-4000-8000-000000000002";
const USER_ID = "aaaaaaaa-3333-4000-8000-000000000003";
const IDEMPOTENCY_KEY = "aaaaaaaa-2222-4000-8000-000000000010";

type Row = Record<string, unknown>;

let drafts: Row[] = [];
let idempotencyKeys: Row[] = [];
let inserts: number;

function fakeClient(conversations: Row[]) {
  function buildQuery(table: string) {
    const filters: Array<[string, unknown]> = [];
    let payload: Row | null = null;
    let patch: Row | null = null;
    let greaterThan: [string, unknown] | null = null;
    const rows = () =>
      table === "conversation_drafts"
        ? drafts
        : table === "idempotency_keys"
          ? idempotencyKeys
          : conversations;
    const matches = (row: Row) =>
      filters.every(([c, v]) => row[c] === v) &&
      (greaterThan === null || String(row[greaterThan[0]]) > String(greaterThan[1]));
    const q = {
      select: () => q,
      insert: (v: Row) => {
        // The receipt is written by INSERT and no `.select()` follows: the
        // helper awaits this direct return, so the row is added here.
        if (table === "idempotency_keys") {
          idempotencyKeys.push({ id: `chave-${idempotencyKeys.length + 1}`, ...v });
          return { error: null };
        }
        payload = v;
        return q;
      },
      update: (v: Row) => {
        patch = v;
        return q;
      },
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      is: () => q,
      gt: (c: string, v: unknown) => {
        greaterThan = [c, v];
        return q;
      },
      maybeSingle: async () => {
        if (payload) {
          inserts += 1;
          const createdRow = { id: "00000000-0000-4000-8000-000000000020", ...payload };
          drafts.push(createdRow);
          return { data: { id: createdRow.id }, error: null };
        }
        const target = rows().find(matches) ?? null;
        return { data: target, error: null };
      },
      // The TERMINAL receipt is written by a directly awaited UPDATE without
      // `maybeSingle`: `then` applies the patch to the matching row.
      then: (onSuccess: (v: unknown) => unknown, onError: (e: unknown) => unknown) => {
        if (patch) {
          for (const row of rows().filter(matches)) Object.assign(row, patch);
          patch = null;
        }
        return Promise.resolve({ data: null, error: null }).then(onSuccess, onError);
      },
    };
    return q;
  }
  return { from: buildQuery } as unknown as SupabaseClient;
}

function request(url: string, body: unknown, idempotencyKey?: string) {
  return new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(idempotencyKey === undefined ? {} : { "Idempotency-Key": idempotencyKey }),
    },
    body: JSON.stringify(body),
  });
}

const routeContext = (id = CONVERSATION_A) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  drafts = [];
  idempotencyKeys = [];
  inserts = 0;
  vi.mocked(requireSupportWrite).mockResolvedValue(
    null as unknown as Awaited<ReturnType<typeof requireSupportWrite>>,
  );
  vi.mocked(tetoDeEscritaDoToken).mockResolvedValue(null);
  vi.mocked(resolveAuthDual).mockResolvedValue({
    ok: true,
    organizationId: ORG_A,
    actor: { type: "user", id: USER_ID },
    supabase: fakeClient([{ id: CONVERSATION_A, organization_id: ORG_A }]),
    idioma: "pt-BR",
    via: "token",
    apiTokenId: "token-1",
  } as unknown as Awaited<ReturnType<typeof resolveAuthDual>>);
});

describe("POST /api/v1/conversations/[id]/drafts", () => {
  it("returns 201 with draft_id and URL and audits the creation", async () => {
    const response = await POST(
      request(`/api/v1/conversations/${CONVERSATION_A}/drafts`, {
        texto: "Sua cobrança venceu hoje.",
        origem: "erp",
      }),
      routeContext(),
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as { data: { draft_id: string; url: string } };
    expect(body.data.draft_id).toBe("00000000-0000-4000-8000-000000000020");
    expect(body.data.url).toBe(`/app/inbox?id=${CONVERSATION_A}&rascunho=${body.data.draft_id}`);
    expect(drafts[0]).toMatchObject({ organization_id: ORG_A, source: "erp" });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.draft_created",
        organizationId: ORG_A,
        resourceId: CONVERSATION_A,
        actorApiTokenId: "token-1",
      }),
    );
  });

  it("returns 404 for a conversation in ANOTHER organization without writing anything", async () => {
    vi.mocked(resolveAuthDual).mockResolvedValue({
      ok: true,
      organizationId: ORG_A,
      actor: { type: "user", id: USER_ID },
      supabase: fakeClient([{ id: CONVERSATION_B, organization_id: ORG_B }]),
      idioma: "pt-BR",
      via: "token",
      apiTokenId: "token-1",
    } as unknown as Awaited<ReturnType<typeof resolveAuthDual>>);

    const response = await POST(
      request(`/api/v1/conversations/${CONVERSATION_B}/drafts`, { texto: "oi", origem: "erp" }),
      routeContext(CONVERSATION_B),
    );

    expect(response.status).toBe(404);
    expect(inserts).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("returns 422 above the 4096-character limit without touching the database", async () => {
    const response = await POST(
      request(`/api/v1/conversations/${CONVERSATION_A}/drafts`, {
        texto: "x".repeat(4097),
        origem: "erp",
      }),
      routeContext(),
    );

    expect(response.status).toBe(422);
    expect(inserts).toBe(0);
  });

  it("returns 403 when identity is denied without database access or auditing", async () => {
    vi.mocked(resolveAuthDual).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Acesso negado.", 403),
    });

    const response = await POST(
      request(`/api/v1/conversations/${CONVERSATION_A}/drafts`, { texto: "oi", origem: "erp" }),
      routeContext(),
    );

    expect(response.status).toBe(403);
    expect(inserts).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("returns 429 when the token write limit rejects the request", async () => {
    vi.mocked(tetoDeEscritaDoToken).mockResolvedValue(
      fail("rate_limited", "Too many requests.", 429),
    );

    const response = await POST(
      request(`/api/v1/conversations/${CONVERSATION_A}/drafts`, { texto: "oi", origem: "erp" }),
      routeContext(),
    );

    expect(response.status).toBe(429);
    expect(inserts).toBe(0);
    expect(audit).not.toHaveBeenCalled();
    expect(tetoDeEscritaDoToken).toHaveBeenCalledWith(expect.anything(), "drafts", expect.any(String));
  });

  it("returns 422 when the conversation ID is not a UUID", async () => {
    const response = await POST(
      request(`/api/v1/conversations/conversa-invalida/drafts`, { texto: "oi", origem: "erp" }),
      routeContext("conversa-invalida"),
    );

    expect(response.status).toBe(422);
    expect(inserts).toBe(0);
  });
});

describe("POST /api/v1/conversations/[id]/drafts — Idempotency-Key", () => {
  const body = { texto: "Sua cobrança venceu hoje.", origem: "erp" };
  const url = (id: string) => `/api/v1/conversations/${id}/drafts`;

  it("same key and body: TWO calls, ONE draft, the SAME response", async () => {
    const firstResponse = await POST(request(url(CONVERSATION_A), body, IDEMPOTENCY_KEY), routeContext());
    const secondResponse = await POST(request(url(CONVERSATION_A), body, IDEMPOTENCY_KEY), routeContext());

    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(201);
    expect(await secondResponse.json()).toEqual(await firstResponse.json());
    // The decisive number: integrations retrying the request no longer create duplicates.
    expect(inserts).toBe(1);
    expect(drafts).toHaveLength(1);
    // A replay is not a second creation; the audit trail must not count twice.
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("same key with a DIFFERENT body returns 409 and creates nothing", async () => {
    const firstResponse = await POST(request(url(CONVERSATION_A), body, IDEMPOTENCY_KEY), routeContext());
    const secondResponse = await POST(
      request(url(CONVERSATION_A), { texto: "Outro texto.", origem: "erp" }, IDEMPOTENCY_KEY),
      routeContext(),
    );

    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(409);
    const error = (await secondResponse.json()) as { error: { code: string } };
    expect(error.error.code).toBe("idempotency_conflict");
    expect(inserts).toBe(1);
  });

  it("same key on ANOTHER conversation returns 409, not a replay of the first", async () => {
    vi.mocked(resolveAuthDual).mockResolvedValue({
      ok: true,
      organizationId: ORG_A,
      actor: { type: "user", id: USER_ID },
      supabase: fakeClient([
        { id: CONVERSATION_A, organization_id: ORG_A },
        { id: CONVERSATION_B, organization_id: ORG_A },
      ]),
      idioma: "pt-BR",
      via: "token",
      apiTokenId: "token-1",
    } as unknown as Awaited<ReturnType<typeof resolveAuthDual>>);

    const firstResponse = await POST(request(url(CONVERSATION_A), body, IDEMPOTENCY_KEY), routeContext());
    const secondResponse = await POST(request(url(CONVERSATION_B), body, IDEMPOTENCY_KEY), routeContext(CONVERSATION_B));

    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(409);
    expect(inserts).toBe(1);
  });

  it("a non-UUID key returns 400 and the effect never starts", async () => {
    const response = await POST(request(url(CONVERSATION_A), body, "nao-e-uuid"), routeContext());

    expect(response.status).toBe(400);
    expect(inserts).toBe(0);
    expect(idempotencyKeys).toHaveLength(0);
  });
});
