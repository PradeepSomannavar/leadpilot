import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { JobRow } from "@/lib/agent-engine/queue/queue";

const runBeforeSend = vi.fn(async (args: Record<string, unknown>) => {
  await (args.send as (b: string) => Promise<unknown>)(args.body as string);
  return { status: "sent", outcome: { kind: "sent" }, trace: [] };
});
vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({ runBeforeSend }));

vi.mock("@/lib/agent-engine/agent/human-handoff", () => ({ isLeadInHandoff: vi.fn(async () => false) }));

vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", () => ({
  getLeadContext: vi.fn(async () => ({
    ok: true,
    context: { contact: { is_blocked: false } },
    lgpd: { isAnonymized: false, isProspecting: false, legalBasis: {} },
  })),
}));

const runAgentTurn = vi.fn(async () => undefined);
vi.mock("@/lib/agent-engine/agent/inbound-turn", async (original) => ({
  ...(await original<typeof import("@/lib/agent-engine/agent/inbound-turn")>()),
  runAgentTurn,
}));
vi.mock("@/lib/agent-engine/edge/crm/send-ledger", () => ({
  resultadoDoEnvioDoFollowup: vi.fn(async () => ({ kind: "sent" })),
}));

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";
const TEMPLATE_ID = "22222222-2222-4222-8222-222222222222";
const HOUR = 3_600_000;

const boundary = { organization_id: ORG, contact_id: LEAD, conversation_id: CONVERSATION, service_revision: 1, demanda_id: null, demanda_revision: null };

function job(payload: Record<string, unknown>): JobRow {
  return {
    id: "job-1",
    organization_id: ORG,
    contact_id: LEAD,
    kind: "followup_turn",
    source_event_id: null,
    payload: {
      followup_enrollment_id: "11111111-1111-4111-8111-111111111111",
      node_id: "passo",
      purpose: "send_message",
      ...payload,
      service_boundary: boundary,
    },
    status: "running",
    priority: 0,
    run_after: new Date(),
    attempts: 1,
    max_attempts: 3,
    last_error: null,
    locked_by: "w1",
    locked_at: new Date(),
    created_at: new Date(),
  } as JobRow;
}

const BODY = "Olá! Ainda pensando na cafeteira? Sai por R$ 169,90. Quer que a gente reserve?";

interface Scenario {

  texto?: string;

  modelo?: { status: string; texto?: string };

  ultimoInboundHa?: number | null;

  contato?: { name: string | null; display_name?: string | null };

  negocio?: Record<string, unknown>;
}

function fakePool(c: Scenario) {
  const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>> }> => {
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };

    if (/from meta_templates t/.test(sql)) {
      return c.modelo
        ? { rows: [{ components: [{ type: "BODY", text: c.modelo.texto ?? BODY }], parameter_format: "POSITIONAL", status: c.modelo.status }] }
        : { rows: [] };
    }
    if (/select name, language from meta_templates/.test(sql)) {
      return c.modelo ? { rows: [{ name: "lembrete_cafeteira", language: "es" }] } : { rows: [] };
    }
    if (/from message_templates/.test(sql)) return { rows: c.texto ? [{ body: c.texto }] : [] };
    if (/from channel_sessions s/.test(sql)) {
      const ago = c.ultimoInboundHa;
      return {
        rows: [{ provider: "zernio", last_inbound_at: ago === null || ago === undefined ? null : new Date(Date.now() - ago * HOUR) }],
      };
    }
    if (/from conversations/.test(sql)) return { rows: [{ id: CONVERSATION, channel_session_id: CHANNEL, archived_at: null }] };
    if (/select name, display_name from contacts/.test(sql)) {
      return { rows: c.contato ? [{ display_name: null, ...c.contato }] : [] };
    }
    if (/select custom_fields from crm_leads/.test(sql)) return { rows: c.negocio ? [{ custom_fields: c.negocio }] : [] };

    if (sql.includes("select current_node_id, status from followup_enrollments")) {
      return { rows: [{ current_node_id: "passo", status: "active" }] };
    }
    return { rows: [] };
  });
  return { query } as never;
}

function deps() {
  const send = vi.fn(async (input: Record<string, unknown>) => ({ ok: true }));
  const completeFollowUpTurn = vi.fn(async () => undefined);
  const d = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    crmCfg: {},
    llmCfg: {},
    knobs: {},
    channel: () => ({ send }),
    completeFollowupTurn: completeFollowUpTurn,
  } as never;
  return { d, send, completeFollowupTurn: completeFollowUpTurn };
}

function result(completeFollowUpTurn: ReturnType<typeof vi.fn>): { kind: string; reason?: string } {
  const entry = (completeFollowUpTurn.mock.calls[0] as unknown[] | undefined)?.[1] as { result: { kind: string; reason?: string } } | undefined;
  return entry?.result ?? { kind: "(não chamou)" };
}

let createHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;

