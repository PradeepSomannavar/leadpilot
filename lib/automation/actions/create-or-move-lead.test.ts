import { describe, expect, it, vi } from "vitest";

const originRpc = vi.hoisted(() => vi.fn(async (_fn: string, _args: unknown) => ({ data: null, error: null })));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: originRpc }) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { getAction } from "@/lib/automation/actions";


import "@/lib/automation/actions/create-or-move-lead";
import type { ActionCtx } from "@/lib/automation/types";
import { ORG_ID, PIPE, stage, pipelineRow, makeDb, deal, type StageRow } from "@/tests/helpers/stages-db-double";

const ORIGIN_STAGE = stage({ id: "novo", name: "Novo lead — Formulário", position: 1000 });
const DESTINATION_STAGE = stage({ id: "triagem", name: "Triagem e classificação", position: 2000 });

function ctxWithLead(customFields: Record<string, unknown>, admin: ActionCtx["admin"]): ActionCtx {
  return {
    admin,
    organizationId: ORG_ID,
    ruleId: "rule-1",
    ruleName: "SDR IA — Respondi Imobiliário — 1º contato",
    event: {} as ActionCtx["event"],
    requestId: "req-1",
    context: {
      lead: {
        id: "lead-1",
        pipeline_id: PIPE,
        custom_fields: customFields,
      },
    },
  };
}

function ctxWithContact(customFields: Record<string, unknown> | undefined): ActionCtx["context"] {
  return {
    contact: { id: "contato-1", name: "Fulano", custom_fields: customFields },
  };
}

describe("create_or_move_lead — scoring/classification never blocks ROUTING (move)", () => {
  const CLASSIFICATIONS: Array<[string, Record<string, unknown>]> = [
    ["classe A", { classificacao_inicial_classe: "A", classificacao_inicial_percentual: 92 }],
    ["classe B", { classificacao_inicial_classe: "B", classificacao_inicial_percentual: 55 }],
    ["classe C", { classificacao_inicial_classe: "C", classificacao_inicial_percentual: 20 }],
    ["classe D (piso do score)", { classificacao_inicial_classe: "D", classificacao_inicial_percentual: 0 }],
    ["nao_avaliado (sem respondi_score)", { classificacao_inicial_classe: "nao_avaliado", classificacao_inicial_percentual: null }],
    [
      "revisao_humana / incoerencia_investimento",
      { classificacao_inicial_status: "revisao_humana", classificacao_inicial_motivo: "incoerencia_investimento" },
    ],
    [
      "revisao_humana / spam_suspeito",
      { classificacao_inicial_status: "revisao_humana", classificacao_inicial_motivo: "spam_suspeito" },
    ],
    ["sem classificação nenhuma (custom_fields vazio)", {}],
  ];

  it.each(CLASSIFICATIONS)("%s → moves normally, status success", async (_name, customFields) => {
    const db = makeDb({ contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [pipelineRow({ id: PIPE, name: "funil comercial imobiliário" })],
      stages: [ORIGIN_STAGE, DESTINATION_STAGE],
      leads: [deal("lead-1", "novo")],
    });
    const action = getAction("create_or_move_lead");
    expect(action).toBeDefined();

    const result = await action!.execute(
      ctxWithLead(customFields, db.client as unknown as ActionCtx["admin"]),
      { pipeline_id: PIPE, stage_id: "triagem" },
    );

    expect(result).toEqual({ type: "create_or_move_lead", status: "success", detail: { moved: "lead-1" } });
    expect(db.tabelas.crm_leads.find((l) => l.id === "lead-1")?.stage_id).toBe("triagem");
  });
});

const PROPOSAL_STAGE_UUID = "77777777-7777-4777-8777-777777777777";

