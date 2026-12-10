import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ contato: vi.fn(), negocio: vi.fn(), fronteira: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/app/api/v1/contacts/_handler", () => ({ createContactHandler: m.contato }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: m.negocio }));
vi.mock("@/lib/customer-service/source", () => ({
  beginServiceAtOrigin: m.fronteira,
  assertServiceBoundarySupabase: vi.fn(),
}));


vi.mock("@/lib/customer-service/automation-source", () => ({
  originFromAutomationEvent: vi.fn(async () => null),
}));

import { campaignConfigSchema } from "@/lib/prospecting/schema";
import {
  createCandidateFootprint,
  enqueueCandidates,
  prepareCandidateAtSend,
  triageCandidate,
  type Candidate,
} from "@/lib/prospecting/store";

import { prospectingRequest } from "@/lib/prospecting/pedido-da-prospeccao";
import { AUTOMATION_CONSUMER_KEY, runAutomationForEvent } from "@/lib/automation/engine";
import type { EventRow } from "@/lib/event-log/dispatcher";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import "@/lib/automation/actions/add-tag";

const ORG = "0b110000-0000-4000-8000-000000000001";
const CAMPAIGN = "0b110000-1111-4000-8000-000000000001";
const CONTACT = "0b110000-2222-4000-8000-000000000001";
const DEAL = "0b110000-3333-4000-8000-000000000001";
const CONVERSATION = "0b110000-4444-4000-8000-000000000001";
const uuid = (n: number) => `0b110000-5555-4000-8000-${String(n).padStart(12, "0")}`;

const baseConfig = {
  agent_id: uuid(1),
  channel_session_id: uuid(2),
  pipeline_id: uuid(3),
  stage_id: uuid(4),
  qualified_stage_id: uuid(5),
  instruction: "Vender consultoria para clínicas.",
  qualification: "Confirmou a necessidade e a decisão.",
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "LIA-teste",
};
const configOnSend = campaignConfigSchema.parse({ ...baseConfig, funnel_entry: "on_send" });
const configOnStart = campaignConfigSchema.parse({ ...baseConfig, funnel_entry: "on_start" });
const campaign = { id: CAMPAIGN, name: "Clínicas de Sorocaba", organization_id: ORG };

const candidate = (n: number, extra: Record<string, unknown> = {}) =>
  ({
    id: uuid(100 + n),
    organization_id: ORG,
    campaign_id: CAMPAIGN,
    data: { name: `Clínica ${n}`, key: `place-${n}`, maps_url: null, socials: [] },
    status: "new",
    selected: true,
    phone: `+55119999900${String(n).padStart(2, "0")}`,
    contact_id: null,
    lead_id: null,
    conversation_id: null,
    service_boundary: null,
    message_id: uuid(200 + n),
    ...extra,
  }) as unknown as Candidate;

type Dubl = {
  contatosConhecidos?: { id: string }[];
  contatoDaCampanha?: { id: string }[];
  negocioExistente?: { id: string } | null;
};
function databaseFalse(d: Dubl = {}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes("phone_number=any")) return { rows: d.contatosConhecidos ?? [] };
      if (sql.includes("source='prospecting' and source_metadata"))
        return { rows: d.contatoDaCampanha ?? [] };
      if (sql.includes("from crm_leads where"))
        return { rows: d.negocioExistente ? [d.negocioExistente] : [] };
      if (sql.includes("returning *"))
        return {
          rows: [
            {
              ...candidate(1),
              status: "queued",
              contact_id: CONTACT,
              lead_id: DEAL,
              conversation_id: CONVERSATION,
            },
          ],
        };
      return { rows: [] };
    }),
  };
  return { db: db as never, chamadas: calls };
}
const recorded = (calls: { sql: string }[], excerpt: string) =>
  calls.some((c) => c.sql.includes(excerpt));

beforeEach(() => {
  vi.clearAllMocks();
  m.contato.mockResolvedValue({ contact: { id: CONTACT } });
  m.negocio.mockResolvedValue({ id: DEAL });
  m.fronteira.mockResolvedValue({ conversation_id: CONVERSATION });
});

