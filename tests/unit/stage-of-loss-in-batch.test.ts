import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";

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
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PIPELINE_ID = "55555555-5555-4555-8555-555555555555";
const LOST_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CARD = "44444444-4444-4444-8444-444444444444";
const CARD_B = "55555555-5555-4555-8555-555555555555";

const REFUSAL_DATABASE = {
  code: "23514",
  message:
    'new row for relation "crm_leads" violates check constraint "crm_leads_lost_reason_required"',
};

interface State {

  motivoAtual: string | null;
  rpcChamado: boolean;
  rpcArgs: Record<string, unknown> | null;
  isLostDaEtapa: boolean;
}

function customerStub(state: State) {
  const leads = [CARD, CARD_B].map((id) => ({
    id,
    organization_id: ORG_ID,
    tags: [],
    stage_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    pipeline_id: PIPELINE_ID,
    contact_id: "66666666-6666-4666-8666-666666666666",
    lost_reason: state.motivoAtual,
  }));

  return {
    from: (table: string) => {
      const b = {
        _op: "select" as "select" | "update",
        select() {
          return b;
        },
        update() {
          b._op = "update";
          return b;
        },
        eq() {
          return b;
        },
        in() {
          return b;
        },
        is() {
          return b;
        },
        maybeSingle() {

          return Promise.resolve({
            data: { id: LOST_ID, name: "Lost", is_lost: state.isLostDaEtapa },
            error: null,
          });
        },
        then(onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) {
          void table;
          return Promise.resolve({ data: leads, error: null }).then(onF, onR);
        },
      };
      return b;
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (name !== "fn_mover_leads_em_lote") {
        return Promise.resolve({ data: null, error: null });
      }
      state.rpcChamado = true;
      state.rpcArgs = { nome: name, ...args };
      const error =
        !state.isLostDaEtapa || state.motivoAtual || args?.p_lost_reason ? null : REFUSAL_DATABASE;
      return Promise.resolve(
        error
          ? { data: null, error }
          : {
              data: [CARD, CARD_B].map((id) => ({
                lead_id: id,
                from_stage_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                pipeline_id: PIPELINE_ID,
              })),
              error: null,
            },
      );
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
  vi.mocked(requireRole).mockImplementation(async (min: Role) => {
    void min;
    return { ok: true, user, org: { orgId: ORG_ID, name: "Org", role: "manager" as Role } };
  });
  vi.mocked(createClient).mockResolvedValue(customerStub(state) as never);
  vi.mocked(createAdminClient).mockReturnValue(adminStub() as never);
}

function order(params: Record<string, unknown>) {
  return new NextRequest("http://local/api/v1/leads/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "move", lead_ids: [CARD, CARD_B], params }),
  });
}

describe("move the batch to a loss step (#917)", () => {
  let state: State;
  beforeEach(() => {
    state = { motivoAtual: null, rpcChamado: false, rpcArgs: null, isLostDaEtapa: true };
    void ROLE_RANK;
  });

  it("for no reason: 422 naming the cards, and the bank function is NOT called", async () => {
    session(state);
    const response = await POST(order({ stage_id: LOST_ID }));

    expect(response.status).toBe(422);
    const body = (await response.json()) as {
      error?: { code?: string; message?: string; details?: unknown };
    };
    expect(body.error?.code).toBe("lost_reason_required");
    const detail = body.error?.details as { lead_ids?: string[] } | undefined;
    expect(detail?.lead_ids).toEqual([CARD, CARD_B]);


    expect(state.rpcChamado).toBe(false);
  });

  it("card that ALREADY has a reason passes (changing the loss stage is not a new loss)", async () => {
    state.motivoAtual = "price";
    session(state);
    const response = await POST(order({ stage_id: LOST_ID }));

    expect(state.rpcChamado).toBe(true);
    expect(response.status).toBe(200);
    expect(state.rpcArgs?.p_lost_reason).toBeNull();
  });

  it("with reason in the lot: the reason goes to the bank function, in the SAME writing", async () => {
    session(state);
    const response = await POST(order({ stage_id: LOST_ID, lost_reason: "price" }));

    expect(response.status).toBe(200);
    expect(state.rpcArgs).toMatchObject({
      nome: "fn_mover_leads_em_lote",
      p_stage_id: LOST_ID,
      p_lost_reason: "price",
    });
  });

  it("the common step (false is_lost) does not ask for any reason", async () => {
    state.isLostDaEtapa = false;
    session(state);
    const response = await POST(order({ stage_id: LOST_ID }));

    expect(state.rpcChamado).toBe(true);
    expect(response.status).toBe(200);
  });
});