describe("create_or_move_lead — required-field validation reaches this path (#1536)", () => {
  it("destination stage with an empty required field: the action fails and the lead stays at the source", async () => {
    const db = makeDb({
      contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [
        pipelineRow({
          id: PIPE,
          name: "funil comercial imobiliário",
          settings: {
            fields: [
              {
                key: "concorrente",
                label: "Concorrente",
                type: "text",
                obrigatorio_em: { etapas: [PROPOSAL_STAGE_UUID] },
              },
            ],
          },
        }),
      ],
      stages: [
        ORIGIN_STAGE,
        stage({ id: PROPOSAL_STAGE_UUID, name: "Sent proposal", position: 3000 }),
      ],
      leads: [deal("lead-1", "novo")],
    });
    const action = getAction("create_or_move_lead");

    const result = await action!.execute(
      ctxWithLead({}, db.client as unknown as ActionCtx["admin"]),
      { pipeline_id: PIPE, stage_id: PROPOSAL_STAGE_UUID },
    );

    expect(result.status).toBe("failed");
    expect(result.error).toBe("required_fields_missing");

    expect(db.tabelas.crm_leads.find((l) => l.id === "lead-1")?.stage_id).toBe("novo");
  });

  it("same action with the field filled: moves (positive control)", async () => {
    const db = makeDb({
      contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [
        pipelineRow({
          id: PIPE,
          name: "funil comercial imobiliário",
          settings: {
            fields: [
              {
                key: "concorrente",
                label: "Concorrente",
                type: "text",
                obrigatorio_em: { etapas: [PROPOSAL_STAGE_UUID] },
              },
            ],
          },
        }),
      ],
      stages: [
        ORIGIN_STAGE,
        stage({ id: PROPOSAL_STAGE_UUID, name: "Sent proposal", position: 3000 }),
      ],
      leads: [deal("lead-1", "novo", { custom_fields: { concorrente: "ACME" } } as never)],
    });
    const action = getAction("create_or_move_lead");

    const result = await action!.execute(
      ctxWithLead({ concorrente: "ACME" }, db.client as unknown as ActionCtx["admin"]),
      { pipeline_id: PIPE, stage_id: PROPOSAL_STAGE_UUID },
    );

    expect(result).toEqual({ type: "create_or_move_lead", status: "success", detail: { moved: "lead-1" } });
    expect(db.tabelas.crm_leads.find((l) => l.id === "lead-1")?.stage_id).toBe(PROPOSAL_STAGE_UUID);
  });
});

describe("create_or_move_lead — scoring/classification never blocks CREATION", () => {
  it("contact with class D custom_fields in context: creates the lead normally", async () => {
    const db = makeDb({ contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [pipelineRow({ id: PIPE, name: "funil comercial imobiliário" })],
      stages: [ORIGIN_STAGE, DESTINATION_STAGE],
      leads: [],
    });
    const action = getAction("create_or_move_lead");

    const ctx: ActionCtx = {
      admin: db.client as unknown as ActionCtx["admin"],
      organizationId: ORG_ID,
      ruleId: "rule-1",
      ruleName: "SDR IA — Respondi Imobiliário — 1º contato",
      event: {} as ActionCtx["event"],
      requestId: "req-1",
      context: ctxWithContact({ classificacao_inicial_classe: "D" }),
    };

    const result = await action!.execute(ctx, { pipeline_id: PIPE, stage_id: "novo" });

    expect(result.status).toBe("success");
    expect(result.type).toBe("create_or_move_lead");
    expect(db.tabelas.crm_leads).toHaveLength(1);
    expect(db.tabelas.crm_leads[0]?.stage_id).toBe("novo");
  });
});

let ctxPublished: ActionCtx | null = null;

function ctxOfContactPublished(db: ReturnType<typeof makeDb>): ActionCtx {
  ctxPublished = {
    admin: db.client as unknown as ActionCtx["admin"],
    organizationId: ORG_ID,
    ruleId: "rule-1",
    ruleName: "Google Business Profile",
    event: {} as ActionCtx["event"],
    requestId: "req-1",
    context: { contact: { id: "contato-1", name: "Fulano" } },
  };
  return ctxPublished;
}