describe("the choice lives in the campaign configuration", () => {
  const without = { ...baseConfig };

  it("configuration recorded BEFORE the key exists remains `on_start` — updating does not change anyone", () => {
    expect(campaignConfigSchema.parse(without).funnel_entry).toBe("on_start");
  });

  it("accepts both modes and rejects any other value", () => {
    expect(campaignConfigSchema.safeParse({ ...without, funnel_entry: "on_send" }).success).toBe(true);
    expect(campaignConfigSchema.safeParse({ ...without, funnel_entry: "on_start" }).success).toBe(true);
    expect(campaignConfigSchema.safeParse({ ...without, funnel_entry: "depois" }).success).toBe(false);
  });
});

describe("queueCandidates: what happens when starting", () => {
  const queue = () => [
    candidate(1),
    candidate(2, { selected: false }),
    candidate(3, { phone: null }),
    candidate(4),
  ];

  it("`on_send`: NO registration is called; eligible companies only enter the queue", async () => {
    const { db, chamadas: calls } = databaseFalse();
    await enqueueCandidates(db, {} as never, ORG, campaign, configOnSend, queue());
    expect(m.contato).not.toHaveBeenCalled();
    expect(m.negocio).not.toHaveBeenCalled();
    expect(m.fronteira).not.toHaveBeenCalled();
    const enfileiradas = calls.filter((c) => c.sql.includes("set status='queued'"));
    expect(enfileiradas.map((c) => c.params[1])).toEqual([uuid(101), uuid(104)]);
    expect(
      recorded(calls, "set contact_id"),
      "no `on_send` a empresa não ganha contato ao entrar na fila",
    ).toBe(false);
  });

  it("`on_start`: contact, business and conversation are created for each eligible company (usual behavior)", async () => {
    const { db } = databaseFalse();
    await enqueueCandidates(db, {} as never, ORG, campaign, configOnStart, queue());
    expect(m.contato).toHaveBeenCalledTimes(2);
    expect(m.negocio).toHaveBeenCalledTimes(2);
    expect(m.fronteira).toHaveBeenCalledTimes(2);
  });

  it.each([
    { modo: "on_send", config: configOnSend },
    { modo: "on_start", config: configOnStart },
  ])(
    "`$modo`: the unmarked and the one without a phone saw 'Not approached' with the reason",
    async ({ config }) => {
      const { db, chamadas: calls } = databaseFalse();
      await enqueueCandidates(db, {} as never, ORG, campaign, config, queue());
      const puladas = calls
        .filter((c) => c.sql.includes("set status='skipped'"))
        .map((c) => [c.params[1], c.params[2]]);
      expect(puladas).toEqual([
        [uuid(102), "Not selected by the operator."],
        [uuid(103), "No valid Brazilian phone number."],
      ]);
    },
  );

  it.each([
    { modo: "on_send", config: configOnSend },
    { modo: "on_start", config: configOnStart },
  ])("`$modo`: phone number that is already a CRM contact is never run over", async ({ config }) => {
    const { db, chamadas: calls } = databaseFalse({ contatosConhecidos: [{ id: "alheio" }] });
    await enqueueCandidates(db, {} as never, ORG, campaign, config, [candidate(1)]);
    expect(m.contato).not.toHaveBeenCalled();
    expect(calls.find((c) => c.sql.includes("set status='skipped'"))?.params[2]).toBe(
      "Contact already exists in the CRM; conversation kept.",
    );
  });
});

