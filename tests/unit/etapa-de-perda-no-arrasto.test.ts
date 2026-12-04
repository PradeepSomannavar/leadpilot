import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { fail } from "@/lib/api/wrappers";
import { readFileSync } from "node:fs";
import { MOTIVO_DA_PERDA_OBRIGATORIO } from "@/lib/leads/motivo-da-perda";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: vi.fn(() => "razão"),
}));

import { POST } from "@/app/api/v1/leads/[id]/move/route";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "44444444-4444-4444-8444-444444444444";
const PIPELINE_ID = "55555555-5555-4555-8555-555555555555";
const LOST_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const UPDATED_AT = "2026-09-15T12:00:00.000Z";


const REFUSAL_DATABASE = {
  code: "23514",
  message:
    'new row for relation "crm_leads" violates check constraint "crm_leads_lost_reason_required"',
};

interface State {
  updates: Array<Record<string, unknown>>;
}

function stub(state: State) {
  const select = (table: string) => ({
    eq: () => ({
      maybeSingle: async () => {
        if (table === "crm_leads") {
          return {
            data: {
              id: LEAD_ID,
              organization_id: ORG_ID,
              pipeline_id: PIPELINE_ID,
              stage_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              status: "open",
              lost_reason: null,
              updated_at: UPDATED_AT,
              contact_id: "66666666-6666-4666-8666-666666666666",
            },
            error: null,
          };
        }

        return {
          data: { id: LOST_ID, pipeline_id: PIPELINE_ID, name: "Lost", is_lost: true },
          error: null,
        };
      },
    }),
  });

  return {
    from: (table: string) => ({
      select: () => select(table),
      update: (payload: Record<string, unknown>) => {
        state.updates.push(payload);
        return {
          eq: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () =>
                  payload.lost_reason
                    ? {
                        data: { id: LEAD_ID, stage_id: LOST_ID, updated_at: UPDATED_AT },
                        error: null,
                      }
                    : { data: null, error: REFUSAL_DATABASE },
              }),
            }),
          }),
        };
      },
    }),


    rpc: () => Promise.resolve({ data: null, error: null }),
  };
}

function session(state: State, role: Role = "agent") {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: role }],
  };
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockImplementation(async (min: Role) => {
    if (ROLE_RANK[role] >= ROLE_RANK[min]) {
      return { ok: true, user, org: { orgId: ORG_ID, name: "Org", role: role } };
    }
    return { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) };
  });
  vi.mocked(createClient).mockResolvedValue(stub(state) as never);
}

function order(body: Record<string, unknown>) {
  return new NextRequest(`http://local/api/v1/leads/${LEAD_ID}/move`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("drag the card to the loss step for no reason (#917)", () => {
  let state: State;
  beforeEach(() => {
    state = { updates: [] };
  });

  it("no reason: 422 `lost_reason_required` (business refusal), never 500", async () => {
    session(state);
    const response = await POST(order({ stage_id: LOST_ID, position_in_stage: 1000, expected_updated_at: UPDATED_AT }), {
      params: Promise.resolve({ id: LEAD_ID }),
    });

    expect(response.status).toBe(422);
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    expect(body.error?.code).toBe("lost_reason_required");
    expect(body.error?.message ?? "").toContain("use “Mark as lost” in the card menu, which asks for the reason.");
  });

  it("the refusal happens BEFORE writing: the card is not touched", async () => {
    session(state);
    await POST(order({ stage_id: LOST_ID, position_in_stage: 1000, expected_updated_at: UPDATED_AT }), {
      params: Promise.resolve({ id: LEAD_ID }),
    });

    expect(state.updates).toHaveLength(0);
  });

  it("with reason: UPDATE takes the step AND the reason in the SAME writing", async () => {
    session(state);
    const response = await POST(
      order({
        stage_id: LOST_ID,
        position_in_stage: 1000,
        expected_updated_at: UPDATED_AT,
        lost_reason: "Cliente desistiu",
      }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]).toMatchObject({ stage_id: LOST_ID, lost_reason: "Cliente desistiu" });
    expect(response.status).toBe(200);
  });

  it("the exit that the refusal names actually exists in the card menu", () => {


    const named = /“([^”]+)”/.exec(MOTIVO_DA_PERDA_OBRIGATORIO)?.[1];
    expect(named, "a recusa precisa nomear o item de menu entre aspas").toBeDefined();
    const menu = readFileSync("components/kanban/KanbanCardActions.tsx", "utf8");
    expect(menu).toContain(`t("${named}")`);
  });
});
