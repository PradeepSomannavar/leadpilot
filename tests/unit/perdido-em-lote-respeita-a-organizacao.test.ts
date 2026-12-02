import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { type AuthUser, type Role } from "@/lib/auth/types";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: vi.fn(() => "razão"),
}));

import { POST } from "@/app/api/v1/leads/bulk/route";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_SESSION = "22222222-2222-4222-8222-222222222222";
const ORG_OTHER = "33333333-3333-4333-8333-333333333333";
const PIPELINE_ID = "55555555-5555-4555-8555-555555555555";
const LOST_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const LEAD_OF_ORG = "44444444-4444-4444-8444-444444444444";
const LEAD_OF_OTHER_ORG = "66666666-6666-4666-8666-666666666666";

interface State {

  orgFiltroDaLeitura: string | null;

  rpcLeadIds: string[] | null;
  rpcArgs: Record<string, unknown> | null;
}

function customerStub(state: State) {
  return {
    from: (table: string) => {
      if (table === "crm_leads") {
        const b = {
          select() {
            return b;
          },
          eq(column: string, value: unknown) {


            if (column === "organization_id") state.orgFiltroDaLeitura = String(value);
            return b;
          },
          in() {
            return b;
          },


          then(onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) {
            const rows =
              state.orgFiltroDaLeitura === ORG_SESSION
                ? [
                    {
                      id: LEAD_OF_ORG,
                      organization_id: ORG_SESSION,
                      tags: [],
                      stage_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                      pipeline_id: PIPELINE_ID,
                      contact_id: "77777777-7777-4777-8777-777777777777",
                      lost_reason: null,
                    },
                  ]
                : [];
            return Promise.resolve({ data: rows, error: null }).then(onF, onR);
          },
        };
        return b;
      }
      const c = {
        select() {
          return c;
        },
        eq() {
          return c;
        },
        in() {
          return c;
        },
        is() {
          return c;
        },
        maybeSingle: () =>
          Promise.resolve({ data: { id: LOST_ID, name: "Lost", is_lost: true }, error: null }),
        then(onF: (v: unknown) => unknown) {
          return Promise.resolve({ data: null, error: null }).then(onF);
        },
      };
      return c;
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (name !== "fn_mover_leads_em_lote") {
        return Promise.resolve({ data: null, error: null });
      }
      state.rpcLeadIds = (args.p_lead_ids as string[]) ?? [];
      state.rpcArgs = { nome: name, ...args };
      return Promise.resolve({
        data: (state.rpcLeadIds ?? []).map((id) => ({
          lead_id: id,
          from_stage_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          pipeline_id: PIPELINE_ID,
        })),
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
    organizations: [
      { organization_id: ORG_SESSION, organization_name: "Org", role: "manager" as Role },
      { organization_id: ORG_OTHER, organization_name: "Other", role: "manager" as Role },
    ],
  };
  vi.mocked(requireRole).mockImplementation(async () => ({
    ok: true,
    user,
    org: { orgId: ORG_SESSION, name: "Org", role: "manager" as Role },
  }));
  vi.mocked(createClient).mockResolvedValue(customerStub(state) as never);
  vi.mocked(createAdminClient).mockReturnValue(adminStub() as never);
}

function order(body: Record<string, unknown>) {
  return new NextRequest("http://local/api/v1/leads/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("lost in batch (#2484 F2) respects session organization, by item", () => {
  let state: State;

  beforeEach(() => {
    state = { orgFiltroDaLeitura: null, rpcLeadIds: null, rpcArgs: null };
    vi.clearAllMocks();
    session(state);
  });

  it("Scopes through the SESSION org even with organization_id in the body, and only moves the visible lead", async () => {


    const response = await POST(
      order({
        action: "move",
        organization_id: ORG_OTHER,
        lead_ids: [LEAD_OF_ORG, LEAD_OF_OTHER_ORG],
        params: { stage_id: LOST_ID, lost_reason: "preço alto", organization_id: ORG_OTHER },
      }),
    );

    expect(response.status).toBe(200);

    expect(state.orgFiltroDaLeitura).toBe(ORG_SESSION);

    expect(state.rpcArgs?.p_organization_id).toBe(ORG_SESSION);
    expect(state.rpcLeadIds).toEqual([LEAD_OF_ORG]);

    expect(state.rpcArgs?.p_lost_reason).toBe("preço alto");

    const body = (await response.json()) as { data?: { updated_count?: number } };

    expect(body.data?.updated_count).toBe(1);


    expect(vi.mocked(emitLeadActivity)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(emitLeadActivity).mock.calls[0]?.[1]).toMatchObject({
      leadId: LEAD_OF_ORG,
      type: "stage_changed",
      reason: "Perdido — preço alto",
    });
  });
});