describe("triarCandidato", () => {
  it("unknown phone number: follow, no contact from the campaign", async () => {
    const { db } = databaseFalse();
    expect(await triageCandidate(db, ORG, CAMPAIGN, candidate(1))).toEqual({
      contatoDaCampanha: null,
    });
  });

  it("contact that this SAME campaign already created in an interrupted execution is reused", async () => {
    const { db } = databaseFalse({
      contatosConhecidos: [{ id: CONTACT }],
      contatoDaCampanha: [{ id: CONTACT }],
    });
    expect(await triageCandidate(db, ORG, CAMPAIGN, candidate(1))).toEqual({
      contatoDaCampanha: CONTACT,
    });
  });

  it("contact from another source: skip, and the campaign contact query takes the campaign id and location", async () => {
    const { db, chamadas: calls } = databaseFalse({ contatosConhecidos: [{ id: "alheio" }] });
    expect(await triageCandidate(db, ORG, CAMPAIGN, candidate(1))).toEqual({
      motivo: "Contact already exists in the CRM; conversation kept.",
    });
    const owner = calls.find((c) => c.sql.includes("source='prospecting'"));
    expect(owner?.params).toEqual([ORG, "alheio", CAMPAIGN, "place-1"]);
  });

  it("`contact_id` filled in is not a free pass: if the phone finds ANOTHER contact, it skips", async () => {
    const { db } = databaseFalse({ contatosConhecidos: [{ id: "alheio" }] });
    expect(
      await triageCandidate(db, ORG, CAMPAIGN, candidate(1, { contact_id: CONTACT })),
    ).toEqual({ motivo: "Contact already exists in the CRM; conversation kept." });
  });

  it("control: `contact_id` filled in and the phone finds the SAME contact, continues with it", async () => {
    const { db } = databaseFalse({ contatosConhecidos: [{ id: CONTACT }] });
    expect(
      await triageCandidate(db, ORG, CAMPAIGN, candidate(1, { contact_id: CONTACT })),
    ).toEqual({ contatoDaCampanha: CONTACT });
  });

  it("without a phone: skip, and don't even consult the CRM", async () => {
    const { db, chamadas: calls } = databaseFalse();
    expect(await triageCandidate(db, ORG, CAMPAIGN, candidate(1, { phone: null }))).toEqual({
      motivo: "No valid Brazilian phone number.",
    });
    expect(calls).toHaveLength(0);
  });
});

