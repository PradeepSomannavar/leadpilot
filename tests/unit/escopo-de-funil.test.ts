import { describe, expect, it } from "vitest";

import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import {
  ALVO_DE_FUNIL,
  podeChamarFerramenta,
  podeOperarNoFunil,
  recusaParaOModelo,
} from "@/lib/leads/escopo-de-funil";

const PIPELINE = "aaaaaaaa-0000-4000-8000-000000000001";
const PIPELINE_B = "bbbbbbbb-0000-4000-8000-000000000002";


const resolveFixed = (p: string | null) => async () => p;

describe("the decision", () => {
  it("EMPTY scope refuses — and the reason is 'no one configured it', not 'it's not yours'", () => {
    const v = podeOperarNoFunil([], PIPELINE);
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("escopo_vazio");
  });

  it("null and undefined are also empty — the clone without the column is born closed", () => {


    expect(podeOperarNoFunil(null, PIPELINE).permitido).toBe(false);
    expect(podeOperarNoFunil(undefined, PIPELINE).permitido).toBe(false);
  });

  it("marked funnel passes; outside funnel is refused WITH the id", () => {
    expect(podeOperarNoFunil([PIPELINE], PIPELINE).permitido).toBe(true);
    const v = podeOperarNoFunil([PIPELINE], PIPELINE_B);
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("funil_fora_do_escopo");

    expect(v).toHaveProperty("pipelineId", PIPELINE_B);
  });

  it("tagging MULTIPLE funnels works — the org has more than one team", () => {
    expect(podeOperarNoFunil([PIPELINE, PIPELINE_B], PIPELINE_B).permitido).toBe(true);
  });
});

describe("the tool call", () => {
  const base = { escopo: [PIPELINE], ehEscrita: true, resolvePipelineDoLead: resolveFixed(PIPELINE_B) };

  it("READING is not scoped — and the consequence is declared", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_list_leads",
      argumentos: {},
      ehEscrita: false,
    });
    expect(v.permitido).toBe(true);
  });

  it("`crm_create_lead` uses the funnel that came IN THE ARGUMENT", async () => {
    const inside = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_create_lead",
      argumentos: { pipeline_id: PIPELINE },
    });
    expect(inside.permitido).toBe(true);

    const out = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_create_lead",
      argumentos: { pipeline_id: PIPELINE_B },
    });
    expect(out.permitido, "criar card no funil de outro time").toBe(false);
  });

  it("`crm_move_lead_stage` solves the funnel BY LEAD", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_move_lead_stage",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000001" },
      resolvePipelineDoLead: resolveFixed(PIPELINE_B),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("funil_fora_do_escopo");
  });

  it("`crm_close_demand` is scoped — terminating is the MOST damaging write", async () => {


    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_close_demand",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000002" },
      resolvePipelineDoLead: resolveFixed(PIPELINE_B),
    });
    expect(v.permitido).toBe(false);
  });

  it("`crm_manage_tags` is only scoped when the target is a lead", async () => {
    const conversation = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_manage_tags",
      argumentos: { target_kind: "conversation", target_id: "x" },
    });
    expect(conversation.permitido, "taguear conversa não tem funil").toBe(true);

    const lead = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_manage_tags",
      argumentos: { target_kind: "lead", target_id: "1eadaaaa-0000-4000-8000-000000000003" },
      resolvePipelineDoLead: resolveFixed(PIPELINE_B),
    });
    expect(lead.permitido, "marcar o card do outro time é escrita no funil dele").toBe(false);
  });

  it("sending a message is NOT scoped by funnel — chatting is not touching a card", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_send_whatsapp_message",
      argumentos: {},
    });
    expect(v.permitido).toBe(true);
  });

  it("ERROR when resolving the funnel becomes `indisponivel`, NEVER 'out of scope'", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_move_lead_stage",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000004" },
      resolvePipelineDoLead: async () => {
        throw new Error("timeout no banco");
      },
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("indisponivel");
  });

  it("lead that does not exist is also `indisponivel` — the person who responds 404 is the handler", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_move_lead_stage",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000005" },
      resolvePipelineDoLead: resolveFixed(null),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("indisponivel");
  });

  it("UNCLASSIFIED writing is refused — emptiness", async () => {


    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_ferramenta_que_alguem_criou_ontem",
      argumentos: {},
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("ferramenta_nao_classificada");
  });

  it("`funil_vem_do_lead` WITHOUT `lead_id` PASSES — decision, not forgetfulness", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_schedule_followup",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000001" },
    });
    expect(v.permitido).toBe(true);
  });

  it("`funil_vem_do_contato` WITH an open business there is no real scope", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_book_appointment",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000001" },
      resolveLeadDoContato: async () => ({ tipo: "lead", leadId: "1ead-x" }),
      resolvePipelineDoLead: resolveFixed(PIPELINE_B),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("funil_fora_do_escopo");
  });

  it("contact WITHOUT an open business RELEASES — and it is a decision, not a fall-through", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_book_appointment",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000002" },
      resolveLeadDoContato: async () => ({ tipo: "sem_lead" }),
    });
    expect(v.permitido).toBe(true);
  });

  it("contact with SEVERAL open businesses refuses — and the reason says how many", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_book_appointment",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000003" },
      resolveLeadDoContato: async () => ({ tipo: "ambiguo", quantos: 2 }),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("indisponivel");
    if (v.motivo !== "indisponivel") return;
    expect(v.detalhe).toMatch(/contact with 2 open deals:/);
  });

  it("⚠️ WITHOUT the resolver, REFUSE — missing dependency does not become release", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_book_appointment",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000004" },
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("indisponivel");
    if (v.motivo !== "indisponivel") return;
    expect(v.detalhe).toMatch(/resolvedor de contato ausente/);
  });

  it("...and WITH `lead_id` out of scope it refuses — the gate does not pass everything", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_schedule_followup",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000003" },
      resolvePipelineDoLead: resolveFixed(PIPELINE_B),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("funil_fora_do_escopo");
  });
});

