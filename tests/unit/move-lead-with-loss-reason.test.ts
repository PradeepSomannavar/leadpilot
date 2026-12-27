import { beforeEach, describe, expect, it, vi } from "vitest";

import { createSupabaseAdminClient } from "@/lib/followup/engine";

const { moveLeadHandler } = vi.hoisted(() => ({ moveLeadHandler: vi.fn(async (...args: unknown[]) => ({})) }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ moveLeadHandler }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const STAGE = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;

function customer() {
  const tables: Record<string, Row[]> = {
    crm_stages: [{ id: STAGE, organization_id: ORG, pipeline_id: "funil-a" }],
    crm_leads: [
      { id: "lead-1", organization_id: ORG, contact_id: CONTACT, pipeline_id: "funil-a", updated_at: "2026-10-03T12:00:00Z" },
    ],
  };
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

function move(config: { stage_id: string; lost_reason?: string }) {
  const admin = createSupabaseAdminClient(customer() as never);
  return admin.moverLeadNoFunil!({
    organization_id: ORG,
    contact_id: CONTACT,
    enrollment_id: "e1",
    config,
  });
}

beforeEach(() => moveLeadHandler.mockClear());

describe("moveLeadNoFunil goes over the reason for the loss", () => {
  it("passes lost_reason to moveLeadHandler when the block has reason", async () => {
    await move({ stage_id: STAGE, lost_reason: "no_response" });
    expect(moveLeadHandler).toHaveBeenCalledTimes(1);
    expect(moveLeadHandler.mock.calls[0]).toEqual([expect.anything(), expect.anything(), "lead-1", { to_stage_id: STAGE, lost_reason: "no_response" }]);
  });

  it("DO NOT send the key when the block has no reason (no hidden pattern)", async () => {
    await move({ stage_id: STAGE });
    expect(moveLeadHandler).toHaveBeenCalledTimes(1);
    expect(moveLeadHandler.mock.calls[0]).toEqual([expect.anything(), expect.anything(), "lead-1", { to_stage_id: STAGE }]);
    expect("lost_reason" in (moveLeadHandler.mock.calls[0]![3] as Record<string, unknown>)).toBe(false);
  });

  it("reason only for spaces does not travel either", async () => {
    await move({ stage_id: STAGE, lost_reason: "   " });
    expect(moveLeadHandler.mock.calls[0]).toEqual([expect.anything(), expect.anything(), "lead-1", { to_stage_id: STAGE }]);
  });
});