describe("criarPegadaDoCandidato", () => {
  it("creates contact (with the legal basis), business in the entry and conversation stage, and returns the line already in the queue", async () => {
    const { db } = databaseFalse();
    const row = await createCandidateFootprint(
      db,
      {} as never,
      ORG,
      campaign,
      configOnSend,
      candidate(1),
      null,
    );
    expect(m.contato.mock.calls[0]?.[2]).toMatchObject({
      source: "prospecting",
      source_metadata: { campaign_id: CAMPAIGN, place_id: "place-1" },
      consent: { legitimate_interest: { ref: "LIA-teste" } },
    });
    expect(m.negocio.mock.calls[0]?.[2]).toMatchObject({
      stage_id: configOnSend.stage_id,
      contact_id: CONTACT,
      external_id: uuid(101),
    });
    expect(m.fronteira).toHaveBeenCalledWith({}, ORG, CONTACT, configOnSend.channel_session_id);
    expect(row).toMatchObject({ status: "queued", conversation_id: CONVERSATION });
  });

  it("contact registration goes through door `prospeccao`: the ONLY conversation is on the campaign channel", async () => {


    const { db } = databaseFalse();
    await createCandidateFootprint(db, {} as never, ORG, campaign, configOnSend, candidate(1), null);

    expect(m.contato.mock.calls[0]?.[4]).toEqual({ porta: "prospeccao" });
    expect(m.fronteira).toHaveBeenCalledTimes(1);
    expect(m.fronteira).toHaveBeenCalledWith({}, ORG, CONTACT, configOnSend.channel_session_id);
  });

  it("idempotent: campaign contact and deal that already exist are not created again", async () => {
    const { db } = databaseFalse({ negocioExistente: { id: DEAL } });
    await createCandidateFootprint(
      db,
      {} as never,
      ORG,
      campaign,
      configOnSend,
      candidate(1),
      CONTACT,
    );
    expect(m.contato).not.toHaveBeenCalled();
    expect(m.negocio).not.toHaveBeenCalled();
    expect(m.fronteira).toHaveBeenCalledTimes(1);
  });



  it("new contact is born with the candidate's links in the keys link_<type> (spec 26)", async () => {
    const { db } = databaseFalse();
    await createCandidateFootprint(
      db,
      {} as never,
      ORG,
      campaign,
      configOnSend,
      candidate(1, {
        data: {
          name: "Clínica 1",
          key: "place-1",
          maps_url: "https://maps.app.goo.gl/clinica1",
          socials: ["https://www.facebook.com/clinica1"],
          website: "https://www.instagram.com/clinica1/",
        },
      }),
      null,
    );
    expect(m.contato.mock.calls[0]?.[2].custom_fields).toEqual({
      link_facebook: "https://www.facebook.com/clinica1",
      link_instagram: "https://www.instagram.com/clinica1/",
      link_google_meu_negocio: "https://maps.app.goo.gl/clinica1",
    });
  });



  it("new contact is created with the segment copied from the search category", async () => {
    const { db } = databaseFalse();
    await createCandidateFootprint(
      db,
      {} as never,
      ORG,
      campaign,
      configOnSend,
      candidate(1, {
        data: {
          name: "Clínica 1",
          key: "place-1",
          category: " Dentista ",
          maps_url: "https://maps.app.goo.gl/clinica1",
          socials: [],
        },
      }),
      null,
    );
    expect(m.contato.mock.calls[0]?.[2].custom_fields).toEqual({
      link_google_meu_negocio: "https://maps.app.goo.gl/clinica1",
      segmento: "Dentista",
    });
  });

  it("⭐ organization with its own `segmento` contact field: the category is not copied", async () => {
    const { db } = databaseFalse();
    const settings = {
      fields: [
        {
          key: "segmento",
          label: "Segment",
          type: "text",
          escopo: "contato",
          padrao: "^(Varejo|Serviços|Indústria)$",
        },
      ],
    };
    const order = vi.fn(async () => ({ data: [{ settings }], error: null }));
    const admin = { from: vi.fn(() => ({ select: () => ({ eq: () => ({ order: order }) }) })) };
    await createCandidateFootprint(
      db,
      admin as never,
      ORG,
      campaign,
      configOnSend,
      candidate(1, {
        data: {
          name: "Clínica 1",
          key: "place-1",
          category: "Dentista",
          maps_url: "https://maps.app.goo.gl/clinica1",
          socials: [],
        },
      }),
      null,
    );
    expect(admin.from).toHaveBeenCalledWith("crm_pipelines");
    expect(order).toHaveBeenCalled();
    expect(m.contato.mock.calls[0]?.[2].custom_fields).toEqual({
      link_google_meu_negocio: "https://maps.app.goo.gl/clinica1",
    });
  });



  it("reused contact: does not recreate the contact and does not receive link updates in the approach (spec 26 §7.1)", async () => {
    const { db, chamadas: calls } = databaseFalse();
    await createCandidateFootprint(
      db,
      {} as never,
      ORG,
      campaign,
      configOnSend,
      candidate(1, {
        data: {
          name: "Clínica 1",
          key: "place-1",
          maps_url: null,
          socials: [],
          website: "https://www.clinica1.com.br/",
        },
      }),
      CONTACT,
    );
    expect(m.contato).not.toHaveBeenCalled();
    expect(calls.some((c) => c.sql.includes("update public.contacts"))).toBe(false);
  });
});