beforeAll(async () => {
  ({ createFollowupTurnHandler: createHandler } = await import("@/lib/agent-engine/agent/followup-turn"));
}, 60_000);

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-20T15:00:00.000Z"));
});
afterAll(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  runBeforeSend.mockClear();
  runAgentTurn.mockClear();
});

describe("step `template` pointed to an approved model of the channel", () => {
  it("⭐ comes out as a MODEL: the chain knows that you are a model and the channel receives a name and language", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(job({ template_id: TEMPLATE_ID }), fakePool({ modelo: { status: "APPROVED" }, ultimoInboundHa: 72 }), { workerId: "w1" });

    expect(runBeforeSend).toHaveBeenCalledTimes(1);
    const chain = runBeforeSend.mock.calls[0]![0];
    expect(chain.isTemplate).toBe(true);
    expect(chain.body).toBe(BODY);
    expect(send.mock.calls[0]![0].template).toEqual({ name: "lembrete_cafeteira", language: "es", values: {} });
    expect(result(completeFollowUpTurn).kind).toBe("sent");
  });

  it("model still under analysis: the step is skipped with the reason, without touching the chain", async () => {
    const { d, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(job({ template_id: TEMPLATE_ID }), fakePool({ modelo: { status: "PENDING" } }), { workerId: "w1" });

    expect(runBeforeSend).not.toHaveBeenCalled();
    const r = result(completeFollowUpTurn);
    expect(r.kind).toBe("skipped");
    expect(r.reason).toContain("PENDING");
  });

  it("model with variable and WITHOUT origin chosen in step: skipped, and the reason says which", async () => {
    const { d, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job({ template_id: TEMPLATE_ID }),
      fakePool({ modelo: { status: "APPROVED", texto: "Hola {{1}}, ¿seguís interesado?" } }),
      { workerId: "w1" },
    );

    expect(runBeforeSend).not.toHaveBeenCalled();
    const r = result(completeFollowUpTurn);
    expect(r.kind).toBe("skipped");
    expect(r.reason).toContain("{{1}} without a source");
  });

  it("control: ready text from Settings → Templates continues to appear as TEXT", async () => {
    const { d, send } = deps();
    await createHandler(d)(job({ template_id: TEMPLATE_ID }), fakePool({ texto: "oi, tudo bem?" }), { workerId: "w1" });

    expect(runBeforeSend).toHaveBeenCalledTimes(1);
    expect(runBeforeSend.mock.calls[0]![0].isTemplate).toBeUndefined();
    expect(send.mock.calls[0]![0].template).toBeUndefined();
  });
});

describe("AI message plan B (`fallback_template_id`)", () => {
  const STEP_IA = { prompt_hint: "Retomá la charla", fallback_template_id: TEMPLATE_ID };

  it("⭐ 24 hour window CLOSED: the approved model leaves and the AI is not called", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(job(STEP_IA), fakePool({ modelo: { status: "APPROVED" }, ultimoInboundHa: 30 }), { workerId: "w1" });

    expect(runAgentTurn).not.toHaveBeenCalled();
    expect(runBeforeSend.mock.calls[0]![0].isTemplate).toBe(true);
    expect(send.mock.calls[0]![0].template).toEqual({ name: "lembrete_cafeteira", language: "es", values: {} });
    expect(result(completeFollowUpTurn).kind).toBe("sent");
  });

  it("⭐ OPEN window: the AI writes, as always — plan B doesn’t get ahead", async () => {
    const { d } = deps();
    await createHandler(d)(job(STEP_IA), fakePool({ modelo: { status: "APPROVED" }, ultimoInboundHa: 2 }), { workerId: "w1" });

    expect(runAgentTurn).toHaveBeenCalledTimes(1);
    expect(runBeforeSend).not.toHaveBeenCalled();
  });

  it("plan B aimed at ready text (legacy): goes to AI, which is what it has always done", async () => {


    const { d } = deps();
    await createHandler(d)(job(STEP_IA), fakePool({ texto: "oi", ultimoInboundHa: 30 }), { workerId: "w1" });

    expect(runAgentTurn).toHaveBeenCalledTimes(1);
  });
});

