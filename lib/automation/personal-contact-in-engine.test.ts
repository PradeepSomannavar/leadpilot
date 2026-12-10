// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { registerAction } from "@/lib/automation/actions";
import { runAutomationForEvent } from "@/lib/automation/engine";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "66666666-6666-4666-8666-666666666666";
const RULE = "77777777-7777-4777-8777-777777777701";

const calls: unknown[] = [];
registerAction({
  type: "call_webhook",
  async execute(ctx) {
    calls.push(ctx.context.contact);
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

function birthday(): EventRow {
  return {
    id: "evt-1",
    organization_id: ORG,
    event_type: "contact.birthday",
    entity_kind: "contact",
    entity_id: CONTACT,
    payload: { local_date: "2026-10-06" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

function world(isPersonal: boolean): SupabaseClient {
  return databaseFake({
    contacts: [{ id: CONTACT, organization_id: ORG, name: "Mãe", is_personal: isPersonal }],
    automation_rules: [
      {
        id: RULE,
        organization_id: ORG,
        trigger_event: "contact.birthday",
        is_active: true,
        name: "Parabéns por webhook",
        conditions: [],
        actions: [{ type: "call_webhook", config: { url: "https://exemplo.test/hook" } }],
      },
    ],
  });
}

describe("automation engine × personal contact through event entity", () => {
  it("control: an ordinary contact's birthday reaches the action", async () => {
    calls.length = 0;
    const r = await runAutomationForEvent(world(false), birthday());
    expect(r.status).toBe("ok");
    expect(calls).toHaveLength(1);
  });

  it("personal contact birthday: skipped/contato_pessoal and no action", async () => {
    calls.length = 0;
    const r = await runAutomationForEvent(world(true), birthday());
    expect(r).toMatchObject({ status: "skipped", detail: "contato_pessoal" });
    expect(calls).toHaveLength(0);
  });
});
