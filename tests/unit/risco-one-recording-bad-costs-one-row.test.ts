import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/v1/cron/risk-watcher/route";
import type { CalculatedState } from "@/lib/leads/risk-seed";
import { observeCrossings } from "@/lib/leads/risk-worker";

const ORG = "00000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-09-12T22:00:00Z");
const REFUSAL = 'new row for relation "crm_lead_risk_states" violates check constraint "crm_lead_risk_states_since_no_passado"';

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: "segredo", INTERNAL_SECRET: "" },
}));



const logged = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: logged }));

let states: CalculatedState[] = [];
vi.mock("@/lib/leads/risk-seed", () => ({
  calculateCurrentBuckets: async () => states,
}));

vi.mock("@/lib/leads/reactivation", () => ({
  proposeReactivation: async () => {
    throw new Error("travessia silenciosa não propõe reativação");
  },
  expireReactivations: async () => ({ vencidas: 0, itensDeCaixa: 0, falhasDeAtividade: 0 }),
}));

let refuseLead: string | null = null;
let recorded: string[] = [];

function adminDouble() {
  return {
    from(table: string) {
      if (table === "crm_leads") {
        return {
          select: () => ({ eq: async () => ({ data: [{ organization_id: ORG }], error: null }) }),
        };
      }
      if (table === "crm_lead_risk_states") {
        return {
          select: () => ({ eq: async () => ({ data: [], error: null }) }),
          upsert: async (row: { lead_id: string }) => {
            if (row.lead_id === refuseLead) return { error: { message: REFUSAL } };
            recorded.push(row.lead_id);
            return { error: null };
          },
        };
      }
      throw new Error(`tabela não modelada no dublê: ${table}`);
    },
  };
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminDouble() }));

function state(leadId: string): CalculatedState {
  return { leadId, contactId: null, bucket: "em_voo", since: NOW, coldHours: 72 };
}

function requestAuthorized(): Parameters<typeof GET>[0] {

  return { headers: new Headers({ authorization: "Bearer segredo" }) } as never;
}

beforeEach(() => {
  states = [state("lead-recusado"), state("lead-seguinte")];
  refuseLead = "lead-recusado";
  recorded = [];
  for (const f of Object.values(logged)) f.mockClear();
});

describe("Risk Watcher: A Refused Recording", () => {
  it("⛔ does not prevent recording of the next crossing", async () => {
    const r = await observeCrossings(adminDouble() as never, ORG, NOW);
    expect(recorded).toEqual(["lead-seguinte"]);
    expect(r.travessias).toBe(2);
    expect(r.silenciosas).toBe(1);
  });

  it("⛔ is COUNTED and recorded with the lead and reason", async () => {
    const r = await observeCrossings(adminDouble() as never, ORG, NOW);
    expect(r.falhasDeGravacao).toBe(1);
    expect(logged.error).toHaveBeenCalledWith(
      "risco.gravacao_falhou",
      expect.objectContaining({ organizationId: ORG, leadId: "lead-recusado", motivo: REFUSAL }),
    );
  });
});

describe("cron risk-watcher: the count reaches whoever reads the round", () => {
  it("⛔ the refusal appears in `gravacoes_falhas`, it does not disappear along with the org", async () => {
    const answer = await GET(requestAuthorized());
    expect(answer.status).toBe(200);
    const { data } = (await answer.json()) as { data: Record<string, number> };
    expect(data.organizations_com_erro).toBe(0);
    expect(data.gravacoes_falhas).toBe(1);
    expect(data.travessias).toBe(2);
    expect(logged.warn).toHaveBeenCalledWith(
      "[risk-watcher] travessias sem estado gravado",
      expect.objectContaining({ gravacoesFalhas: 1 }),
    );
  });

  it("CONTROL: round without refusal responds zero and does not warn", async () => {
    refuseLead = null;
    const answer = await GET(requestAuthorized());
    const { data } = (await answer.json()) as { data: Record<string, number> };
    expect(data.gravacoes_falhas).toBe(0);
    expect(recorded).toEqual(["lead-recusado", "lead-seguinte"]);
    expect(logged.warn).not.toHaveBeenCalledWith(
      "[risk-watcher] travessias sem estado gravado",
      expect.anything(),
    );
  });
});
