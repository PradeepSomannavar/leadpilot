import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";

import { audit, isServiceRoleConfigured } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { OPERATING_STATUS } from "@/lib/organization/operante";
import { createClient } from "@/lib/supabase/server";

import { DELETE, GET, POST } from "./route";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(), isServiceRoleConfigured: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
// `requireRole` is mocked (POST/DELETE depend on its return value), but `orgAtivaDaApi`
// remains REAL — GET uses it to resolve the organization.
vi.mock("@/lib/auth/require-role", async () => ({
  ...(await vi.importActual<typeof import("@/lib/auth/require-role")>("@/lib/auth/require-role")),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  activeOrganizationWithoutGate: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const CONV_A = "aaaaaaaa-1111-4000-8000-000000000001";
const CONV_B = "bbbbbbbb-1111-4000-8000-000000000002";
const OWNER = "aaaaaaaa-3333-4000-8000-000000000003";
const COLLEAGUE = "aaaaaaaa-3333-4000-8000-000000000004";
const VIEWER = "aaaaaaaa-3333-4000-8000-000000000005";

type Row = Record<string, unknown>;

let conversations: Row[] = [];
let members: Row[] = [];
let participants: Row[] = [];
/** What RLS on `conversations` lets THIS session see (through the session client). */
let visibleConversationIds: Set<string>;
let conversationUpdates: number;
let idSequence: number;

const getTableRows = (t: string): Row[] =>
  t === "conversations" ? conversations : t === "user_organizations" ? members : participants;

/** The service-role double: chainable filters + `maybeSingle`/`then`. NO RLS. */
function fakeAdminClient() {
  function builder(tableName: string) {
    const filters: Array<[string, unknown]> = [];
    let payload: Row | null = null;
    let isUpsert = false;
    let updatePatch: Row | null = null;
    const matchesFilters = (row: Row) => filters.every(([c, v]) => row[c] === v);
    const q = {
      select: () => q,
      insert: (v: Row) => {
        payload = v;
        return q;
      },
      upsert: (v: Row, _opts?: unknown) => {
        payload = v;
        isUpsert = true;
        return q;
      },
      update: (v: Row) => {
        updatePatch = v;
        if (tableName === "conversations") conversationUpdates += 1;
        return q;
      },
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      is: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      order: () => q,
      maybeSingle: async () => {
        if (payload) {
          if (isUpsert) {
            const matchesRow = (row: Row) =>
              row["conversation_id"] === payload?.["conversation_id"] &&
              row["user_id"] === payload?.["user_id"];
            const existingRow = getTableRows(tableName).find(matchesRow);
            if (existingRow) {
              Object.assign(existingRow, payload);
              return { data: { id: existingRow["id"], ...payload }, error: null };
            }
            const newRow = { id: `00000000-0000-4000-8000-${String(idSequence++).padStart(12, "0")}`, ...payload };
            getTableRows(tableName).push(newRow);
            return { data: newRow, error: null };
          }
          const newRow = { id: `00000000-0000-4000-8000-${String(idSequence++).padStart(12, "0")}`, ...payload };
          getTableRows(tableName).push(newRow);
          return { data: newRow, error: null };
        }
        return { data: getTableRows(tableName).find(matchesFilters) ?? null, error: null };
      },
      // Query `await`: applies the patch (update) or returns the rows (select).
      then: (onSuccess: (v: unknown) => unknown, onError: (e: unknown) => unknown) => {
        if (updatePatch) {
          const matchedRows = getTableRows(tableName).filter(matchesFilters);
          for (const row of matchedRows) Object.assign(row, updatePatch);
          return Promise.resolve({ data: matchedRows.map((row) => ({ id: row["id"] })), error: null }).then(
            onSuccess,
            onError,
          );
        }
        return Promise.resolve({ data: getTableRows(tableName).filter(matchesFilters), error: null }).then(
          onSuccess,
          onError,
        );
      },
    };
    return q;
  }
  return { from: builder } as unknown as SupabaseClient;
}

function fakeSessionClient() {
  function builder(tableName: string) {
    const filters: Array<[string, unknown]> = [];
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      maybeSingle: async () => {
        const row = getTableRows(tableName).find((row) => filters.every(([c, v]) => row[c] === v));
        const isVisible = row !== undefined && visibleConversationIds.has(String(row["id"]));
        return { data: isVisible ? row : null, error: null };
      },
    };
    return q;
  }
  return { from: builder } as unknown as SupabaseClient;
}

function makeRequest(url: string, method: string, body?: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method: method,
    headers: { "content-type": "application/json" },
    body: method === "GET" || method === "HEAD" ? undefined : JSON.stringify(body ?? {}),
  });
}

const routeContext = (id = CONV_A) => ({ params: Promise.resolve({ id }) });

/** The logged-in session (which provides the language) and its organization role. */
function setSession(callerId = OWNER, role = "agent") {
  vi.mocked(loadAuthUser).mockResolvedValue({ id: callerId, idioma: "pt-BR" } as never);
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({
    orgId: ORG_A,
    name: "Org A",
    role,
    org_status: OPERATING_STATUS,
  } as never);
}

