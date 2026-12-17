import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/customer-service/automation-source", () => ({
  originFromAutomationEvent: vi.fn(async () => null),
}));

import { createSupabaseAdminClient } from "@/lib/followup/engine";
import { getAction } from "@/lib/automation/actions";
import { runAutomationForEvent } from "@/lib/automation/engine";
import type { ActionCtx } from "@/lib/automation/types";
import type { EventRow } from "@/lib/event-log/dispatcher";
import type { SupabaseClient } from "@supabase/supabase-js";

const ORG = "org-1";
const LEAD = { id: "lead-1", organization_id: ORG, contact_id: "c-1", tags: [] as string[] };


function query(result: { data: unknown; error: null }) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit", "in", "neq"]) q[m] = () => q;
  q.maybeSingle = async () => result;
  q.then = (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok);
  return q;
}



function database() {
  const events: Array<Record<string, unknown>> = [];
  const rulesConsulted: string[] = [];
  const admin = {
    from(table: string) {
      if (table === "crm_leads") return query({ data: LEAD, error: null });
      if (table === "automation_rules") {
        rulesConsulted.push(table);
        return query({ data: [], error: null });
      }
      return query({ data: null, error: null });
    },
    async rpc(name: string, args: Record<string, unknown>) {
      if (name === "emit_event") {
        events.push(args);
        return { data: null, error: null };
      }
      if (name === "fn_lead_adicionar_etiquetas") {
        return { data: { tags: args.p_etiquetas, adicionadas: args.p_etiquetas }, error: null };
      }
      throw new Error(`banco de mentira: rpc desconhecida ${name}`);
    },
  };
  return { admin: admin as unknown as SupabaseClient, eventos: events, regrasConsultadas: rulesConsulted };
}


function row(args: Record<string, unknown>): EventRow {
  return {
    id: "ev-1",
    organization_id: ORG,
    event_type: String(args.p_event_type),
    entity_kind: String(args.p_entity_kind),
    entity_id: String(args.p_entity_id),
    payload: args.p_payload as Record<string, unknown>,
    metadata: args.p_metadata as Record<string, unknown>,
  } as unknown as EventRow;
}

describe("#3659 — tag applied by follow-up feeds tag rules", () => {
  it("⭐ edit_lead_tag node event does not load caused_by_rule and passes anti-loop", async () => {
    const { admin, eventos: events, regrasConsultadas: rulesConsulted } = database();
    await createSupabaseAdminClient(admin).editarTagDoLead!({
      organization_id: ORG,
      contact_id: "c-1",
      enrollment_id: "enr-1",
      config: { tags: ["nps-detrator"] } as never,
    });

    expect(events).toHaveLength(1);
    expect(events[0]!.p_event_type).toBe("lead.tag_added");
    expect(events[0]!.p_metadata).not.toHaveProperty("caused_by_rule");

    const r = await runAutomationForEvent(admin, row(events[0]!));
    expect(r.detail).not.toBe("caused_by_rule");
    expect(r.detail).toBe("no_rules");
    expect(rulesConsulted).toHaveLength(1);
  });

  it("control: the same add_tag called by a RULE is still blocked by the anti-loop", async () => {
    const { admin, eventos: events, regrasConsultadas: rulesConsulted } = database();
    await getAction("add_tag")!.execute(
      {
        admin,
        organizationId: ORG,
        ruleId: "regra-1",
        ruleName: "regra-1",
        event: { id: "ev-0" } as EventRow,
        requestId: "ev-0",
        context: { lead: { ...LEAD } },
      } as ActionCtx,
      { tags: ["nps-detrator"] },
    );

    expect(events[0]!.p_metadata).toEqual({ caused_by_rule: "regra-1" });
    const r = await runAutomationForEvent(admin, row(events[0]!));
    expect(r).toMatchObject({ status: "skipped", detail: "caused_by_rule" });
    expect(rulesConsulted).toHaveLength(0);
  });
});
