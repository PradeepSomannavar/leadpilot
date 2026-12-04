import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { carregaRadarDeRisco } from "@/lib/leads/radar-de-risco";


const SCAN_CAP = 500;

vi.mock("@/lib/agenda/protecao-followup", () => ({
  calendarProtectionSupabase: async () => new Map(),
}));

const ORG = "org-1";
const NOW = new Date("2026-09-15T12:00:00.000Z");
const AGO_VERY = "2026-08-01T12:00:00.000Z";

type Row = Record<string, unknown>;


interface CallIn {
  tabela: string;
  coluna: string;
  quantos: number;
}

function databaseFalse(tables: Record<string, Row[]>, record: CallIn[] = []): SupabaseClient {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const chain = {
      select: () => chain,
      eq: (col: string, val: unknown) => ((rows = rows.filter((l) => l[col] === val)), chain),
      is: (col: string, val: unknown) => ((rows = rows.filter((l) => (l[col] ?? null) === val)), chain),
      in: (col: string, vals: unknown[]) => {
        record.push({ tabela: table, coluna: col, quantos: vals.length });
        rows = rows.filter((l) => vals.includes(l[col]));
        return chain;
      },
      not: (col: string, op: string, list: string) => {
        if (op !== "in") throw new Error(`operador não suportado no dublê: ${op}`);
        const vals = list.replace(/^\(|\)$/g, "").split(",");
        rows = rows.filter((l) => !vals.includes(String(l[col])));
        return chain;
      },
      order: () => chain,
      limit: (n: number) => ((rows = rows.slice(0, n)), chain),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (response: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(response),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

function database() {
  return databaseFalse({
    crm_pipelines: [
      { id: "funil-ativo", organization_id: ORG, is_archived: false },
      { id: "funil-arquivado", organization_id: ORG, is_archived: true },
    ],
    crm_leads: [
      {
        id: "lead-ativo", organization_id: ORG, status: "open", title: "Active", pipeline_id: "funil-ativo",
        contact_id: null, owner_user_id: null, owner_kind: null, owner_agent_id: null, stage_id: null,
        last_activity_at: AGO_VERY, created_at: AGO_VERY,
      },
      {
        id: "lead-arquivado", organization_id: ORG, status: "open", title: "Archived", pipeline_id: "funil-arquivado",
        contact_id: null, owner_user_id: null, owner_kind: null, owner_agent_id: null, stage_id: null,
        last_activity_at: AGO_VERY, created_at: AGO_VERY,
      },
    ],
    demandas: [
      { id: "demanda-ativa", organization_id: ORG, lead_id: "lead-ativo", contact_id: "c-1", aberta_em: AGO_VERY, origem: "x", fechada_em: null, proximo_passo: null },
      { id: "demanda-arquivada", organization_id: ORG, lead_id: "lead-arquivado", contact_id: "c-2", aberta_em: AGO_VERY, origem: "x", fechada_em: null, proximo_passo: null },
    ],
  });
}

describe("risk radar and archived funnel", () => {
  it("Archived funnel lead does not appear on radar", async () => {
    const radar = await carregaRadarDeRisco(database(), { organizationId: ORG, now: NOW });
    expect(radar.items.map((l) => l.id)).toEqual(["lead-ativo"]);
  });

  it("demand linked to archived funnel lead does not appear in 'no next step'", async () => {
    const radar = await carregaRadarDeRisco(database(), { organizationId: ORG, now: NOW });
    expect(radar.sem_proximo_passo.map((d) => d.id)).toEqual(["demanda-ativa"]);
  });

  it("the cut of leads lives in the CONSULTATION: archived does not occupy a space in the 500 window", async () => {
    const archivedInMass = Array.from({ length: SCAN_CAP }, (_, i) => ({
      id: `arq-${i}`, organization_id: ORG, status: "open", title: `Arquivado ${i}`,
      pipeline_id: "funil-arquivado", contact_id: null, owner_user_id: null, owner_kind: null,
      owner_agent_id: null, stage_id: null, last_activity_at: AGO_VERY, created_at: AGO_VERY,
    }));
    const db = databaseFalse({
      crm_pipelines: [
        { id: "funil-ativo", organization_id: ORG, is_archived: false },
        { id: "funil-arquivado", organization_id: ORG, is_archived: true },
      ],


      crm_leads: [
        ...archivedInMass,
        {
          id: "lead-ativo", organization_id: ORG, status: "open", title: "Active",
          pipeline_id: "funil-ativo", contact_id: null, owner_user_id: null, owner_kind: null,
          owner_agent_id: null, stage_id: null, last_activity_at: AGO_VERY, created_at: AGO_VERY,
        },
      ],
      demandas: [],
    });
    const radar = await carregaRadarDeRisco(db, { organizationId: ORG, now: NOW });
    expect(radar.items.map((l) => l.id)).toContain("lead-ativo");
  });

  it("the list of demand IDs travels in batches, not in a single URL", async () => {
    const howmany = 250;
    const leadsArchived = Array.from({ length: howmany }, (_, i) => ({
      id: `arq-${i}`, organization_id: ORG, status: "open", title: `Arquivado ${i}`,
      pipeline_id: "funil-arquivado", contact_id: null, owner_user_id: null, owner_kind: null,
      owner_agent_id: null, stage_id: null, last_activity_at: AGO_VERY, created_at: AGO_VERY,
    }));
    const record: CallIn[] = [];
    const db = databaseFalse(
      {
        crm_pipelines: [
          { id: "funil-ativo", organization_id: ORG, is_archived: false },
          { id: "funil-arquivado", organization_id: ORG, is_archived: true },
        ],
        crm_leads: [
          ...leadsArchived,
          {
            id: "lead-ativo", organization_id: ORG, status: "open", title: "Active",
            pipeline_id: "funil-ativo", contact_id: null, owner_user_id: null, owner_kind: null,
            owner_agent_id: null, stage_id: null, last_activity_at: AGO_VERY, created_at: AGO_VERY,
          },
        ],
        demandas: [
          ...leadsArchived.map((l, i) => ({
            id: `d-arq-${i}`, organization_id: ORG, lead_id: l.id, contact_id: null,
            aberta_em: AGO_VERY, origem: "x", fechada_em: null, proximo_passo: null,
          })),
          { id: "demanda-ativa", organization_id: ORG, lead_id: "lead-ativo", contact_id: null, aberta_em: AGO_VERY, origem: "x", fechada_em: null, proximo_passo: null },
        ],
      },
      record,
    );
    const radar = await carregaRadarDeRisco(db, { organizationId: ORG, now: NOW });


    expect(radar.sem_proximo_passo.map((d) => d.id)).toEqual(["demanda-ativa"]);

    const byBatch = record.filter((c) => c.tabela === "crm_leads" && c.coluna === "id");


    expect(byBatch.length).toBeGreaterThan(1);


    expect(byBatch.reduce((sum, c) => sum + c.quantos, 0)).toBe(howmany + 1);
    for (const c of byBatch) expect(c.quantos).toBeLessThanOrEqual(100);
  });
});