describe("create_or_move_lead — contact trigger (#958)", () => {
  function ctxOfContact(db: ReturnType<typeof makeDb>): ActionCtx {
    return {
      admin: db.client as unknown as ActionCtx["admin"],
      organizationId: ORG_ID,
      ruleId: "rule-1",
      ruleName: "Google Business Profile",
      event: {} as ActionCtx["event"],
      requestId: "req-1",
      context: { contact: { id: "contato-1", name: "Fulano" } },
    };
  }

  it("contact with an open deal in the destination pipeline: MOVES without duplicating", async () => {
    const db = makeDb({ contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [pipelineRow({ id: PIPE, name: "Pipeline" })],
      stages: [ORIGIN_STAGE, DESTINATION_STAGE],
      leads: [deal("lead-1", "novo", { contact_id: "contato-1", status: "open" } as Partial<
        Parameters<typeof deal>[2]
      >)],
    });

    const result = await getAction("create_or_move_lead")!.execute(ctxOfContact(db), {
      pipeline_id: PIPE,
      stage_id: "triagem",
    });

    expect(result).toEqual({ type: "create_or_move_lead", status: "success", detail: { moved: "lead-1" } });
    expect(db.tabelas.crm_leads).toHaveLength(1);
    expect(db.tabelas.crm_leads[0]?.stage_id).toBe("triagem");
  });

  it("contact WITHOUT a deal in the destination pipeline: creates as before", async () => {
    const db = makeDb({ contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [pipelineRow({ id: PIPE, name: "Pipeline" })],
      stages: [ORIGIN_STAGE, DESTINATION_STAGE],
      leads: [],
    });

    const result = await getAction("create_or_move_lead")!.execute(ctxOfContact(db), {
      pipeline_id: PIPE,
      stage_id: "novo",
    });

    expect(result.status).toBe("success");
    expect(db.tabelas.crm_leads).toHaveLength(1);
  });

  it("the lead enters context for the next rule action — no more missing_input", async () => {
    const db = makeDb({ contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [pipelineRow({ id: PIPE, name: "Pipeline" })],
      stages: [ORIGIN_STAGE, DESTINATION_STAGE],
      leads: [],
    });
    const ctx = ctxOfContact(db);

    await getAction("create_or_move_lead")!.execute(ctx, { pipeline_id: PIPE, stage_id: "novo" });

    const inContext = ctx.context.lead as { id: string; pipeline_id: string } | undefined;
    expect(inContext?.id).toBe(db.tabelas.crm_leads[0]?.id);
    expect(inContext?.pipeline_id).toBe(PIPE);
  });
});

describe("create_or_move_lead — published context contains the full row", () => {
  it("move: deal tags survive in context for the next action", async () => {
    const db = makeDb({ contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [pipelineRow({ id: PIPE, name: "Pipeline" })],
      stages: [ORIGIN_STAGE, DESTINATION_STAGE],
      leads: [
        deal("lead-1", "novo", { contact_id: "contato-1", status: "open", tags: ["Meta_ads"], title: "Fulano" } as Partial<
          Parameters<typeof deal>[2]
        >),
      ],
    });

    await getAction("create_or_move_lead")!.execute(ctxOfContactPublished(db), {
      pipeline_id: PIPE,
      stage_id: "triagem",
    });

    const published = (ctxPublished?.context.lead ?? {}) as Record<string, unknown>;
    expect(published.id).toBe("lead-1");
    expect(published.tags).toEqual(["Meta_ads"]);
    expect(published.title).toBe("Fulano");
  });

  it("creation: context carries the created row, not just its ID", async () => {
    const db = makeDb({ contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [pipelineRow({ id: PIPE, name: "Pipeline" })],
      stages: [ORIGIN_STAGE, DESTINATION_STAGE],
      leads: [],
    });

    await getAction("create_or_move_lead")!.execute(ctxOfContactPublished(db), {
      pipeline_id: PIPE,
      stage_id: "novo",
    });

    const published = (ctxPublished?.context.lead ?? {}) as Record<string, unknown>;
    expect(published.id).toBe(db.tabelas.crm_leads[0]?.id);
    expect(published.stage_id).toBe("novo");
    expect(published.contact_id).toBe("contato-1");
  });
});

