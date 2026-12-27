import { beforeEach, describe, expect, it, vi } from "vitest";

import { createSupabaseAdminClient } from "@/lib/followup/engine";

const { moveLeadHandler } = vi.hoisted(() => ({ moveLeadHandler: vi.fn(async (...args: unknown[]) => ({})) }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ moveLeadHandler }));

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const STAGE_B = "33333333-3333-4333-8333-333333333333";
const STAGE_OF_OTHER_ORG = "44444444-4444-4444-8444-444444444444";

type Row = Record<string, unknown>;

function customer(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let order: string | null = null;
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => (filters.push([column, value]), q),
        order: (column: string) => ((order = column), q),
        limit: () => q,
        maybeSingle: async () => {
          const rows = (tables[table] ?? []).filter((l) => filters.every(([c, v]) => l[c] === v));
          if (order) rows.sort((a, b) => String(b[order!]).localeCompare(String(a[order!])));
          return { data: rows[0] ?? null, error: null };
        },
      };
      return q;
    },
  };
}

const tables: Record<string, Row[]> = {
  crm_stages: [
    { id: STAGE_B, organization_id: ORG, pipeline_id: "funil-b" },
    { id: STAGE_OF_OTHER_ORG, organization_id: OTHER_ORG, pipeline_id: "funil-x" },
  ],
  crm_leads: [

    { id: "lead-a", organization_id: ORG, contact_id: CONTACT, pipeline_id: "funil-a", updated_at: "2026-10-03T12:00:00Z" },
    { id: "lead-b", organization_id: ORG, contact_id: CONTACT, pipeline_id: "funil-b", updated_at: "2026-10-01T12:00:00Z" },
  ],
};

function move(stage_id: string) {
  const admin = createSupabaseAdminClient(customer(tables) as never);
  return admin.moverLeadNoFunil!({
    organization_id: ORG,
    contact_id: CONTACT,
    enrollment_id: "e1",
    config: { stage_id },
  });
}

beforeEach(() => moveLeadHandler.mockClear());

describe("move lead in funnel chooses deal from target funnel (#2181)", () => {
  it("moves the deal from the step funnel, not the latest from another funnel", async () => {
    await move(STAGE_B);
    expect(moveLeadHandler).toHaveBeenCalledTimes(1);
    expect(moveLeadHandler.mock.calls[0]).toEqual([expect.anything(), expect.anything(), "lead-b", { to_stage_id: STAGE_B }]);
  });

  it("step from another organization does not solve any funnel and does not move anything", async () => {
    await expect(move(STAGE_OF_OTHER_ORG)).rejects.toThrow("etapa_destino_inexistente");
    expect(moveLeadHandler).not.toHaveBeenCalled();
  });
});
