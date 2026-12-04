import { beforeEach, describe, expect, it, vi } from "vitest";

const inserts = vi.hoisted(() => [] as Array<{ tabela: string; linha: Record<string, unknown> }>);
const stopped = vi.hoisted(() => ({ n: 0 as number | undefined }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {

      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: table === "organizations" ? { locale: "pt-BR" } : null, error: null }),
        insert: async (row: Record<string, unknown>) => {
          inserts.push({ tabela: table, linha: row });
          return { error: null };
        },
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/followup/agent-followup-gate", () => ({ createSupabaseFollowupGateDb: () => ({}) }));
const summary = () => ({
  matched: true,
  pointers_armados: 1,
  pointers_barrados_pelo_gate: 0,
  enrolled: 0,
  skipped_existing: 0,
  sem_contato: 0,
  vindos_de_planilha: 0,
  parados_no_assistido: stopped.n,
});
vi.mock("@/lib/followup/gatilho-etapa", () => ({
  EVENTO_DE_ETAPA: "lead.stage_changed",
  aplicaGatilhoDeEtapa: async () => summary(),
  createSupabaseGatilhoEtapaDb: () => ({}),
}));
vi.mock("@/lib/followup/gatilho-lead", () => ({
  EVENTO_DE_LEAD_CRIADO: "lead.created",
  aplicaGatilhoDeLead: async () => summary(),
  createSupabaseGatilhoLeadDb: () => ({}),
}));

import { followupGatilhoEtapaHandler } from "@/lib/followup/gatilho-etapa.handler";
import { followupGatilhoLeadHandler } from "@/lib/followup/gatilho-lead.handler";
import type { EventRow } from "@/lib/event-log/dispatcher";

const LEAD = "44444444-4444-4444-8444-444444444444";
const row = (event_type: string): EventRow => ({
  id: "evt-1",
  organization_id: "11111111-1111-4111-8111-111111111111",
  event_type,
  entity_kind: "crm_lead",
  entity_id: LEAD,
  payload: {},
  metadata: { actor_operation_mode: "assisted" },
  consumed_by: [],
  attempts: 0,
});

beforeEach(() => {
  inserts.length = 0;
});

describe.each([
  ["etapa", followupGatilhoEtapaHandler, "lead.stage_changed"],
  ["negócio novo", followupGatilhoLeadHandler, "lead.created"],
] as const)("follow-up trigger by %s", (name, handler, type) => {
  it("sequence stopped in the watched opens the notice in the Central, pointing out the business", async () => {
    stopped.n = 1;
    const r = await handler.handle(row(type));

    expect(r.status).toBe("skipped");
    expect(r.detail).toContain("parado_no_assistido=1");
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      tabela: "agent_inbox_items",
      linha: { kind: "other", severity: "warn", ref_kind: "lead", ref_id: LEAD },
    });
  });

  it("CONTROL: nothing stopped, no warning", async () => {
    stopped.n = undefined;
    await handler.handle(row(type));

    expect(inserts).toEqual([]);
  });
});