describe("step `template` with variables, filled by the contact and the deal", () => {
  const ORDER = "Olá {{1}}! Recebemos seu pedido: {{2}} por {{3}}.";
  const MAP = {
    "1": { kind: "contact_first_name" },
    "2": { kind: "lead_custom", key: "produto_nome" },
    "3": { kind: "lead_custom", key: "preco_texto" },
  };
  const DEAL = { produto_nome: "Cafeteira Elétrica", preco_texto: "R$ 189,90", produto: "cafeteira-eletrica" };

  it("⭐ each {{n}} leaves with the contact and business data — in the body and in what the channel receives", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job({ template_id: TEMPLATE_ID, template_values: MAP }),
      fakePool({ modelo: { status: "APPROVED", texto: ORDER }, contato: { name: "Maria José Pereira" }, negocio: DEAL }),
      { workerId: "w1" },
    );

    expect(runBeforeSend).toHaveBeenCalledTimes(1);
    const chain = runBeforeSend.mock.calls[0]![0];
    expect(chain.isTemplate).toBe(true);

    expect(chain.body).toBe("Olá Maria! Recebemos seu pedido: Cafeteira Elétrica por R$ 189,90.");
    expect(send.mock.calls[0]![0].template).toEqual({
      name: "lembrete_cafeteira",
      language: "es",
      values: { "1": "Maria", "2": "Cafeteira Elétrica", "3": "R$ 189,90" },
    });
    expect(result(completeFollowUpTurn).kind).toBe("sent");
  });

  it("empty field in this contact's deal: skipped, no blank parameter, and the reason names the field", async () => {
    const { d, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job({ template_id: TEMPLATE_ID, template_values: MAP }),
      fakePool({
        modelo: { status: "APPROVED", texto: ORDER },
        contato: { name: "Maria" },
        negocio: { preco_texto: "R$ 189,90" },
      }),
      { workerId: "w1" },
    );

    expect(runBeforeSend).not.toHaveBeenCalled();
    const r = result(completeFollowUpTurn);
    expect(r.kind).toBe("skipped");
    expect(r.reason).toContain('deal field "produto_nome"');
  });

  it("contact without personal name (just the number): the {{1}} in the name is not left blank", async () => {
    const { d, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job({ template_id: TEMPLATE_ID, template_values: MAP }),
      fakePool({ modelo: { status: "APPROVED", texto: ORDER }, contato: { name: "+5511987654321" }, negocio: DEAL }),
      { workerId: "w1" },
    );

    expect(runBeforeSend).not.toHaveBeenCalled();
    expect(result(completeFollowUpTurn).reason).toContain("contact's first name");
  });

  it("value with line break becomes a single line — the platform refuses parameter with \\n", async () => {
    const { d, send } = deps();
    await createHandler(d)(
      job({ template_id: TEMPLATE_ID, template_values: MAP }),
      fakePool({
        modelo: { status: "APPROVED", texto: ORDER },
        contato: { name: "Ana" },
        negocio: { ...DEAL, produto_nome: "Cafeteira\n   elétrica   inox" },
      }),
      { workerId: "w1" },
    );

    const sent = send.mock.calls[0]![0].template as { values: Record<string, string> };
    expect(sent.values["2"]).toBe("Cafeteira elétrica inox");
  });

  it("AI plan B has no map: model with variable remains rejected there", async () => {
    const { d, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job({ prompt_hint: "Retomá la charla", fallback_template_id: TEMPLATE_ID }),
      fakePool({ modelo: { status: "APPROVED", texto: ORDER }, ultimoInboundHa: 30, contato: { name: "Ana" }, negocio: DEAL }),
      { workerId: "w1" },
    );

    expect(runBeforeSend).not.toHaveBeenCalled();
    expect(result(completeFollowUpTurn).kind).toBe("skipped");
  });
});

describe("fixed text pass with media (#2734)", () => {
  const URL_OF_MEDIA = "https://cdn.exemplo.com/oferta.png";

  it("⭐ 24 hour window CLOSED: the step is skipped with the reason and the channel is not called — not even with the text", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job({ fixed_body: "Olha a oferta", fixed_media_url: URL_OF_MEDIA }),
      fakePool({ ultimoInboundHa: 30 }),
      { workerId: "w1" },
    );

    expect(send).not.toHaveBeenCalled();
    expect(runBeforeSend).not.toHaveBeenCalled();
    const r = result(completeFollowUpTurn);
    expect(r.kind).toBe("skipped");
    expect(r.reason).toContain("This channel's 24-hour window is closed:");
  });

  it("Unidentifiable type URL: step is REFUSED with reason without touching string", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job({ fixed_body: "Segue o contrato", fixed_media_url: "https://cdn.exemplo.com/contrato-sem-tipo" }),
      fakePool({ ultimoInboundHa: 2 }),
      { workerId: "w1" },
    );

    expect(send).not.toHaveBeenCalled();
    expect(runBeforeSend).not.toHaveBeenCalled();
    const r = result(completeFollowUpTurn);
    expect(r.kind).toBe("skipped");
    expect(r.reason).toContain("an image");
  });

  it("#2972 — `.docx` is no longer a refusal: it comes out as media, with the caption text", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job({ fixed_body: "Segue o contrato", fixed_media_url: "https://cdn.exemplo.com/contrato.docx" }),
      fakePool({ ultimoInboundHa: 2 }),
      { workerId: "w1" },
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(runBeforeSend).toHaveBeenCalled();
    const r = result(completeFollowUpTurn);
    expect(r.kind).toBe("sent");
  });

  it("control: OPEN window — outputs as media, with caption text", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job({ fixed_body: "Olha a oferta", fixed_media_url: URL_OF_MEDIA }),
      fakePool({ ultimoInboundHa: 2 }),
      { workerId: "w1" },
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({ body: "Olha a oferta", media: { url: URL_OF_MEDIA, mime: "image/png", type: "image" } });
    expect(result(completeFollowUpTurn).kind).toBe("sent");
  });
});
