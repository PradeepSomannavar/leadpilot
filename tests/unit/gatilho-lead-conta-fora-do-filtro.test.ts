import { describe, expect, it, vi } from "vitest";

const out = vi.hoisted(() => ({ n: 0 as number | undefined }));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/followup/agent-followup-gate", () => ({ createSupabaseFollowupGateDb: () => ({}) }));
vi.mock("@/lib/followup/lead-trigger", () => ({
  LEAD_CREATED_EVENT: "lead.created",
  applyLeadTrigger: async () => ({
    matched: true,
    pointers_armados: 1,
    pointers_barrados_pelo_gate: 0,
    enrolled: 0,
    skipped_existing: 0,
    sem_contato: 0,
    vindos_de_planilha: 0,
    fora_do_filtro: out.n,
  }),
  createSupabaseLeadTriggerDb: () => ({}),
}));

import { followupLeadTriggerHandler } from "@/lib/followup/lead-trigger.handler";
import type { EventRow } from "@/lib/event-log/dispatcher";

const row: EventRow = {
  id: "evt-1",
  organization_id: "11111111-1111-4111-8111-111111111111",
  event_type: "lead.created",
  entity_kind: "crm_lead",
  entity_id: "44444444-4444-4444-8444-444444444444",
  payload: {},
  metadata: {},
  consumed_by: [],
  attempts: 0,
};

describe("business trigger created: who the filter blocked appears in the detail (#4587)", () => {
  it("outside_of_filtro enters the detail with the count", async () => {
    out.n = 2;
    const r = await followupLeadTriggerHandler.handle(row);
    expect(r.detail).toContain("fora_do_filtro=2");
  });

  it("without a barring filter, zero appears (and does not disappear)", async () => {
    out.n = undefined;
    const r = await followupLeadTriggerHandler.handle(row);
    expect(r.detail).toContain("fora_do_filtro=0");
  });
});