describe("create_or_move_lead — reads no classificacao_inicial_* source keys", () => {
  it("the action file never mentions 'classificacao'", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const source = readFileSync(
      resolve(process.cwd(), "lib/automation/actions/create-or-move-lead.ts"),
      "utf-8",
    );
    expect(source.toLowerCase()).not.toContain("classificacao");
    expect(source.toLowerCase()).not.toContain("respondi_score");
  });
});


const SALES_PIPELINE = PIPE;
const AFTER_SALES_PIPELINE = "66666666-4444-4444-8866-666666666666";
const WON_STAGE = stage({
  id: "pago",
  slug: "pago",
  name: "Pago",
  pipeline_id: SALES_PIPELINE,
  position: 3000,
  is_won: true,
});
const AFTER_SALES_STAGE = stage({
  id: "pos_venda",
  slug: "pos_venda",
  name: "Pós-venda",
  pipeline_id: AFTER_SALES_PIPELINE,
  position: 7000,
});


const WON_DEAL = {
  id: "lead-ganho-1",
  pipeline_id: SALES_PIPELINE,
  stage_id: "pago",
  organization_id: ORG_ID,
  contact_id: "contato-1",
  status: "won",
  title: "Reforma da cozinha",
  description: "Cliente pediu simulação",
  value_cents: 250000,
  currency: "BRL",
  owner_user_id: null,
  owner_agent_id: null,
  expected_close_date: null,
  tags: ["orcamento"],
  source: "whatsapp",
  custom_fields: { ambiente: "cozinha" },
  source_metadata: {},
};

const CONFIG_POST_SALE = { pipeline_id: AFTER_SALES_PIPELINE, stage_id: "pos_venda" };

function dbOfWon(leads: Array<Record<string, unknown>> = [WON_DEAL], extrasOfStage: StageRow[] = []) {
  return makeDb({
    contacts: [{ id: "contato-1", organization_id: ORG_ID }],
    pipelines: [
      pipelineRow({ id: SALES_PIPELINE, name: "Sales" }),
      pipelineRow({ id: AFTER_SALES_PIPELINE, name: "Experiência do Cliente" }),
    ],
    stages: [WON_STAGE, AFTER_SALES_STAGE, ...extrasOfStage],
    leads: leads as never,
  });
}


function ctxOfWon(db: ReturnType<typeof makeDb>, eventType = "lead.won"): ActionCtx {
  return {
    admin: db.client as unknown as ActionCtx["admin"],
    organizationId: ORG_ID,
    ruleId: "rule-pos-venda",
    ruleName: "Ganho → pós-venda",
    event: {
      id: "ev-ganho-1",
      organization_id: ORG_ID,
      event_type: eventType,
      entity_kind: "crm_lead",
      entity_id: WON_DEAL.id,
      payload: { lead_id: WON_DEAL.id, value_cents: 250000 },
      metadata: {},
    } as unknown as ActionCtx["event"],
    context: {
      lead: { ...WON_DEAL },
      contact: { id: "contato-1", name: "Fulano", phone_number: "+551****0001" },
    },
    requestId: "req-1",
  };
}