describe("prepareCandidatoNoEnvio: preparation for the company’s turn", () => {
  it("success: returns the line ready for sending", async () => {
    const { db } = databaseFalse();
    const row = await prepareCandidateAtSend(
      db,
      {} as never,
      campaign,
      configOnSend,
      candidate(1),
    );
    expect(row).toMatchObject({ conversation_id: CONVERSATION, contact_id: CONTACT });
  });

  it("phone number that became a contact midway: leaves the queue as 'Not addressed', only if it was still in the queue", async () => {
    const { db, chamadas: calls } = databaseFalse({ contatosConhecidos: [{ id: "alheio" }] });
    expect(
      await prepareCandidateAtSend(db, {} as never, campaign, configOnSend, candidate(1)),
    ).toBeNull();
    expect(m.contato).not.toHaveBeenCalled();
    const skipped = calls.find((c) => c.sql.includes("set status='skipped'"));
    expect(skipped?.sql).toContain("and status='queued'");
    expect(skipped?.params[2]).toBe("Contact already exists in the CRM; conversation kept.");
  });

  it("4xx refusal to register is HER: only mark this company as failed and continue", async () => {
    m.contato.mockRejectedValue(Object.assign(new Error("Invalid phone number."), { status: 422 }));
    const { db, chamadas: calls } = databaseFalse();
    expect(
      await prepareCandidateAtSend(db, {} as never, campaign, configOnSend, candidate(1)),
    ).toBeNull();
    const failed = calls.find((c) => c.sql.includes("set status='failed'"));
    expect(failed?.sql).toContain("and status='queued'");
    expect(String(failed?.params[2])).toContain("Invalid phone number.");
  });

  it("infrastructure failure DOES NOT mark the company: it goes up, and the campaign is paused", async () => {
    m.contato.mockRejectedValue(Object.assign(new Error("banco fora do ar"), { status: 503 }));
    const { db, chamadas: calls } = databaseFalse();
    await expect(
      prepareCandidateAtSend(db, {} as never, campaign, configOnSend, candidate(1)),
    ).rejects.toThrow("banco fora do ar");
    expect(recorded(calls, "set status='failed'")).toBe(false);
  });

  it("error without status also goes up: unclassified, failed closed", async () => {
    m.contato.mockRejectedValue(new Error("explodiu"));
    const { db, chamadas: calls } = databaseFalse();
    await expect(
      prepareCandidateAtSend(db, {} as never, campaign, configOnSend, candidate(1)),
    ).rejects.toThrow("explodiu");
    expect(recorded(calls, "set status='failed'")).toBe(false);
  });
});

describe("prepareCandidateOnSubmission: the edge cases the blind reviewer pointed out", () => {
  it("company PARTIALLY prepared (contact already connected, deal not yet): reuse the contact and only create the business", async () => {


    const { db } = databaseFalse({ contatosConhecidos: [{ id: CONTACT }] });
    const row = await prepareCandidateAtSend(
      db,
      {} as never,
      campaign,
      configOnSend,
      candidate(1, { contact_id: CONTACT }),
    );
    expect(m.contato, "o contato já existe: não se cria outro").not.toHaveBeenCalled();
    expect(m.negocio).toHaveBeenCalledTimes(1);
    expect(row).toMatchObject({ status: "queued", conversation_id: CONVERSATION });
  });

  it("4xx refusal of BUSINESS registration after the contact exists: the company fails, but the contact remains LINKED to the candidate (traceable by LGPD)", async () => {
    m.negocio.mockRejectedValue(Object.assign(new Error("Etapa inválida."), { status: 422 }));
    const { db, chamadas: calls } = databaseFalse();
    expect(
      await prepareCandidateAtSend(db, {} as never, campaign, configOnSend, candidate(1)),
    ).toBeNull();
    const called = calls.findIndex((c) => c.sql.includes("set contact_id=$3 where"));
    const failed = calls.findIndex((c) => c.sql.includes("set status='failed'"));
    expect(called, "o vínculo é gravado assim que o contato nasce").toBeGreaterThanOrEqual(0);
    expect(failed).toBeGreaterThan(called);
    expect(m.fronteira, "sem negócio não se abre conversa").not.toHaveBeenCalled();
  });

  it("name with ONE letter (the business schema requires two): only this company fails, and NOTHING is created before", async () => {
    const { db, chamadas: calls } = databaseFalse();
    const short = candidate(1);
    short.data = { ...short.data, name: "A" };
    expect(
      await prepareCandidateAtSend(db, {} as never, campaign, configOnSend, short),
    ).toBeNull();
    expect(
      m.contato,
      "a validação vem ANTES de qualquer escrita: sem contato órfão",
    ).not.toHaveBeenCalled();
    expect(m.negocio).not.toHaveBeenCalled();
    const failed = calls.find((c) => c.sql.includes("set status='failed'"));
    expect(failed?.sql).toContain("and status='queued'");
    expect(String(failed?.params[2])).toContain("This company's data doesn't pass the profile validation (for example, name too short).");
  });
});

