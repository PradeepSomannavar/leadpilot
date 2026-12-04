import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { mapStatusParaApi } from "@/app/api/v1/calls/route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";

function rowRecusada() {
  return {
    id: "chamada-recusada",
    direction: "inbound",
    status: "ended",
    end_reason: "contact_blocked",
    peer_phone: "+5532984793302",
    handled_by: null,
    started_at: new Date().toISOString(),
    answered_at: null,
    ended_at: new Date().toISOString(),
    duration_ms: null,
    transcript: null,
  };
}

/** Chain `from().select().eq().eq().order().limit()` that resolves the list. */
function doubleList(rows: Array<Record<string, unknown>>) {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit", "not"]) {
    chain[m] = () => chain;
  }
  chain.then = (ok: (r: unknown) => unknown) =>
    ok({ data: rows, error: null });
  return { from: () => chain };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG, role: "manager" },
  } as never);
});

describe("mapStatusParaApi", () => {
  it('case 1 — blocked refusal becomes canceled, not completed', () => {
    expect(mapStatusParaApi("ended", "contact_blocked")).toBe("canceled");
  });

  it("case 2 — control: the other mappings do not change", () => {
    expect(mapStatusParaApi("ended", null)).toBe("completed");
    expect(mapStatusParaApi("ended", "timeout")).toBe("no_answer");
    expect(mapStatusParaApi("connected", null)).toBe("in_progress");
    expect(mapStatusParaApi("ringing", null)).toBe("ringing");
  });
});

describe("GET /api/v1/calls", () => {
  it("the rejected one comes out as Canceled and without end_reason (contract intact)", async () => {
    vi.mocked(createClient).mockResolvedValue(doubleList([rowRecusada()]) as never);
    const { GET } = await import("@/app/api/v1/calls/route");
    const response = await GET(new Request("http://x/api/v1/calls") as never);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({ status: "canceled" });
    expect(body.data[0]).not.toHaveProperty("end_reason");
  });
});
