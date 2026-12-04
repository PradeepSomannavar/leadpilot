import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { carregaRadarDeRisco } from "@/lib/leads/radar-de-risco";

vi.mock("@/lib/agenda/protecao-followup", () => ({
  calendarProtectionSupabase: async () => new Map(),
}));

const ORG = "org-1";
const NOW = new Date("2026-09-15T12:00:00.000Z");
const AGO_VERY = "2026-08-01T12:00:00.000Z";

type Row = Record<string, unknown>;

function databaseFalse(tables: Record<string, Row[]>): SupabaseClient {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const chain = {
      select: () => chain,
      eq: (col: string, val: unknown) => ((rows = rows.filter((l) => l[col] === val)), chain),
      is: (col: string, val: unknown) => ((rows = rows.filter((l) => (l[col] ?? null) === val)), chain),
      in: (col: string, vals: unknown[]) => ((rows = rows.filter((l) => vals.includes(l[col]))), chain),
      gt: (col: string, val: unknown) =>
        ((rows = rows.filter((l) => String(l[col] ?? "") > String(val))), chain),
      not: (col: string, op: string, list: string) => {
        if (op !== "in") throw new Error(`operador não suportado no dublê: ${op}`);
        const vals = list.replace(/^\(|\)$/g, "").split(",");
        rows = rows.filter((l) => !vals.includes(String(l[col])));
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (response: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(response),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}


function database(contact: { id: string; name: string | null; display_name: string | null }) {
  const perfil = { name: contact.name, display_name: contact.display_name };
  return databaseFalse({
    crm_pipelines: [{ id: "funil-ativo", organization_id: ORG, is_archived: false }],
    crm_leads: [
      {
        id: "lead-frio", organization_id: ORG, status: "open", title: "Negócio parado",
        pipeline_id: "funil-ativo", contact_id: contact.id, owner_user_id: null, owner_kind: null,
        owner_agent_id: null, stage_id: null, last_activity_at: AGO_VERY, created_at: AGO_VERY,
      },
    ],
    contacts: [{ id: contact.id, organization_id: ORG, ...perfil }],
    demandas: [
      {
        id: "demanda-parada", organization_id: ORG, lead_id: "lead-frio", contact_id: contact.id,
        aberta_em: AGO_VERY, origem: "whatsapp", fechada_em: null, proximo_passo: null,
        contacts: perfil,
      },
    ],
  });
}

const KAIO = { id: "c1", name: "Kaio Gomes", display_name: "🌸 Kaio" };

describe("the risk radar calls the contact by the chosen name", () => {
  it("in the cold lead pool, the name on the listing beats the name on the WhatsApp profile", async () => {
    const radar = await carregaRadarDeRisco(database(KAIO), { organizationId: ORG, now: NOW });
    expect(radar.items.map((l) => l.contact_name)).toEqual(["Kaio Gomes"]);
  });

  it("in 'no next step', the name of the record beats that of the WhatsApp profile", async () => {


    const radar = await carregaRadarDeRisco(database(KAIO), { organizationId: ORG, now: NOW });
    expect(radar.sem_proximo_passo.map((d) => d.contact_name)).toEqual(["Kaio Gomes"]);
  });

  it("technical identifier does not become a person's name in either of the two readings", async () => {
    const residuo = { id: "c2", name: null, display_name: "Contato 543134@lid" };
    const radar = await carregaRadarDeRisco(database(residuo), { organizationId: ORG, now: NOW });
    expect(radar.items.map((l) => l.contact_name)).toEqual([null]);
    expect(radar.sem_proximo_passo.map((d) => d.contact_name)).toEqual([null]);
  });

  it("without a name on the file, the name on the WhatsApp profile appears — it doesn’t disappear", async () => {


    const onlyPerfil = { id: "c3", name: null, display_name: "Kaio" };
    const radar = await carregaRadarDeRisco(database(onlyPerfil), { organizationId: ORG, now: NOW });
    expect(radar.items.map((l) => l.contact_name)).toEqual(["Kaio"]);
    expect(radar.sem_proximo_passo.map((d) => d.contact_name)).toEqual(["Kaio"]);
  });
});