type Call = { table: string; data: Record<string, unknown> };
function adminDoEngine(options: { regras: unknown[]; negocio: Record<string, unknown> | null }) {
  const record: { inserts: Call[]; updates: Call[]; rpcs: { fn: string; args: Record<string, unknown> }[] } = {
    inserts: [],
    updates: [],
    rpcs: [],
  };

  const list = (table: string, mode: string, data: Record<string, unknown> | null) => {
    if (table === "automation_rules" && mode === "select") return { data: options.regras, error: null };
    if (mode === "insert") {
      record.inserts.push({ table, data: data ?? {} });
      return { error: null };
    }
    if (mode === "update") {
      record.updates.push({ table, data: data ?? {} });
      return { error: null };
    }
    return { data: [], error: null };
  };

  const unique = (table: string, mode: string, data: Record<string, unknown> | null) => {
    if (table === "automation_rule_runs" && mode === "insert") {
      record.inserts.push({ table, data: data ?? {} });
      return { data: { id: "run-1" }, error: null };
    }
    if (table === "automation_rules" && mode === "select") return { data: { run_count: 0 }, error: null };
    if (table === "crm_leads" && mode === "select") return { data: options.negocio, error: null };
    return { data: null, error: null };
  };

  const admin = {
    from(table: string) {
      let mode: "select" | "insert" | "update" = "select";
      let payload: Record<string, unknown> | null = null;
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.insert = (d: Record<string, unknown>) => {
        mode = "insert";
        payload = d;
        return builder;
      };
      builder.update = (d: Record<string, unknown>) => {
        mode = "update";
        payload = d;
        return builder;
      };
      builder.eq = () => builder;
      builder.order = () => builder;
      builder.maybeSingle = async () => unique(table, mode, payload);
      builder.then = (onF: (v: unknown) => unknown, onR: (e: unknown) => unknown) =>
        Promise.resolve(list(table, mode, payload)).then(onF, onR);
      return builder;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      record.rpcs.push({ fn, args });


      if (fn === "fn_lead_adicionar_etiquetas") {
        const before = (options.negocio?.tags as string[] | undefined) ?? [];
        const added = [...new Set(args.p_etiquetas as string[])].filter((t) => !before.includes(t));
        return { data: { tags: [...before, ...added], adicionadas: added }, error: null };
      }
      return { data: null, error: null };
    },
  } as never;

  return { admin, ...record };
}

