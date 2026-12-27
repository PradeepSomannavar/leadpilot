// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { registerAction } from "@/lib/automation/actions";
import { runAutomationForEvent } from "@/lib/automation/engine";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const SOURCE_A = "33333333-3333-4333-8333-333333333333";
const SOURCE_B = "44444444-4444-4444-8444-444444444444";
const RULE_A = "77777777-7777-4777-8777-7777777777a1";
const RULE_B = "77777777-7777-4777-8777-7777777777b1";
const RULE_GENERAL = "77777777-7777-4777-8777-7777777777c1";

const rulesThatRan: string[] = [];
registerAction({
  type: "call_webhook",
  async execute(ctx) {
    rulesThatRan.push(ctx.ruleId);
    return { type: "call_webhook", status: "success" };
  },
});

type Row = Record<string, unknown>;

function databaseFake(tables: Record<string, Row[]>): SupabaseClient {
  function query(table: string) {
    const filters: Array<[string, unknown]> = [];
    const rows = () =>
      (tables[table] ?? []).filter((l) => filters.every(([c, v]) => l[c] === v));
    const q = {
      select: () => q,
      insert: () => q,
      update: () => q,
      order: () => q,
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      maybeSingle: async () => ({ data: rows()[0] ?? { id: "run-1" }, error: null }),
      then: (ok: (r: { data: Row[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(ok),
    };
    return q;
  }
  return { from: query } as unknown as SupabaseClient;
}

function rule(id: string, triggerConfig: Record<string, unknown>): Row {
  return {
    id,
    organization_id: ORG,
    trigger_event: "lead.created",
    is_active: true,
    name: `Regra ${id.slice(-2)}`,
    conditions: [],
    actions: [{ type: "call_webhook", config: { url: "https://exemplo.test/hook" } }],
    trigger_config: triggerConfig,
  };
}

function world(sourceMetadata: Record<string, unknown>): SupabaseClient {
  return databaseFake({
    crm_leads: [
      { id: LEAD, organization_id: ORG, contact_id: null, source_metadata: sourceMetadata },
    ],
    automation_rules: [
      rule(RULE_A, { webhook_source_id: SOURCE_A }),
      rule(RULE_B, { webhook_source_id: SOURCE_B }),
      rule(RULE_GENERAL, {}),
    ],
  });
}

function newDeal(): EventRow {
  return {
    id: "evt-1",
    organization_id: ORG,
    event_type: "lead.created",
    entity_kind: "crm_lead",
    entity_id: LEAD,
    payload: { lead_id: LEAD },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

describe("new-deal rule restricted to one form source", () => {
  it("source A deals run source A and general rules, never source B's rule", async () => {
    rulesThatRan.length = 0;
    const r = await runAutomationForEvent(world({ webhook_source_id: SOURCE_A }), newDeal());
    expect(r.status).toBe("ok");
    expect([...rulesThatRan].sort()).toEqual([RULE_A, RULE_GENERAL].sort());
  });

  it("manually created deals without a source run only the general rule", async () => {
    rulesThatRan.length = 0;
    await runAutomationForEvent(world({}), newDeal());
    expect(rulesThatRan).toEqual([RULE_GENERAL]);
  });
});
