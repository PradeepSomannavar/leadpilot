import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  audit: vi.fn(async () => undefined),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const ATTENDANT = "22222222-2222-4222-8222-222222222222";
const MANAGER = "33333333-3333-4333-8333-333333333333";

const SCHEDULE_24H = {
  timezone: "America/Sao_Paulo",
  windows: [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, start: "00:00", end: "23:59" })),
};

let saved: Record<string, unknown> | null = null;

function mockDatabase() {
  saved = null;
  vi.mocked(createClient).mockResolvedValue({
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        is: () => q,
        maybeSingle: async () => ({ data: { user_id: ATTENDANT }, error: null }),
        upsert: (v: Record<string, unknown>) => ((saved = v), q),
        single: async () => ({ data: { user_id: ATTENDANT, ...saved }, error: null }),
      };
      return q;
    },
  } as never);
}

function asUser(userId: string, role: "agent" | "manager") {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: userId, idioma: "pt-BR" },
    org: { orgId: ORG, role },
  } as never);
}

function patch(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/attendants/availability/${ATTENDANT}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}
const ctx = { params: Promise.resolve({ user_id: ATTENDANT }) };

beforeEach(() => mockDatabase());

const OTHER = "44444444-4444-4444-8444-444444444444";
const otherContext = { params: Promise.resolve({ user_id: OTHER }) };

describe("PATCH /api/v1/attendants/availability/[user_id] — who updates the schedule", () => {
  it("an attendant updates their own schedule", async () => {
    asUser(ATTENDANT, "agent");
    const { PATCH } = await import("./route");
    const res = await PATCH(patch({ schedule: SCHEDULE_24H }), ctx);
    expect(res.status).toBe(200);
    expect(saved).toMatchObject({ organization_id: ORG, user_id: ATTENDANT });
    expect((saved?.schedule as { windows: unknown[] }).windows).toHaveLength(7);
  });

  it("a manager updates the attendant's schedule", async () => {
    asUser(MANAGER, "manager");
    const { PATCH } = await import("./route");
    const res = await PATCH(patch({ schedule: SCHEDULE_24H }), ctx);
    expect(res.status).toBe(200);
    expect(saved).toMatchObject({ organization_id: ORG, user_id: ATTENDANT });
  });

  it("an attendant cannot update ANOTHER attendant's schedule", async () => {
    asUser(ATTENDANT, "agent");
    const { PATCH } = await import("./route");
    const res = await PATCH(patch({ schedule: SCHEDULE_24H }), otherContext);
    expect(res.status).toBe(403);
    expect(saved).toBeNull();
  });
});