describe("what the model reads", () => {
  it("the two refusals say DIFFERENT things", () => {
    const empty = recusaParaOModelo(podeOperarNoFunil([], PIPELINE));
    const out = recusaParaOModelo(podeOperarNoFunil([PIPELINE], PIPELINE_B));
    expect(empty).not.toBe(out);

    expect(empty).toMatch(/Don't try another way — whoever looks after the system needs to enable it in the settings\./i);

    expect(out).toMatch(/this deal is in a pipeline outside your remit\./i);
  });

  it("no refusal leaks column or table name", () => {


    for (const v of [
      podeOperarNoFunil([], PIPELINE),
      podeOperarNoFunil([PIPELINE], PIPELINE_B),
      { permitido: false as const, motivo: "indisponivel" as const },
    ]) {
      const txt = recusaParaOModelo(v) ?? "";
      expect(txt).not.toMatch(/pipeline_id|crm_leads|uuid|escopo_vazio|null/i);
    }
  });

  it("allowed does not generate any text", () => {
    expect(recusaParaOModelo({ permitido: true })).toBeNull();
  });
});

describe("VACUITY — no writing escapes the table", () => {
  it("every writing tool in the catalog is classified", () => {
    const writes = TOOL_CATALOG.filter((t) => t.category === "write").map((t) => t.name);
    const withoutClassification = writes.filter((n) => ALVO_DE_FUNIL[n] === undefined).sort();

    expect(
      withoutClassification,
      `\nEstas escritas não dizem onde está o funil delas — classifique em ALVO_DE_FUNIL:\n${withoutClassification.join("\n")}\n`,
    ).toEqual([]);
  });

  it("the catalog HAS writings — positive control of the above case", () => {
    const writes = TOOL_CATALOG.filter((t) => t.category === "write");
    expect(writes.length, "esperava ferramentas de escrita no catálogo").toBeGreaterThan(10);
  });

  it("the table does not classify tools that no longer exist", () => {


    const names = new Set(allTools.map((t) => t.name));
    const orfas = Object.keys(ALVO_DE_FUNIL).filter((n) => !names.has(n));
    expect(orfas, `entradas de ALVO_DE_FUNIL sem ferramenta correspondente: ${orfas.join(", ")}`).toEqual(
      [],
    );
  });
});
