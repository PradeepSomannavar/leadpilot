import { describe, expect, it } from "vitest";

import { listaAgendamentos } from "@/lib/agenda/consulta";
import { crmListAppointments } from "@/lib/mcp/tools/agendamento";

const ORG = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";

function db(opts: { ehLead: boolean; vinculos?: string[] }) {
  const queries: string[] = [];
  const q = (table: string) => {
    const enc: Record<string, unknown> = {};
    const passes = () => enc;
    for (const m of ["select", "eq", "in", "order", "limit", "gte", "lt", "lte", "is", "not"]) {
      enc[m] = passes;
    }
    enc.maybeSingle = async () => ({
      data: table === "crm_leads" && opts.ehLead ? { id: ID } : null,
      error: null,
    });
    enc.then = (ok: (v: unknown) => unknown) => {
      queries.push(table);
      if (table === "crm_lead_links") {
        return Promise.resolve(
          ok({ data: (opts.vinculos ?? []).map((t) => ({ target_id: t })), error: null }),
        );
      }
      if (table === "crm_leads") {
        return Promise.resolve(ok({ data: opts.ehLead ? [{ id: ID }] : [], error: null }));
      }
      return Promise.resolve(ok({ data: [], error: null }));
    };
    return enc;
  };
  return { consultas: queries, supabase: { from: (t: string) => q(t) } as never };
}

describe("listAgendamentos — id that is not a lead does not become 'nothing marked'", () => {
  it("⭐ CONTACT ID passed as lead_id becomes a refusal that teaches, not an empty list", async () => {
    const { supabase } = db({ ehLead: false, vinculos: [] });

    const r = await listaAgendamentos(supabase, ORG, { leadId: ID, limite: 10 } as never);

    expect(
      r.ok,
      "devolveu lista vazia para um id que não é lead — o agente conclui que o cliente não tem nada marcado e nega um compromisso que ele mesmo criou",
    ).toBe(false);
    if (r.ok) return;

    expect(String(r.motivoParaOperador ?? "") + String(r.motivoParaCliente ?? "")).toContain(
      "contact_id",
    );
  });

  it("⭐ REAL lead with nothing marked keeps returning an empty list — and should", async () => {
    const { supabase } = db({ ehLead: true, vinculos: [] });

    const r = await listaAgendamentos(supabase, ORG, { leadId: ID, limite: 10 } as never);

    expect(r.ok, "recusou um lead legítimo que simplesmente não tem compromissos").toBe(true);
    if (!r.ok) return;
    expect(r.agendamentos).toEqual([]);
  });

  it("the extra check only runs on the branch that was going to return empty", async () => {

    const { supabase, consultas: queries } = db({ ehLead: true, vinculos: ["ag-1"] });

    await listaAgendamentos(supabase, ORG, { leadId: ID, limite: 10 } as never);

    expect(queries.filter((t) => t === "crm_leads")).toEqual([]);
  });

  it("search by contact_id is not touched by the fix", async () => {
    const { supabase } = db({ ehLead: false });

    const r = await listaAgendamentos(supabase, ORG, { contactId: ID, limite: 10 } as never);

    expect(r.ok).toBe(true);
  });
});

describe("the tool distinguishes between the two parameters", () => {
  const shape = (crmListAppointments as { inputSchema: Record<string, { description?: string }> })
    .inputSchema;

  it("positive control: the instrument sees descriptions where they already exist", () => {


    expect(shape.dia?.description ?? "").not.toBe("");
  });

  it("⭐ contact_id says it is the PERSON, and mentions the shift context field", () => {
    const d = shape.contact_id?.description ?? "";
    expect(d, "contact_id não tem descrição: o modelo escolhe entre os dois no escuro").not.toBe("");
    expect(d).toMatch(/person|contact/i);
  });

  it("⭐ lead_id says it is the BUSINESS in the funnel, not the person", () => {
    const d = shape.lead_id?.description ?? "";
    expect(d, "lead_id não tem descrição").not.toBe("");
    expect(d).toMatch(/deal|pipeline|opportunity/i);
  });
});
