import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { audit, isServiceRoleConfigured } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));

const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const TARGET_ID = "33333333-3333-4333-8333-333333333333";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const CONV_ID = "44444444-4444-4444-8444-444444444444";

interface RpcCall {
  fn: string;
  args: Record<string, unknown>;
}

interface StubState {
  assignRows: Array<Record<string, unknown>>;
  rpcCalls: RpcCall[];
  targetMember: { role: string } | null;
}

const CONV_ROW = {
  id: CONV_ID,
  organization_id: ORG_ID,
  status: "claimed",
  assigned_to_user_id: AGENT_ID,
};

function makeSupabaseStub(state: StubState) {


  const reading = {
    select: () => reading,
    eq: () => reading,
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
  };
  return {
    from: () => reading,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      if (fn === "fn_conversation_assign") return { data: state.assignRows, error: null };
      return { data: null, error: null };
    },
  };
}

function makeAdminStub(state: StubState) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    is: () => chain,
    maybeSingle: () => Promise.resolve({ data: state.targetMember, error: null }),
  };
  return { from: () => chain };
}

function agentSession(state: StubState) {
  const user: AuthUser = {
    id: AGENT_ID,
    email: "agent@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "agent" }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role: "agent" },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createClient).mockResolvedValue(makeSupabaseStub(state) as any);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createAdminClient).mockReturnValue(makeAdminStub(state) as any);
}

function stubState(overrides: Partial<StubState> = {}): StubState {
  return {
    assignRows: [CONV_ROW],
    rpcCalls: [],
    targetMember: { role: "agent" },
    ...overrides,
  };
}

function postReq(path: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/v1/conversations/${CONV_ID}/${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}
const params = { params: Promise.resolve({ id: CONV_ID }) };

function assignCall(state: StubState): RpcCall | undefined {
  return state.rpcCalls.find((c) => c.fn === "fn_conversation_assign");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isServiceRoleConfigured).mockReturnValue(false);
});

describe("POST /claim — atomic claim idempotence", () => {
  it("duplicate claim (0 rpc rows) → 409 state_conflict, no claim audit", async () => {
    const state = stubState({ assignRows: [] });
    agentSession(state);
    const { POST } = await import("@/app/api/v1/conversations/[id]/claim/route");
    const response = await POST(postReq("claim", {}), params);
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("state_conflict");
    expect(vi.mocked(audit).mock.calls.some(([e]) => e.action === "conversation.claimed")).toBe(
      false,
    );
  });

  it("free claim → 200, rpc with reason='claim' and optimistic lock on", async () => {
    const state = stubState();
    agentSession(state);
    const { POST } = await import("@/app/api/v1/conversations/[id]/claim/route");
    const response = await POST(postReq("claim", { expected_assignee: null }), params);
    expect(response.status).toBe(200);
    expect(assignCall(state)?.args).toMatchObject({
      p_organization_id: ORG_ID,
      p_conversation_id: CONV_ID,
      p_to_user_id: AGENT_ID,
      p_reason: "claim",
      p_enforce_expected: true,
    });
  });
});

describe("POST /release — release with event in the same transaction", () => {
  it("release → rpc with reason='release' and expected = caller", async () => {
    const state = stubState({
      assignRows: [{ ...CONV_ROW, status: "open", assigned_to_user_id: null }],
    });
    agentSession(state);
    const { POST } = await import("@/app/api/v1/conversations/[id]/release/route");
    const response = await POST(postReq("release", {}), params);
    expect(response.status).toBe(200);
    expect(assignCall(state)?.args).toMatchObject({
      p_to_user_id: null,
      p_reason: "release",
      p_expected_assignee: AGENT_ID,
      p_enforce_expected: true,
    });
  });
});

describe("POST /transfer — immediate reassignment (G1-06d)", () => {
  it("body without to_user_id → 422, rpc not called", async () => {
    const state = stubState();
    agentSession(state);
    const { POST } = await import("@/app/api/v1/conversations/[id]/transfer/route");
    const response = await POST(postReq("transfer", {}), params);
    expect(response.status).toBe(422);
    expect(assignCall(state)).toBeUndefined();
  });

  it("transfer ok → 200, rpc reason='transfer' WITHOUT optimistic lock, audit with reason", async () => {
    const state = stubState({
      assignRows: [{ ...CONV_ROW, assigned_to_user_id: TARGET_ID }],
    });
    agentSession(state);
    const { POST } = await import("@/app/api/v1/conversations/[id]/transfer/route");
    const response = await POST(
      postReq("transfer", { to_user_id: TARGET_ID, reason: "cliente pediu o financeiro" }),
      params,
    );
    expect(response.status).toBe(200);
    expect(assignCall(state)?.args).toMatchObject({
      p_organization_id: ORG_ID,
      p_to_user_id: TARGET_ID,
      p_reason: "transfer",
      p_enforce_expected: false,
    });
    const entry = vi
      .mocked(audit)
      .mock.calls.map(([e]) => e)
      .find((e) => e.action === "conversation.transferred");
    expect(entry).toMatchObject({
      actorUserId: AGENT_ID,
      organizationId: ORG_ID,
      resourceId: CONV_ID,
      metadata: { to_user_id: TARGET_ID, note: "cliente pediu o financeiro" },
    });
  });

  it("destination viewer → 422 unprocessable_entity, rpc not called", async () => {
    vi.mocked(isServiceRoleConfigured).mockReturnValue(true);
    const state = stubState({ targetMember: { role: "viewer" } });
    agentSession(state);
    const { POST } = await import("@/app/api/v1/conversations/[id]/transfer/route");
    const response = await POST(postReq("transfer", { to_user_id: TARGET_ID }), params);
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("unprocessable_entity");
    expect(assignCall(state)).toBeUndefined();
  });

  it("non-existent conversation (0 rows without lock) → 404 not_found", async () => {
    const state = stubState({ assignRows: [] });
    agentSession(state);
    const { POST } = await import("@/app/api/v1/conversations/[id]/transfer/route");
    const response = await POST(postReq("transfer", { to_user_id: TARGET_ID }), params);
    expect(response.status).toBe(404);
  });
});


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
