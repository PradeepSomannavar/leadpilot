import { describe, expect, it } from "vitest";

import { listaAgendamentos } from "@/lib/agenda/consulta";
import { crmListAppointments } from "@/lib/mcp/tools/agendamento";

const ORG = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";

function db(opts: { ehLead: boolean; vinculos?: string[] }) {
  const consultas: string[] = [];
  const q = (tabela: string) => {
    const enc: Record<string, unknown> = {};
    const passa = () => enc;
    for (const m of ["select", "eq", "in", "order", "limit", "gte", "lt", "lte", "is", "not"]) {
      enc[m] = passa;
    }
    enc.maybeSingle = async () => ({
      data: tabela === "crm_leads" && opts.ehLead ? { id: ID } : null,
      error: null,
    });
    enc.then = (ok: (v: unknown) => unknown) => {
      consultas.push(tabela);
      if (tabela === "crm_lead_links") {
        return Promise.resolve(
          ok({ data: (opts.vinculos ?? []).map((t) => ({ target_id: t })), error: null }),
        );
      }
      if (tabela === "crm_leads") {
        return Promise.resolve(ok({ data: opts.ehLead ? [{ id: ID }] : [], error: null }));
      }
      return Promise.resolve(ok({ data: [], error: null }));
    };
    return enc;
  };
  return { consultas, supabase: { from: (t: string) => q(t) } as never };
}

describe("listaAgendamentos — id que não é lead não vira 'nada marcado'", () => {
  it("⭐ id de CONTATO passado como lead_id vira recusa que ensina, não lista vazia", async () => {
    const { supabase } = db({ ehLead: false, vinculos: [] });

    const r = await listaAgendamentos(supabase, ORG, { leadId: ID, limite: 10 } as never);

    expect(
      r.ok,
      "devolveu lista vazia para um id que não é lead — o agente conclui que o cliente não tem nada marcado e nega um compromisso que ele mesmo criou",
    ).toBe(false);
    if (r.ok) return;
    // A recusa tem de NOMEAR o caminho certo: sem isso o modelo repete o erro.
    expect(String(r.motivoParaOperador ?? "") + String(r.motivoParaCliente ?? "")).toContain(
      "contact_id",
    );
  });

  it("⭐ lead REAL sem nada marcado continua devolvendo lista vazia — e deve", async () => {
    const { supabase } = db({ ehLead: true, vinculos: [] });

    const r = await listaAgendamentos(supabase, ORG, { leadId: ID, limite: 10 } as never);

    expect(r.ok, "recusou um lead legítimo que simplesmente não tem compromissos").toBe(true);
    if (!r.ok) return;
    expect(r.agendamentos).toEqual([]);
  });

  it("a checagem extra só roda no ramo que ia devolver vazio", async () => {
    // Custo: nenhum lead com vínculos paga a consulta a mais.
    const { supabase, consultas } = db({ ehLead: true, vinculos: ["ag-1"] });

    await listaAgendamentos(supabase, ORG, { leadId: ID, limite: 10 } as never);

    expect(consultas.filter((t) => t === "crm_leads")).toEqual([]);
  });

  it("busca por contact_id não é tocada pelo conserto", async () => {
    const { supabase } = db({ ehLead: false });

    const r = await listaAgendamentos(supabase, ORG, { contactId: ID, limite: 10 } as never);

    expect(r.ok).toBe(true);
  });
});

describe("a ferramenta distingue os dois parâmetros", () => {
  const shape = (crmListAppointments as { inputSchema: Record<string, { description?: string }> })
    .inputSchema;

  it("controle positivo: o instrumento enxerga descrições onde elas já existem", () => {
    // `dia` já tinha `.describe()`. Sem esta cerca, um recorte que parasse de
    // ler as descrições faria as asserções abaixo passarem por vacuidade.
    expect(shape.dia?.description ?? "").not.toBe("");
  });

  it("⭐ contact_id diz que é a PESSOA, e cita o campo do contexto do turno", () => {
    const d = shape.contact_id?.description ?? "";
    expect(d, "contact_id não tem descrição: o modelo escolhe entre os dois no escuro").not.toBe("");
    expect(d).toMatch(/person|contact/i);
  });

  it("⭐ lead_id diz que é o NEGÓCIO do funil, não a pessoa", () => {
    const d = shape.lead_id?.description ?? "";
    expect(d, "lead_id não tem descrição").not.toBe("");
    expect(d).toMatch(/deal|pipeline|opportunity/i);
  });
});