function authorize(effectiveRole: Role = "manager", callerId = OWNER) {
  vi.mocked(requireRole).mockImplementation(async (role: string) => {
    if (ROLE_RANK[effectiveRole] >= ROLE_RANK[role as Role]) {
      return {
        ok: true,
        user: { id: callerId, idioma: "pt-BR" },
        org: { orgId: ORG_A, role: effectiveRole },
      } as never;
    }
    void audit({
      action: "authz.denied",
      actorUserId: callerId,
      organizationId: ORG_A,
      resourceType: "conversations",
      metadata: { required_role: role, effective_role: effectiveRole },
    });
    return { ok: false, response: fail("forbidden_role", "negado", 403) } as never;
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  conversations = [{ id: CONV_A, organization_id: ORG_A, assigned_to_user_id: OWNER }];
  members = [{ user_id: COLLEAGUE, organization_id: ORG_A, role: "agent", revoked_at: null }];
  participants = [];
  visibleConversationIds = new Set([CONV_A]);
  conversationUpdates = 0;
  idSequence = 1;
  vi.mocked(requireSupportWrite).mockResolvedValue(
    null as unknown as Awaited<ReturnType<typeof requireSupportWrite>>,
  );
  vi.mocked(isServiceRoleConfigured).mockReturnValue(true);
  vi.mocked(createClient).mockResolvedValue(fakeSessionClient() as never);
  const admin = fakeAdminClient();
  const { createAdminClient } = await import("@/lib/supabase/admin");
  vi.mocked(createAdminClient).mockReturnValue(admin as never);
  setSession();
  authorize("manager");
});

describe("read and write authorization are distinct", () => {
  it("treats an invalid external ID as not found without querying the database with an invalid UUID", async () => {
    for (const method of [GET, POST, DELETE]) {
      const response = await method(makeRequest("/api/v1/conversations/undefined/participants", method === GET ? "GET" : "POST", { user_id: COLLEAGUE }), routeContext("undefined"));
      expect(response.status).toBe(404);
    }
    expect(participants).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });
  it("also treats a personal conversation as not found through the participants endpoint", async () => {
    conversations[0]!["contacts"] = { is_personal: true };
    for (const method of [GET, POST, DELETE]) {
      const response = await method(makeRequest(`/api/v1/conversations/${CONV_A}/participants`, method === GET ? "GET" : "POST", { user_id: COLLEAGUE }), routeContext());
      expect(response.status).toBe(404);
    }
    expect(participants).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });
  it("read-only support can still read the list allowed by RLS", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(fail("forbidden", "read-only", 403));
    const response = await GET(makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "GET"), routeContext());
    expect(response.status).toBe(200);
    expect(requireSupportWrite).not.toHaveBeenCalled();
  });

  it("the same support user cannot invite or remove participants or audit a write", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(fail("forbidden", "read-only", 403));
    for (const method of [POST, DELETE]) {
      const response = await method(makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "POST", { user_id: COLLEAGUE }), routeContext());
      expect(response.status).toBe(403);
    }
    expect(participants).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/conversations/[id]/participants — invite", () => {
  it("the OWNER invites a colleague: 201, the link is created, and ownership is unchanged", async () => {
    const response = await POST(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "POST", { user_id: COLLEAGUE }),
      routeContext(),
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as { data: { participante: { user_id: string } } };
    expect(body.data.participante.user_id).toBe(COLLEAGUE);
    expect(participants).toHaveLength(1);
    expect(participants[0]).toMatchObject({ user_id: COLLEAGUE, invited_by: OWNER, left_at: null });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.invited", resourceId: CONV_A }),
    );
    // The issue's case: joining is not taking ownership. The conversation was not updated.
    expect(conversationUpdates).toBe(0);
    expect(conversations[0]?.["assigned_to_user_id"]).toBe(OWNER);
  });

  it("an agent who is neither the owner nor a manager gets 403 and invites nobody", async () => {
    authorize("agent", COLLEAGUE);
    const response = await POST(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "POST", { user_id: COLLEAGUE }),
      routeContext(),
    );

    expect(response.status).toBe(403);
    expect(participants).toHaveLength(0);
    // The WRITE denial is real and the endpoint audits it — what must not exist
    // is `conversation.invited` (nobody was invited).
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "authz.denied" }));
    expect(audit).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.invited" }),
    );
  });

  it("returns 422 when the target is not an active agent+ member of this organization", async () => {
    members = [{ user_id: VIEWER, organization_id: ORG_A, role: "viewer", revoked_at: null }];
    const response = await POST(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "POST", { user_id: VIEWER }),
      routeContext(),
    );

    expect(response.status).toBe(422);
    expect(participants).toHaveLength(0);
  });

  it("returns 404 for a conversation in ANOTHER organization and invites nobody", async () => {
    conversations = [{ id: CONV_B, organization_id: ORG_B, assigned_to_user_id: OWNER }];
    const response = await POST(
      makeRequest(`/api/v1/conversations/${CONV_B}/participants`, "POST", { user_id: COLLEAGUE }),
      routeContext(CONV_B),
    );

    expect(response.status).toBe(404);
    expect(participants).toHaveLength(0);
    expect(audit).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.invited" }),
    );
  });

  it("returns 422 when the body does not contain a UUID user_id", async () => {
    const response = await POST(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "POST", { user_id: "nao-e-uuid" }),
      routeContext(),
    );

    expect(response.status).toBe(422);
    expect(participants).toHaveLength(0);
  });
});

