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
const PROPOSAL_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CARD = "44444444-4444-4444-8444-444444444444";
const CARD_B = "66666666-6666-4666-8666-666666666666";

const FIELDS_OF_PIPELINE = {
  fields: [
    {
      key: "concorrente",
      label: "Concorrente",
      type: "text",
      obrigatorio_em: { etapas: [PROPOSAL_ID] },
    },
  ],
};

interface State {

  campos: Record<string, Record<string, unknown>>;
  rpcChamado: boolean;
}

function customerStub(state: State) {
  const leads = [CARD, CARD_B].map((id) => ({
    id,
    organization_id: ORG_ID,
    tags: [],
    stage_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    pipeline_id: PIPELINE_ID,
    contact_id: "66666666-6666-4666-8666-666666666666",
    lost_reason: null,
    won_reason: null,
    custom_fields: state.campos[id] ?? {},
  }));

  return {
    from: (table: string) => {
      const b = {
        _op: "select" as "select" | "update",
        select: () => b,
        update: () => ((b._op = "update"), b),
        eq: () => b,
        in: () => b,
        is: () => b,
        maybeSingle: () =>

          Promise.resolve({
            data:
              table === "crm_pipelines"
                ? { settings: FIELDS_OF_PIPELINE }
                : { id: PROPOSAL_ID, name: "Sent proposal", is_lost: false, is_won: false },
            error: null,
          }),
        then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) => {
          void table;
          return Promise.resolve({ data: leads, error: null }).then(onF, onR);
        },
      };
      return b;
    },
    rpc(name: string) {
      if (name !== "fn_mover_leads_em_lote") {
        return Promise.resolve({ data: null, error: null });
      }
      state.rpcChamado = true;
      return Promise.resolve({
        data: [CARD, CARD_B].map((id) => ({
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
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" as Role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) => {
    void min;
    return { ok: true, user, org: { orgId: ORG_ID, name: "Org", role: "manager" as Role } };
  });
  vi.mocked(createClient).mockResolvedValue(customerStub(state) as never);
  vi.mocked(createAdminClient).mockReturnValue(adminStub() as never);
}

function order() {
  return new NextRequest("http://local/api/v1/leads/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "move",
      lead_ids: [CARD, CARD_B],
      params: { stage_id: PROPOSAL_ID },
    }),
  });
}

describe("move the batch to a step that requires a field (#1536)", () => {
  let state: State;
  beforeEach(() => {
    state = { campos: {}, rpcChamado: false };
    vi.clearAllMocks();
  });

  it("card without the field: 422 naming the cards and what is missing, and the bank function DOES NOT run", async () => {
    session(state);
    const res = await POST(order());

    expect(res.status).toBe(422);
    const body = (await res.json()) as {
      error?: {
        code?: string;
        details?: { lead_ids?: string[]; faltando?: Record<string, { chave: string }[]> };
      };
    };
    expect(body.error?.code).toBe("required_fields_missing");


    expect(body.error?.details?.lead_ids).toEqual([CARD, CARD_B]);
    expect(body.error?.details?.faltando?.[CARD]).toEqual([
      { chave: "concorrente", rotulo: "Concorrente", tipo: "text" },
    ]);
    expect(state.rpcChamado).toBe(false);
  });

  it("filling out just ONE card, the refusal continues — the batch is a single transaction", async () => {
    state.campos[CARD] = { concorrente: "ACME" };
    session(state);
    const res = await POST(order());

    expect(res.status).toBe(422);
    const body = (await res.json()) as {
      error?: { details?: { lead_ids?: string[] } };
    };

    expect(body.error?.details?.lead_ids).toEqual([CARD_B]);
    expect(state.rpcChamado).toBe(false);
  });

  it("all filled in: the batch moves (positive control — the ruler does not reject everything)", async () => {
    state.campos[CARD] = { concorrente: "ACME" };
    state.campos[CARD_B] = { concorrente: "BetaCorp" };
    session(state);
    const res = await POST(order());

    expect(res.status).toBe(200);
    expect(state.rpcChamado).toBe(true);
  });

  it("funnel without mandatory_em continues as today (control of criterion 3)", async () => {

    const stub = customerStub(state);
    const original = stub.from;
    stub.from = ((table: string) => {
      if (table === "crm_pipelines") {
        const b = {
          select: () => b,
          eq: () => b,
          maybeSingle: async () => ({
            data: {
              settings: {
                fields: [
                  { key: "concorrente", label: "Concorrente", type: "text", required: true },
                ],
              },
            },
            error: null,
          }),
        };
        return b;
      }
      return original(table);
    }) as typeof stub.from;
    vi.mocked(createClient).mockResolvedValue(stub as never);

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

    const res = await POST(order());
    expect(res.status).toBe(200);
    expect(state.rpcChamado).toBe(true);
  });
});
