// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { registerAction } from "@/lib/automation/actions";
import { runAutomationForEvent } from "@/lib/automation/engine";
import {
  ACOES_QUE_FALAM_COM_O_CLIENTE,
  acaoFicaParada,
  escritaComMarca,
  marcaDoAssistido,
  marcaHerdadaDoEvento,
  MOTIVO_PARADA_NO_ASSISTIDO,
} from "@/lib/automation/parada-no-assistido";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const RULE = "77777777-7777-4777-8777-7777777777a1";
const RUN = "88888888-8888-4888-8888-888888888801";

const executed: string[] = [];

let windowClosed = false;



for (const typeLocal of ["add_tag", "ai_decide", ...ACOES_QUE_FALAM_COM_O_CLIENTE]) {
  registerAction({
    type: typeLocal,
    ...(typeLocal === "send_whatsapp_message" || typeLocal === "ai_decide"
      ? { postponeUntil: async () => (windowClosed ? "2099-01-01T10:00:00.000Z" : null) }
      : {}),
    async execute() {
      executed.push(typeLocal);
      return { type: typeLocal, status: "success" };
    },
  });
}

type Row = Record<string, unknown>;
const inserts: Array<{ tabela: string; linha: Row }> = [];

type Action = { type: string; config: Record<string, unknown> };
const RULE_PADRAO: Action[] = ["add_tag", ...ACOES_QUE_FALAM_COM_O_CLIENTE].map((type) => ({ type, config: {} }));