describe("create_or_move_lead — lead.won creates the continuation in the after-sales pipeline (#2769)", () => {
  it("WON deal → after-sales card is created WITH data while the source stays won", async () => {
    const db = dbOfWon();
    const ctx = ctxOfWon(db);

    const result = await getAction("create_or_move_lead")!.execute(ctx, CONFIG_POST_SALE);

    expect(result).toMatchObject({ type: "create_or_move_lead", status: "success" });
    expect(result.error).toBeUndefined();


    const created = db.tabelas.crm_leads.find((l) => l.id !== WON_DEAL.id);
    expect(created, "um card novo no funil de pós-venda").toBeDefined();
    expect(created).toMatchObject({
      organization_id: ORG_ID,
      pipeline_id: AFTER_SALES_PIPELINE,
      stage_id: "pos_venda",
      status: "open",
      contact_id: "contato-1",
      title: "Reforma da cozinha",
      description: "Cliente pediu simulação",
      value_cents: 250000,
      currency: "BRL",
      tags: ["orcamento"],
      custom_fields: { ambiente: "cozinha" },
      source: "whatsapp",
      retomado_de_lead_id: null,
      source_metadata: {
        clonado_de: { lead_id: WON_DEAL.id, pipeline_id: SALES_PIPELINE },
      },
    });


    const origin = db.tabelas.crm_leads.find((l) => l.id === WON_DEAL.id);
    expect(origin).toMatchObject({
      status: "won",
      stage_id: "pago",
      pipeline_id: SALES_PIPELINE,
      value_cents: 250000,
    });
    expect(
      db.escritas.filter((e) => e.table === "crm_leads" && e.tipo !== "insert"),
      "nenhuma escrita na origem — o ganho é intocável",
    ).toEqual([]);


    expect((ctx.context.lead as Record<string, unknown>).id).toBe(created?.id);
    expect(result.detail).toMatchObject({ origem: WON_DEAL.id });
  });

  it("CONTROL: the same scenario with lead.lost still rejects cross_pipeline_move_not_allowed", async () => {
    const db = dbOfWon();
    const ctx = ctxOfWon(db, "lead.lost");

    const result = await getAction("create_or_move_lead")!.execute(ctx, CONFIG_POST_SALE);

    expect(result).toEqual({
      type: "create_or_move_lead",
      status: "failed",
      error: "cross_pipeline_move_not_allowed",
    });
    expect(db.tabelas.crm_leads).toHaveLength(1);
    expect(db.escritas).toEqual([]);
  });

  it("lead.won targeting the SAME pipeline: rejects without rewriting the win (#1528)", async () => {
    const db = dbOfWon();
    const ctx = ctxOfWon(db);

    const result = await getAction("create_or_move_lead")!.execute(ctx, {
      pipeline_id: SALES_PIPELINE,
      stage_id: "pago",
    });

    expect(result.status).toBe("failed");
    expect(result.error).toBe("continuacao_exige_outro_funil");
    expect(db.tabelas.crm_leads).toHaveLength(1);
    expect(db.tabelas.crm_leads[0]).toMatchObject({ status: "won", stage_id: "pago" });
    expect(db.escritas).toEqual([]);
  });

  it("second sale to the SAME contact with the first after-sales deal active: separate card, no stage regression", async () => {
    const inTransit = stage({ id: "em_viagem", slug: "em_viagem", name: "Em viagem", pipeline_id: AFTER_SALES_PIPELINE, position: 8000 });
    const firstPosition = {
      id: "pos-da-primeira",
      pipeline_id: AFTER_SALES_PIPELINE,
      stage_id: "em_viagem",
      organization_id: ORG_ID,
      contact_id: "contato-1",
      status: "open",
      title: "Viagem 1",
      source_metadata: { clonado_de: { lead_id: "venda-anterior", pipeline_id: SALES_PIPELINE } },
    };
    const db = dbOfWon([WON_DEAL, firstPosition], [inTransit]);
    const ctx = ctxOfWon(db);

    const result = await getAction("create_or_move_lead")!.execute(ctx, CONFIG_POST_SALE);

    expect(result).toMatchObject({ type: "create_or_move_lead", status: "success" });
    const ofPostSale = db.tabelas.crm_leads.filter((l) => l.pipeline_id === AFTER_SALES_PIPELINE);
    expect(ofPostSale, "a 2ª venda ganha o próprio card").toHaveLength(2);
    expect(ofPostSale.find((l) => l.id === "pos-da-primeira"), "o card da 1ª venda não é tocado").toMatchObject({
      stage_id: "em_viagem",
      status: "open",
    });
    expect(db.escritas.filter((e) => e.table === "crm_leads" && e.tipo !== "insert")).toEqual([]);
  });

  it.each([
    ["com contato", "contato-1"],
    ["sem contato", null],
  ])("redelivery of the same win (%s): ONE card, and the rule continues on it", async (_case, contact) => {
    const deal = { ...WON_DEAL, contact_id: contact };
    const db = dbOfWon([deal]);
    const ctxOf = () => {
      const c = ctxOfWon(db);
      c.context = contact ? { ...c.context, lead: { ...deal } } : { lead: { ...deal } };
      return c;
    };

    const first = await getAction("create_or_move_lead")!.execute(ctxOf(), CONFIG_POST_SALE);
    const ctxOfSecond = ctxOf();
    const second = await getAction("create_or_move_lead")!.execute(ctxOfSecond, CONFIG_POST_SALE);

    const ofPostSale = db.tabelas.crm_leads.filter((l) => l.pipeline_id === AFTER_SALES_PIPELINE);
    expect(ofPostSale, "reentrega não duplica a continuação").toHaveLength(1);
    expect(first.detail).toMatchObject({ criado: ofPostSale[0]?.id });
    expect(second).toMatchObject({ status: "success", detail: { ja_existia: ofPostSale[0]?.id, origem: deal.id } });
    expect((ctxOfSecond.context.lead as Record<string, unknown>).id, "as ações seguintes enxergam a continuação").toBe(
      ofPostSale[0]?.id,
    );
  });

  it("continuation read FAILS: rejects rather than creating blindly", async () => {
    const db = makeDb({
      contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [
        pipelineRow({ id: SALES_PIPELINE, name: "Sales" }),
        pipelineRow({ id: AFTER_SALES_PIPELINE, name: "Experiência do Cliente" }),
      ],
      stages: [WON_STAGE, AFTER_SALES_STAGE],
      leads: [WON_DEAL] as never,
      readError: (table, filters) =>
        table === "crm_leads" && filters.some(([c]) => c.includes("clonado_de"))
          ? { code: "57014", message: "canceling statement due to statement timeout" }
          : null,
    });

    const result = await getAction("create_or_move_lead")!.execute(ctxOfWon(db), CONFIG_POST_SALE);

    expect(result).toMatchObject({ status: "failed", error: "canceling statement due to statement timeout" });
    expect(db.tabelas.crm_leads, "falha transitória não vira card").toHaveLength(1);
    expect(db.escritas).toEqual([]);
  });

  it("destination IS a closing stage: rejects rather than creating an already-won card", async () => {
    const stageOfWonInDestination = stage({
      id: "renovou",
      slug: "renovou",
      name: "Renovou",
      pipeline_id: AFTER_SALES_PIPELINE,
      position: 9000,
      is_won: true,
    });
    const db = dbOfWon([WON_DEAL], [stageOfWonInDestination]);
    const ctx = ctxOfWon(db);

    const result = await getAction("create_or_move_lead")!.execute(ctx, {
      pipeline_id: AFTER_SALES_PIPELINE,
      stage_id: "renovou",
    });

    expect(result.status).toBe("failed");


    expect(String(result.error), "o operador não pode ler o código na aba Atividade").not.toMatch(
      /^[a-z][a-z0-9_]*$/,
    );
    expect(db.tabelas.crm_leads, "nada nasce dentro de uma etapa de fechamento").toHaveLength(1);
    expect(db.escritas).toEqual([]);
  });
});

it("derived CRM propagates the original reference without observing or opening customer service", async () => {
  originRpc.mockClear();
  const db = makeDb({ contacts: [{ id: "contato-1", organization_id: ORG_ID }], pipelines: [pipelineRow({ id: PIPE, name: "Pipeline" })], stages: [ORIGIN_STAGE, DESTINATION_STAGE], leads: [deal("lead-1", "novo")] });
  const ctx = ctxWithLead({}, db.client as unknown as ActionCtx["admin"]);
  ctx.event = { id: "evento-original", event_type: "message.received" } as ActionCtx["event"];
  ctx.context.contact = { id: "contato-1" };
  expect((await getAction("create_or_move_lead")!.execute(ctx, { pipeline_id: PIPE, stage_id: "triagem" })).status).toBe("success");
  expect(originRpc).toHaveBeenCalledWith("emit_event", expect.objectContaining({ p_payload: expect.objectContaining({ service_origin: {kind:"event",event_id:"evento-original",organization_id:ORG_ID,contact_id:"contato-1"} }) }));
  expect(originRpc.mock.calls.every(call => call[0] === "emit_event")).toBe(true);
});