describe("DELETE /api/v1/conversations/[id]/participants — remove / leave", () => {
  it("the OWNER removes a participant: 200, left_at is set, and ownership is unchanged", async () => {
    participants = [
      { id: "00000000-0000-4000-8000-0000000000aa", conversation_id: CONV_A, user_id: COLLEAGUE, organization_id: ORG_A, left_at: null },
    ];
    const response = await DELETE(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "DELETE", { user_id: COLLEAGUE }),
      routeContext(),
    );

    expect(response.status).toBe(200);
    expect((await response.json()) as { data: { removidos: number } }).toMatchObject({
      data: { removidos: 1 },
    });
    expect(participants[0]?.["left_at"]).not.toBeNull();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.participant_removed" }),
    );
    expect(conversationUpdates).toBe(0);
  });

  it("a participant can LEAVE without being the owner or a manager", async () => {
    // Body `user_id` matches the caller: the "leave the conversation" case.
    participants = [
      { id: "00000000-0000-4000-8000-0000000000bb", conversation_id: CONV_A, user_id: OWNER, organization_id: ORG_A, left_at: null },
    ];
    authorize("agent");
    const response = await DELETE(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "DELETE", { user_id: OWNER }),
      routeContext(),
    );

    expect(response.status).toBe(200);
    expect(participants[0]?.["left_at"]).not.toBeNull();
  });
});

describe("GET /api/v1/conversations/[id]/participants — list", () => {
  it("the OWNER reads the active participants list", async () => {
    authorize("agent");
    participants = [
      { id: "00000000-0000-4000-8000-0000000000cc", conversation_id: CONV_A, user_id: COLLEAGUE, organization_id: ORG_A, invited_by: OWNER, joined_at: "2026-10-14T00:00:00Z", left_at: null },
    ];
    const response = await GET(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "GET", {}),
      routeContext(),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { participantes: Array<{ user_id: string }> } };
    expect(body.data.participantes).toHaveLength(1);
    expect(body.data.participantes[0]?.user_id).toBe(COLLEAGUE);
  });

  it("(i) an agent opening a QUEUE conversation (not owner or participant) does NOT record authz.denied", async () => {
    conversations = [{ id: CONV_A, organization_id: ORG_A, assigned_to_user_id: null }];
    // Neither owner nor manager: if the audited endpoint is restored, it DENIES access.
    authorize("agent");
    participants = [
      { id: "00000000-0000-4000-8000-0000000000dd", conversation_id: CONV_A, user_id: VIEWER, organization_id: ORG_A, invited_by: OWNER, joined_at: "2026-10-14T00:00:00Z", left_at: null },
    ];
    const response = await GET(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "GET", {}),
      routeContext(),
    );

    // No `authz.denied` — and therefore no call to the endpoint that records it.
    expect(audit).not.toHaveBeenCalled();
    expect(requireRole).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
  });

  it("(ii) a viewer opening the conversation does NOT record authz.denied", async () => {
    // `fn_can_view_conversation` grants organization-wide reads to viewer/manager/admin.
    // A `viewer` does NOT meet the top-level `agent` requirement: if the endpoint returns, it denies access.
    setSession(VIEWER, "viewer");
    authorize("viewer", VIEWER);
    const response = await GET(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "GET", {}),
      routeContext(),
    );

    expect(audit).not.toHaveBeenCalled();
    expect(requireRole).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
  });

  it("(iii) the invited PARTICIPANT can still see the LIST (the RLS branch)", async () => {
    setSession(COLLEAGUE);
    authorize("agent", COLLEAGUE);
    participants = [
      { id: "00000000-0000-4000-8000-0000000000ee", conversation_id: CONV_A, user_id: COLLEAGUE, organization_id: ORG_A, invited_by: OWNER, joined_at: "2026-10-14T00:00:00Z", left_at: null },
    ];
    const response = await GET(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "GET", {}),
      routeContext(),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { participantes: Array<{ user_id: string }> } };
    expect(body.data.participantes).toHaveLength(1);
    expect(body.data.participantes[0]?.user_id).toBe(COLLEAGUE);
    expect(audit).not.toHaveBeenCalled();
  });

  it("someone RLS does NOT allow to see the conversation gets 404 and no audit entry", async () => {
    authorize("agent");
    visibleConversationIds = new Set();
    const response = await GET(
      makeRequest(`/api/v1/conversations/${CONV_A}/participants`, "GET", {}),
      routeContext(),
    );

    expect(response.status).toBe(404);
    expect(requireRole).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
