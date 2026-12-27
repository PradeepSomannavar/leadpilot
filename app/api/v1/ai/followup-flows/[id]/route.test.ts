import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({ role: vi.fn(), support: vi.fn(), audit: vi.fn(), client: vi.fn() }));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.client }));

import { PATCH } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";

function rejectingClient(code: string) {
  const lookup = {
    select: () => lookup,
    eq: () => lookup,
    maybeSingle: async () => ({ data: { id: ID }, error: null }),
  };
  const updates = {
    eq: () => updates,
    select: () => updates,
    single: async () => ({ data: null, error: { code, message: "violates check constraint" } }),
  };
  return { from: () => ({ ...lookup, update: () => updates }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.role.mockResolvedValue({ ok: true, user: { id: "eu", idioma: "pt-BR" }, org: { orgId: "org", role: "manager" } });
});

describe("PATCH /api/v1/ai/followup-flows/[id]", () => {
  it("clock trigger in a service script: the database's 23514 becomes a readable 422", async () => {
    deps.client.mockResolvedValue(rejectingClient("23514"));
    const res = await PATCH(
      new NextRequest(`http://localhost/api/v1/ai/followup-flows/${ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ trigger_config: { kind: "silence", params: { threshold_minutes: 60 } } }),
      }),
      { params: Promise.resolve({ id: ID }) } as never,
    );
    expect(res.status).toBe(422);
    const payload = (await res.json()) as { error: { message: string } };
    expect(payload.error.message).toContain("The support script starts with a trigger word or the router, not a follow-up trigger.");
    expect(deps.audit).not.toHaveBeenCalled();
  });
});
