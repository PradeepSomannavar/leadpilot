import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


vi.mock("@/lib/auth/require-role", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(), activeOrganizationWithoutGate: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

import { requireRole } from "@/lib/auth/require-role";
import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { GET as getRetention } from "@/app/api/v1/conversations/[id]/retention/route";
import { retentionCopy } from "@/lib/inbox/retention-copy";
import { timeZoneCity } from "@/lib/time/time-zones";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";


function customer(byTable: Record<string, unknown>) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    from: (table: string) => {
      const answer = { data: byTable[table] ?? null, error: null };
      const chain: unknown = new Proxy(
        {},
        {
          get: (target, key) =>
            key === "then"
              ? (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok)
              : key === "maybeSingle"
                ? async () => answer
                : () => chain,
        },
      );
      return chain;
    },
  } as never;
}

async function retencoes(tables: Record<string, unknown>) {
  vi.mocked(createClient).mockResolvedValue(
    customer({
      conversations: { id: "c", contact_id: "k", channel_session_id: CHANNEL },
      channel_knobs: null,
      organizations: { timezone: "America/Sao_Paulo" },
      ...tables,
    }),
  );
  const res = await getRetention(new NextRequest("http://localhost/api/v1/conversations/c/retention"), {
    params: Promise.resolve({ id: "c" }),
  });
  const body = (await res.json()) as { data: { retentions: Array<{ vetoed_code: string }> } };
  return body.data.retentions;
}

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u", idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "admin" },
  } as never);
  vi.mocked(loadAuthUser).mockResolvedValue({ idioma: "pt-BR" } as never);
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG, org_status: "active" } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the retention route only returns what is worth now", () => {
  it("retention followed by a response that EXIT has already been resolved — add", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-20T15:00:00Z"), toFake: ["Date"] });
    const r = await retencoes({
      before_send_traces: [{ vetoed_code: "daily_cap", created_at: "2026-09-20T10:00:00Z" }],
      messages: { created_at: "2026-09-20T11:00:00Z" },
    });
    expect(r).toEqual([]);
  });

  it("'outside the window' with the window OPEN now — disappear (next turn reevaluates)", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-20T15:00:00Z"), toFake: ["Date"] });
    const r = await retencoes({
      before_send_traces: [{ vetoed_code: "outside_window", created_at: "2026-09-20T02:00:00Z" }],
      messages: null,
    });
    expect(r).toEqual([]);
  });

  it("'outside the window' with the window CLOSED now and nothing sent later — it stays", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-20T05:30:00Z"), toFake: ["Date"] });
    const r = await retencoes({
      before_send_traces: [{ vetoed_code: "outside_window", created_at: "2026-09-20T05:00:00Z" }],
      messages: { created_at: "2026-09-19T20:00:00Z" },
    });
    expect(r.map((t) => t.vetoed_code)).toEqual(["outside_window"]);
  });
});

describe("the notice says WHERE the window is from", () => {
  it("CidadeDoFuso says the fuso like people say", () => {
    expect(timeZoneCity("America/Manaus")).toBe("Manaus");
    expect(timeZoneCity("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    expect(timeZoneCity("UTC")).toBe("UTC");
  });

  it("the Inbox text names the city of the time zone that held the shipment", () => {
    const r = retentionCopy("outside_window", {
      window_start_hour: 7,
      window_end_hour: 22,
      allow_sunday: true,
      timezone: "America/Manaus",
    } as never);
    expect(JSON.stringify(r)).toContain("Manaus");
  });
});
