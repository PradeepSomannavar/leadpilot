import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = [
  {
    id: "c1",
    provider: "waha",
    metadata: {
      disabled: true,
      ai_gate: "allowlist",
      ai_gate_mode: "pre_go_live",
      ai_test_phone_numbers: ["+5511999990000"],
      guardar_historico: true,
    },
  },
  { id: "c2", provider: "waha", metadata: null },
];

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: "u1" })),
  isMfaOutstanding: vi.fn(async () => false),
}));
vi.mock("@/lib/auth/require-role", () => ({
  apiActiveOrganization: vi.fn(async () => ({ ok: true, org: { orgId: "org-1", role: "viewer" } })),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => {


  const query: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "is", "order"]) query[m] = () => query;
  query.then = (r: (v: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(r);
  return { createClient: vi.fn(async () => ({ from: () => query })) };
});

describe("GET /api/v1/channel-sessions — the list of any members", () => {
  beforeEach(() => vi.clearAllMocks());

  it("only returns the `disabled` of the metadata, never the internal configuration of the channel", async () => {
    const { GET } = await import("@/app/api/v1/channel-sessions/route");
    const response = await GET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<{ id: string; metadata: unknown }> };
    expect(body.data.map((c) => c.metadata)).toEqual([{ disabled: true }, { disabled: false }]);
    expect(JSON.stringify(body)).not.toContain("+5511999990000");
  });
});
