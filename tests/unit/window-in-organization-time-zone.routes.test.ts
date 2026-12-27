import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";


vi.mock("@/lib/auth/require-role", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(), activeOrganizationWithoutGate: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

import { GET as getPacing, PUT as putPacing } from "@/app/api/v1/ai/pacing/route";
import { GET as getRetention } from "@/app/api/v1/conversations/[id]/retention/route";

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

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u", idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "admin" },
  } as never);
  vi.mocked(loadAuthUser).mockResolvedValue({ idioma: "pt-BR" } as never);
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG, org_status: "active" } as never);
});

describe("the organization zone arrives on the screen", () => {
  it("Connections › Sending protection: the effective number of a number without knobs is that of the organization", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      customer({
        channel_sessions: [{ id: CHANNEL, status: "WORKING" }],
        channel_knobs: [],
        organizations: { timezone: "Europe/Lisbon" },
      }),
    );
    const body = (await (await getPacing()).json()) as {
      data: { items: { effective: { timezone: string } }[] };
    };
    expect(body.data.items[0]?.effective.timezone).toBe("Europe/Lisbon");
  });

  it("Connections › Send protection: the save response too, not just the open response", async () => {

    vi.mocked(createAdminClient).mockReturnValue(
      customer({
        channel_sessions: { id: CHANNEL },
        channel_knobs: { window_start_hour: 8, timezone: null, warmup_daily_caps: null },
        organizations: { timezone: "Europe/Lisbon" },
      }),
    );
    const response = await putPacing(
      new NextRequest("http://localhost/api/v1/ai/pacing", {
        method: "PUT",
        body: JSON.stringify({ channel_session_id: CHANNEL, window_start_hour: 8 }),
      }),
    );
    const body = (await response.json()) as { data: { effective: { timezone: string; windowStartHour: number } } };
    expect(body.data.effective).toMatchObject({ timezone: "Europe/Lisbon", windowStartHour: 8 });
  });

  it("retention: the context says in which zone the window held the send", async () => {
    vi.mocked(createClient).mockResolvedValue(
      customer({
        conversations: { id: "c", contact_id: "k", channel_session_id: CHANNEL },
        before_send_traces: [],
        channel_knobs: null,
        organizations: { timezone: "Europe/Lisbon" },
      }),
    );
    const response = await getRetention(new NextRequest("http://localhost/api/v1/conversations/c/retention"), {
      params: Promise.resolve({ id: "c" }),
    });
    const body = (await response.json()) as { data: { context: { timezone: string } } };
    expect(body.data.context.timezone).toBe("Europe/Lisbon");
  });
});