function database(actions: Action[] = RULE_PADRAO): SupabaseClient {
  const tables: Record<string, Row[]> = {
    crm_leads: [{ id: LEAD, organization_id: ORG, contact_id: null, source_metadata: {} }],
    automation_rules: [
      {
        id: RULE,
        organization_id: ORG,
        trigger_event: "lead.stage_changed",
        is_active: true,
        name: "Sent proposal",
        conditions: [],
        actions: actions,
        trigger_config: {},
      },
    ],
  };
  function query(table: string) {
    const filters: Array<[string, unknown]> = [];
    let inserido = false;
    const rows = () => (tables[table] ?? []).filter((l) => filters.every(([c, v]) => l[c] === v));
    const q = {
      select: () => q,
      insert: (row: Row) => {
        inserts.push({ tabela: table, linha: row });
        inserido = true;
        return q;
      },
      update: () => q,
      order: () => q,
      in: () => q,
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      maybeSingle: async () => ({ data: inserido ? { id: RUN } : (rows()[0] ?? null), error: null }),
      then: (ok: (r: { data: Row[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(ok),
    };
    return q;
  }
  return { from: query } as unknown as SupabaseClient;
}

function cardMoved(metadata: Record<string, unknown>): EventRow {
  return {
    id: "evt-1",
    organization_id: ORG,
    event_type: "lead.stage_changed",
    entity_kind: "crm_lead",
    entity_id: LEAD,
    payload: { from_stage_id: "s1", to_stage_id: "s2" },
    metadata,
    consumed_by: [],
    attempts: 0,
  };
}

const IA_IN_ASSISTED = {
  actor_type: "ai_agent",
  actor_id: "ag-1",
  ...marcaDoAssistido({ type: "ai_agent", id: "ag-1", role: "ai_operator", operation_mode: "assisted" }),
};

function runRecorded() {
  return inserts.find((i) => i.tabela === "automation_rule_runs")?.linha as
    | { status: string; actions_result: Array<{ type: string; status: string; error?: string }> }
    | undefined;
}
const notices = () => inserts.filter((i) => i.tabela === "agent_inbox_items").map((i) => i.linha);

beforeEach(() => {
  executed.length = 0;
  inserts.length = 0;
  windowClosed = false;
});

describe("AI-triggered automation in assisted mode (doc 301 = B)", () => {
  it("the sender marks the event only when the actor is the AI in the assisted", () => {
    expect(IA_IN_ASSISTED.actor_operation_mode).toBe("assisted");
    expect(marcaDoAssistido({ type: "ai_agent", id: "ag-1", role: "ai_operator" })).toEqual({});
    expect(marcaDoAssistido({ type: "user", id: "u-1" })).toEqual({});
  });

  it("hold the four that speak to the customer, turn the label and open the notice with run", async () => {
    const r = await runAutomationForEvent(database(), cardMoved(IA_IN_ASSISTED));

    expect(r.status).toBe("ok");
    expect(executed).toEqual(["add_tag"]);
    const run = runRecorded()!;
    expect(run.status).toBe("partial");
    expect(run.actions_result.map((a) => [a.type, a.status, a.error ?? null])).toEqual([
      ["add_tag", "success", null],
      ...ACOES_QUE_FALAM_COM_O_CLIENTE.map((t) => [t, "skipped", MOTIVO_PARADA_NO_ASSISTIDO]),
    ]);
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatchObject({
      organization_id: ORG,
      kind: "other",
      ref_kind: "automation_rule_run",
      ref_id: RUN,
    });
    expect(String(notices()[0]!.body)).toContain("Sent proposal");
  });

  it("the stopped action does not postpone the event: the closed WhatsApp window does not hold the tag", async () => {
    windowClosed = true;
    const r = await runAutomationForEvent(database(), cardMoved(IA_IN_ASSISTED));

    expect(r.status).toBe("ok");
    expect(executed).toEqual(["add_tag"]);
  });

  it("in AUTOMATIC mode nothing changes: all five rotate and no warning appears", async () => {
    const r = await runAutomationForEvent(database(), cardMoved({ actor_type: "ai_agent", actor_id: "ag-1" }));

    expect(r.status).toBe("ok");
    expect(executed).toEqual(["add_tag", ...ACOES_QUE_FALAM_COM_O_CLIENTE]);
    expect(runRecorded()!.status).toBe("success");
    expect(notices()).toEqual([]);
  });

  it("in automatic mode, the closed window continues to postpone the entire event, as before", async () => {
    windowClosed = true;
    const r = await runAutomationForEvent(database(), cardMoved({ actor_type: "ai_agent", actor_id: "ag-1" }));

    expect(r.status).toBe("retry");
    expect(executed).toEqual([]);
  });

  it("When the mover is a PERSON, nothing changes", async () => {
    await runAutomationForEvent(database(), cardMoved({ actor_type: "user" }));

    expect(executed).toEqual(["add_tag", ...ACOES_QUE_FALAM_COM_O_CLIENTE]);
    expect(notices()).toEqual([]);
  });
});


function decisao(...types: string[]): Action {
  return {
    type: "ai_decide",
    config: {
      instrucao: "decida",
      opcoes: types.map((t, i) => ({ id: `o${i}`, rotulo: t, acao: { type: t, config: {} } })),
    },
  };
}

describe("ai_decide in assisted mode (doc 301 = B, skeptic's finding 1)", () => {
  it("with an option that talks to the customer, the entire decision stops and opens the notice", async () => {
    await runAutomationForEvent(database([{ type: "add_tag", config: {} }, decisao("add_tag", "send_whatsapp_message")]), cardMoved(IA_IN_ASSISTED));

    expect(executed).toEqual(["add_tag"]);
    expect(runRecorded()!.actions_result.map((a) => [a.type, a.error ?? null])).toEqual([
      ["add_tag", null],
      ["ai_decide", MOTIVO_PARADA_NO_ASSISTIDO],
    ]);
    expect(notices()).toHaveLength(1);
    expect(String(notices()[0]!.body)).toContain("AI decision");
  });

  it("the stopped decision does not postpone the event through the options window", async () => {
    windowClosed = true;
    const r = await runAutomationForEvent(database([{ type: "add_tag", config: {} }, decisao("send_whatsapp_message")]), cardMoved(IA_IN_ASSISTED));

    expect(r.status).toBe("ok");
    expect(executed).toEqual(["add_tag"]);
  });

  it("CONTROL: the decision only between internal actions runs in the assisted", async () => {
    await runAutomationForEvent(database([decisao("add_tag")]), cardMoved(IA_IN_ASSISTED));

    expect(executed).toEqual(["ai_decide"]);
    expect(notices()).toEqual([]);
  });

  it("CONTROL: automatic decision making with WhatsApp runs", async () => {
    await runAutomationForEvent(database([decisao("send_whatsapp_message")]), cardMoved({ actor_type: "ai_agent", actor_id: "ag-1" }));

    expect(executed).toEqual(["ai_decide"]);
  });

  it("acaoFicaParada reads the options; pie config doesn't hold anything", () => {
    const marcado = { metadata: IA_IN_ASSISTED };
    expect(acaoFicaParada(marcado, decisao("start_message_flow"))).toBe(true);
    expect(acaoFicaParada(marcado, decisao("add_tag"))).toBe(false);
    expect(acaoFicaParada(marcado, { type: "ai_decide", config: { opcoes: "x" } })).toBe(false);
    expect(acaoFicaParada({ metadata: {} }, decisao("send_email"))).toBe(false);
  });
});

describe("the brand passes on (doc 301 = B, findings 2 and the skeptic's)", () => {
  it("the rule that ran because of the unassisted AI inherits the mark, and its actor issues it", () => {
    const herdada = marcaHerdadaDoEvento({ metadata: IA_IN_ASSISTED });
    expect(herdada).toEqual({ operation_mode: "assisted" });
    expect(marcaDoAssistido({ type: "webhook_source", id: "rule-1", ...herdada })).toEqual({ actor_operation_mode: "assisted" });
    expect(marcaHerdadaDoEvento({ metadata: { actor_type: "user" } })).toEqual({});
    expect(marcaDoAssistido({ type: "webhook_source", id: "rule-1" })).toEqual({});
  });

  it("the business writing has the header that the bank trigger reads — only in the assisted", () => {
    const headers: Array<[string, string]> = [];
    interface Constructor { setHeader(n: string, v: string): Constructor }
    const builder: Constructor = { setHeader: (n, v) => (headers.push([n, v]), builder) };
    escritaComMarca(builder, { type: "ai_agent", id: "ag-1", role: "ai_operator", operation_mode: "assisted" });
    escritaComMarca(builder, { type: "webhook_source", id: "rule-1", operation_mode: "assisted" });
    escritaComMarca(builder, { type: "ai_agent", id: "ag-1", role: "ai_operator" });
    escritaComMarca(builder, { type: "user", id: "u-1" });
    expect(headers).toEqual([
      ["x-actor-operation-mode", "assisted"],
      ["x-actor-operation-mode", "assisted"],
    ]);
  });
});

describe("call_webhook in assisted mode (1.111.0 risk)", () => {

  registerAction({
    type: "call_webhook",
    async execute() {
      executed.push("call_webhook");
      return { type: "call_webhook", status: "success" };
    },
  });

  it("the call_webhook is stopped and the warning names the webhook", async () => {
    await runAutomationForEvent(
      database([{ type: "add_tag", config: {} }, { type: "call_webhook", config: {} }]),
      cardMoved(IA_IN_ASSISTED),
    );

    expect(executed).toEqual(["add_tag"]);
    expect(runRecorded()!.actions_result.map((a) => [a.type, a.error ?? null])).toEqual([
      ["add_tag", null],
      ["call_webhook", MOTIVO_PARADA_NO_ASSISTIDO],
    ]);
    expect(notices()).toHaveLength(1);
    expect(String(notices()[0]!.body)).toContain("Notify another system (webhook)");
  });

  it("ai_decide that it can choose call_webhook is stopped", async () => {
    expect(acaoFicaParada({ metadata: IA_IN_ASSISTED }, decisao("add_tag", "call_webhook"))).toBe(true);
    await runAutomationForEvent(database([decisao("call_webhook")]), cardMoved(IA_IN_ASSISTED));
    expect(executed).toEqual([]);
    expect(runRecorded()!.actions_result.map((a) => a.error ?? null)).toEqual([MOTIVO_PARADA_NO_ASSISTIDO]);
  });

  it("CONTROL: automatically and with a person, the call_webhook runs", async () => {
    await runAutomationForEvent(database([{ type: "call_webhook", config: {} }]), cardMoved({ actor_type: "ai_agent", actor_id: "ag-1" }));
    await runAutomationForEvent(database([{ type: "call_webhook", config: {} }]), cardMoved({ actor_type: "user", actor_id: "u-1" }));
    expect(executed).toEqual(["call_webhook", "call_webhook"]);
    expect(notices()).toEqual([]);
  });
});
