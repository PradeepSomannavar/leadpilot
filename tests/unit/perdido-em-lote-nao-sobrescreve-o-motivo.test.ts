import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { type AuthUser, type Role } from "@/lib/auth/types";
import { audit } from "@/lib/audit";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/leads/activity-emitter", async () => {
  const real =
    await vi.importActual<typeof import("@/lib/leads/activity-emitter")>(
      "@/lib/leads/activity-emitter",
    );
  return { ...real, emitLeadActivity: vi.fn(async () => ({ ok: true })) };
});

import { POST } from "@/app/api/v1/leads/bulk/route";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PIPELINE_ID = "55555555-5555-4555-8555-555555555555";
const LOST_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const LOST_OLD_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const NEGOCIANDO_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const CARD_OPEN = "44444444-4444-4444-8444-444444444444";

const CARD_ALREADY_LOST = "66666666-6666-4666-8666-666666666666";

const REASON_OLD = "price";
const REASON_BATCH = "no_response";

interface State {
  rpcArgs: Record<string, unknown> | null;
}

function customerStub(state: State) {
  const leads = [
    {
      id: CARD_OPEN,
      organization_id: ORG_ID,
      tags: [],
      stage_id: NEGOCIANDO_ID,
      pipeline_id: PIPELINE_ID,
      contact_id: "77777777-7777-4777-8777-777777777777",
      lost_reason: null,
      status: "open",
    },
    {
      id: CARD_ALREADY_LOST,
      organization_id: ORG_ID,
      tags: [],


      stage_id: LOST_OLD_ID,
      pipeline_id: PIPELINE_ID,
      contact_id: "88888888-8888-4888-8888-888888888888",
      lost_reason: REASON_OLD,
      status: "lost",
    },
  ];

  return {
    from: (table: string) => {
      if (table === "crm_leads") {
        const b = {
          select: () => b,
          eq: () => b,
          in: () => b,
          then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
            Promise.resolve({ data: leads, error: null }).then(onF, onR),
        };
        return b;
      }
      if (table === "crm_stages") {
        const b = {
          select: () => b,
          eq: () => b,
          in: () => b,
          is: () => b,

          maybeSingle: () =>
            Promise.resolve({
              data: { id: LOST_ID, name: "Lost", is_lost: true, is_won: false },
              error: null,
            }),

          then: (onF: (v: unknown) => unknown) =>
            Promise.resolve({
              data: [
                { id: NEGOCIANDO_ID, name: "Negociando" },
                { id: LOST_OLD_ID, name: "Perdido (antigo)" },
                { id: LOST_ID, name: "Lost" },
              ],
              error: null,
            }).then(onF),
        };
        return b;
      }


      const d = {
        select: () => d,
        eq: () => d,
        in: () => d,
        is: () => d,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        then: (onF: (v: unknown) => unknown) =>
          Promise.resolve({ data: null, error: null }).then(onF),
      };
      return d;
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (name !== "fn_mover_leads_em_lote") {
        return Promise.resolve({ data: null, error: null });
      }
      state.rpcArgs = { nome: name, ...args };

      return Promise.resolve({
        data: [
          { lead_id: CARD_OPEN, from_stage_id: NEGOCIANDO_ID, pipeline_id: PIPELINE_ID },
          { lead_id: CARD_ALREADY_LOST, from_stage_id: LOST_OLD_ID, pipeline_id: PIPELINE_ID },
        ],
        error: null,
      });
    },
  };
}

function adminStub() {
  const chain = {
    select: () => chain,
    eq: () => chain,
    is: () => chain,
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    then: (onF: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(onF),
  };
  return { from: () => chain, rpc: () => Promise.resolve({ data: null, error: null }) };
}

function session(state: State) {
  const user: AuthUser = {
    id: USER_ID,
    email: "m@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" as Role }],
  };
  vi.mocked(requireRole).mockImplementation(async () => ({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role: "manager" as Role },
  }));
  vi.mocked(createClient).mockResolvedValue(customerStub(state) as never);
  vi.mocked(createAdminClient).mockReturnValue(adminStub() as never);
}

function order() {
  return new NextRequest("http://local/api/v1/leads/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "move",
      lead_ids: [CARD_OPEN, CARD_ALREADY_LOST],
      params: { stage_id: LOST_ID, lost_reason: REASON_BATCH },
    }),
  });
}

describe("losing in batch (#2887) does not overwrite the reason for those who were already lost", () => {
  let state: State;

  beforeEach(() => {
    state = { rpcArgs: null };
    vi.clearAllMocks();
    session(state);
  });

  it("the reason for the batch goes to the bank's function — the function is the one who decides who it applies to", async () => {
    const response = await POST(order());
    expect(response.status).toBe(200);



    expect(state.rpcArgs?.p_lost_reason).toBe(REASON_BATCH);
    expect(state.rpcArgs?.p_lead_ids).toEqual([CARD_OPEN, CARD_ALREADY_LOST]);
  });

  it("whoever is lost now takes the line of loss, with the reason and outcome", async () => {
    const response = await POST(order());
    expect(response.status).toBe(200);

    const activities = vi.mocked(emitLeadActivity).mock.calls.map((c) => c[1]);
    expect(activities).toHaveLength(2);



    const doOpen = activities.find((a) => a.leadId === CARD_OPEN);
    expect(doOpen?.type).toBe("stage_changed");
    expect(doOpen?.reason).toBe(`Perdido — ${REASON_BATCH}`);
    expect(doOpen?.payload).toMatchObject({
      desfecho: "lost",
      from_stage_id: NEGOCIANDO_ID,
      to_stage_id: LOST_ID,
      bulk: true,
    });
  });

  it("those who were ALREADY lost take the line of TRANSITION — not a loss that did not occur", async () => {
    const response = await POST(order());
    expect(response.status).toBe(200);

    const activities = vi.mocked(emitLeadActivity).mock.calls.map((c) => c[1]);
    const alreadyLost = activities.find((a) => a.leadId === CARD_ALREADY_LOST);
    expect(alreadyLost?.type).toBe("stage_changed");
    expect(alreadyLost?.reason).toBe("Moved from Perdido (antigo) to Lost");
    expect(alreadyLost?.reason).not.toContain(REASON_BATCH);
    expect(alreadyLost?.payload).not.toHaveProperty("desfecho");
  });

  it("the audit of the loss is `lead.lost` BY LEAD, and the aggregate of the operation continues", async () => {
    const response = await POST(order());
    expect(response.status).toBe(200);

    const calls = vi.mocked(audit).mock.calls.map((c) => c[0]);
    const byLead = calls.filter((c) => c.action === "lead.lost");
    expect(byLead).toHaveLength(1);
    expect(byLead[0]).toMatchObject({
      actorUserId: USER_ID,
      organizationId: ORG_ID,
      resourceType: "crm_lead",
      resourceId: CARD_OPEN,
      metadata: {
        actor_type: "user",
        from_stage_id: NEGOCIANDO_ID,
        to_stage_id: LOST_ID,
        lost_reason: REASON_BATCH,
      },
    });



    expect(calls.filter((c) => c.action === "lead.bulk_action")).toHaveLength(1);
  });
});