describe("the business that the campaign opens: the rule of `lead.created` RODA (#3072)", () => {
  const RULE = "0b110000-6666-4000-8000-000000000001";
  const RULE_SEPARATION = {
    id: RULE,
    name: "Separação do lead frio",
    conditions: [],
    actions: [{ type: "add_tag", config: { tags: ["lead-frio"] } }],
    trigger_config: null,
  };


  const eventDeal = (metadata: Record<string, unknown>): EventRow => ({
    id: "0b110000-7777-4000-8000-000000000001",
    organization_id: ORG,
    event_type: "lead.created",
    entity_kind: "crm_lead",
    entity_id: DEAL,
    payload: { pipeline_id: uuid(3), stage_id: uuid(4), title: "Clínica 1" },
    metadata,
    consumed_by: [],
    attempts: 0,
  });

  it("real path: the Prospecting stamp reaches the engine and the rule runs with the recorded effect", async () => {
    const { db } = databaseFalse();
    await createCandidateFootprint(db, {} as never, ORG, campaign, configOnSend, candidate(1), null);



    const ctxDeal = m.negocio.mock.calls[0]?.[1] as HandlerCtx;
    const metadata = {
      request_id: ctxDeal.requestId,
      actor_type: ctxDeal.actor.type,
      actor_id: ctxDeal.actor.id,
    };
    expect(metadata.actor_type).toBe("webhook_source");
    expect(metadata.actor_id).toBe(CAMPAIGN);

    const engine = adminDoEngine({
      regras: [RULE_SEPARATION],
      negocio: { id: DEAL, contact_id: CONTACT, pipeline_id: uuid(3), tags: [] },
    });
    const result = await runAutomationForEvent(engine.admin, eventDeal(metadata));

    expect(result.detail).not.toBe("caused_by_rule");
    expect(result).toEqual({ consumer_key: AUTOMATION_CONSUMER_KEY, status: "ok" });


    expect(metadata.request_id).toBe(prospectingRequest(CAMPAIGN));
    expect(String(metadata.request_id).startsWith("rule:")).toBe(false);


    const join = engine.rpcs.find((r) => r.fn === "fn_lead_adicionar_etiquetas");
    expect(join?.args).toMatchObject({ p_lead: DEAL, p_etiquetas: ["lead-frio"] });

    const ad = engine.rpcs.find((r) => r.fn === "emit_event");
    expect(ad?.args).toMatchObject({
      p_event_type: "lead.tag_added",
      p_metadata: { caused_by_rule: RULE },
    });

    expect(engine.inserts).toContainEqual({
      table: "automation_rule_runs",
      data: expect.objectContaining({ rule_id: RULE, status: "success" }),
    });
    expect(engine.updates).toContainEqual({
      table: "automation_rules",
      data: expect.objectContaining({ run_count: 1 }),
    });
  });

  it("CONTROL: `metadata.caused_by_rule` continues jumping (the anti-loop remains standing)", async () => {
    const engine = adminDoEngine({
      regras: [RULE_SEPARATION],
      negocio: { id: DEAL, contact_id: CONTACT, pipeline_id: uuid(3), tags: [] },
    });
    const result = await runAutomationForEvent(
      engine.admin,
      eventDeal({ request_id: prospectingRequest(CAMPAIGN), caused_by_rule: RULE }),
    );

    expect(result).toEqual({
      consumer_key: AUTOMATION_CONSUMER_KEY,
      status: "skipped",
      detail: "caused_by_rule",
    });
    expect(engine.rpcs, "evento pulado não grava NADA").toHaveLength(0);
    expect(engine.inserts).toHaveLength(0);
  });

  it("CONTROL: `request_id` = `rule:<uuid da REGRA>` keeps jumping — rule→rule chain goes out (spec:70)", async () => {
    const engine = adminDoEngine({
      regras: [RULE_SEPARATION],
      negocio: { id: DEAL, contact_id: CONTACT, pipeline_id: uuid(3), tags: [] },
    });


    const result = await runAutomationForEvent(engine.admin, eventDeal({ request_id: `rule:${RULE}` }));

    expect(result).toEqual({
      consumer_key: AUTOMATION_CONSUMER_KEY,
      status: "skipped",
      detail: "caused_by_rule",
    });
    expect(engine.rpcs).toHaveLength(0);
    expect(engine.inserts).toHaveLength(0);
  });
});

describe("without WhatsApp (lib/prospecting/whatsapp.ts): the product removes it, and the reason says so", () => {
  const withoutZap = (n: number, extra: Record<string, unknown> = {}) =>
    candidate(n, {
      data: {
        name: `Clínica ${n}`,
        key: `place-${n}`,
        maps_url: null,
        socials: [],
        whatsapp: { existe: false, verificado_em: "2026-11-02T12:00:00Z" },
      },
      ...extra,
    });

  it("triarCandidate: skips with the reason, without even consulting the CRM", async () => {
    const { db, chamadas: calls } = databaseFalse();
    expect(await triageCandidate(db, ORG, CAMPAIGN, withoutZap(1))).toEqual({
      motivo: "No WhatsApp on this number.",
    });
    expect(calls).toHaveLength(0);
  });

  it.each([
    { modo: "on_send", config: configOnSend },
    { modo: "on_start", config: configOnStart },
  ])(
    "`$modo`: the one unchecked for not having WhatsApp becomes 'Not approached' with THAT reason, not 'by the operator'",
    async ({ config }) => {
      const { db, chamadas: calls } = databaseFalse();

      await enqueueCandidates(db, {} as never, ORG, campaign, config, [
        withoutZap(1, { selected: false }),
        withoutZap(2),
        candidate(3),
      ]);
      const puladas = calls
        .filter((c) => c.sql.includes("set status='skipped'"))
        .map((c) => [c.params[1], c.params[2]]);
      expect(puladas).toEqual([
        [uuid(101), "No WhatsApp on this number."],
        [uuid(102), "No WhatsApp on this number."],
      ]);
    },
  );
});
