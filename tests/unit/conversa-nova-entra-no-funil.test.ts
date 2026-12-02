import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  abrirNegocioDaConversaNova,
  ORIGEM_DA_ENTRADA_AUTOMATICA,
} from "@/lib/leads/entrada-automatica-no-funil";
import { entradaAutomaticaNoFunilDeclarada } from "@/lib/schemas/settings";

const loggerWarn = vi.fn();
const loggerError = vi.fn();
vi.mock("@/lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: (...a: unknown[]) => loggerWarn(...(a as [])),
    error: (...a: unknown[]) => loggerError(...(a as [])),
  },
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const PIPELINE_ARCHIVED = "55555555-5555-4555-8555-555555555555";
const STAGE_ENTRY = "66666666-6666-4666-8666-666666666666";
const STAGE_OF_VERSION_PREVIOUS = "77777777-7777-4777-8777-777777777777";
const LEAD_NEW = "99999999-9999-4999-8999-999999999999";

interface Stage {
  id: string;
  pipeline_id: string;
  position: number;
  is_archived: boolean;
  is_won: boolean;
  is_lost: boolean;
}

let settingsOfOrg: unknown;
let stages: Stage[];
let contact: Record<string, unknown> | null;
let rpcReturns: string | null;

let writes: Array<{ tabela: string; op: string; dados: unknown }>;
let rpcs: Array<{ nome: string; args: Record<string, unknown> }>;
let consulted: string[];

interface Elo {
  select(columns?: string): Elo;
  eq(column: string, value: unknown): Elo;
  is(column: string, value: unknown): Elo;
  order(column: string, options?: { ascending?: boolean }): Elo;
  limit(n: number): Elo;
  maybeSingle(): Promise<{ data: unknown; error: { message: string } | null }>;
  insert(data: unknown): Promise<{ data: null; error: null }>;
}

function resolve(
  table: string,
  filters: Record<string, unknown>,
  orderLocal: string | null,
  limitLocal: number | null,
) {
  if (table === "organizations") {
    if (filters.id !== ORG) return null;
    return { settings: settingsOfOrg };
  }
  if (table === "crm_pipelines") {

    if (filters.is_default === true) {
      if (filters.is_archived === true) return null;
      return { id: PIPELINE, settings: null };
    }
    const find = [PIPELINE, PIPELINE_ARCHIVED].find((id) => id === filters.id);

    if (filters.id === PIPELINE_ARCHIVED && filters.is_archived !== true) return null;
    if (filters.id === PIPELINE && filters.is_archived === true) return null;
    if (!find) return null;
    return { id: find };
  }
  if (table === "crm_stages") {
    const candidatas = stages
      .filter(
        (e) =>
          e.pipeline_id === filters.pipeline_id &&
          (!( "id" in filters) || e.id === filters.id) &&
          e.is_archived === (filters.is_archived ?? false) &&
          e.is_won === (filters.is_won ?? false) &&
          e.is_lost === (filters.is_lost ?? false),
      )
      .sort((a, b) => (orderLocal === "position" ? a.position - b.position : 0));
    const first = limitLocal ? candidatas.slice(0, limitLocal)[0] : candidatas[0];
    return first ? { id: first.id } : null;
  }
  if (table === "contacts") {
    if (!contact || contact.id !== filters.id) return null;
    return contact;
  }
  if (table === "crm_leads") {

    return null;
  }

  return null;
}

function query(table: string): Elo {
  consulted.push(table);
  const filters: Record<string, unknown> = {};
  let orderLocal: string | null = null;
  let limitLocal: number | null = null;
  const elo: Elo = {
    select: () => elo,
    eq: (column, value) => {
      filters[column] = value;
      return elo;
    },
    is: (column, value) => {
      filters[column] = value;
      return elo;
    },
    order: (column) => {
      orderLocal = column;
      return elo;
    },
    limit: (n) => {
      limitLocal = n;
      return elo;
    },
    maybeSingle: async () => ({ data: resolve(table, filters, orderLocal, limitLocal), error: null }),
    insert: async (data) => {
      writes.push({ tabela: table, op: "insert", dados: data });
      return { data: null, error: null };
    },
  };
  return elo;
}

const admin = {
  from: (table: string) => query(table),
  rpc: async (name: string, args: Record<string, unknown>) => {
    rpcs.push({ nome: name, args });
    if (name === "fn_nascer_lead_da_conversa") return { data: rpcReturns, error: null };
    return { data: null, error: null };
  },
} as never;

const configured = { entrada_automatica_no_funil: { ativa: true } };

beforeEach(() => {
  vi.clearAllMocks();
  settingsOfOrg = null;
  stages = [
    {
      id: STAGE_ENTRY,
      pipeline_id: PIPELINE,
      position: 1,
      is_archived: false,
      is_won: false,
      is_lost: false,
    },
    {
      id: STAGE_OF_VERSION_PREVIOUS,
      pipeline_id: PIPELINE,
      position: 3,
      is_archived: false,
      is_won: false,
      is_lost: false,
    },
  ];
  contact = {
    id: CONTACT,
    display_name: "Ana Souza",
    name: null,
    phone_number: "5511999990000",
    is_blocked: false,
    is_personal: false,
  };
  rpcReturns = LEAD_NEW;
  writes = [];
  rpcs = [];
  consulted = [];
});

const conversation = { organizationId: ORG, contactId: CONTACT, conversationId: CONVERSATION };

const rpcDoBirth = () => rpcs.find((r) => r.nome === "fn_nascer_lead_da_conversa");

describe("new conversation enters the funnel", () => {
  it("organization with linked entry: the business is born, linked to the contact", async () => {
    settingsOfOrg = configured;

    const r = await abrirNegocioDaConversaNova(admin, conversation);

    expect(r).toEqual({
      criado: true,
      leadId: LEAD_NEW,
      pipelineId: PIPELINE,
      stageId: STAGE_ENTRY,
    });
    const call = rpcDoBirth();
    expect(call?.args).toMatchObject({
      p_org: ORG,
      p_contact: CONTACT,
      p_pipeline: PIPELINE,
      p_source: ORIGEM_DA_ENTRADA_AUTOMATICA.source,
    });
    expect(call?.args.p_source_metadata).toMatchObject({});
    expect(writes).toHaveLength(1);
    expect(writes[0]?.tabela).toBe("crm_lead_activities");
    expect(writes[0]?.dados).toMatchObject({
      lead_id: LEAD_NEW,
      contact_id: CONTACT,
      type: "lead_created",
      source_module: "canal.ingest",
      source_id: CONVERSATION,
      actor_kind: "system",
    });
    expect(rpcs.map((x) => x.nome)).toContain("emit_event");
  });

  it("organization WITHOUT configuration: no business and NO writing (slice control)", async () => {
    settingsOfOrg = null;

    const r = await abrirNegocioDaConversaNova(admin, conversation);

    expect(r).toEqual({ criado: false, motivo: "nao_configurado" });
    expect(rpcs).toHaveLength(0);
    expect(writes).toHaveLength(0);
    expect(consulted).toEqual(["organizations"]);
  });

  it("setting OFF (with funnel and step from a previous version saved): no business", async () => {
    settingsOfOrg = {
      entrada_automatica_no_funil: { ativa: false, pipeline_id: PIPELINE, stage_id: STAGE_OF_VERSION_PREVIOUS },
    };

    const r = await abrirNegocioDaConversaNova(admin, conversation);

    expect(r).toEqual({ criado: false, motivo: "nao_configurado" });
    expect(rpcs).toHaveLength(0);
    expect(writes).toHaveLength(0);
  });

  it("on WITHOUT chosen funnel creates the card at the input destination — option (a)", async () => {
    settingsOfOrg = { entrada_automatica_no_funil: { ativa: true, pipeline_id: null } };

    const r = await abrirNegocioDaConversaNova(admin, conversation);

    expect(r).toEqual({
      criado: true,
      leadId: LEAD_NEW,
      pipelineId: PIPELINE,
      stageId: STAGE_ENTRY,
    });
    expect(rpcDoBirth()?.args).toMatchObject({ p_pipeline: PIPELINE });
  });

  it("contact that already has an open business: does not duplicate", async () => {
    settingsOfOrg = configured;

    const adminWithLead = {
      ...(admin as Record<string, unknown>),
      from: (table: string) => {
        if (table === "crm_leads") {
          interface LeadElo {
            select(columns?: string): LeadElo;
            eq(column: string, value: unknown): LeadElo;
            limit(n: number): LeadElo;
            maybeSingle(): Promise<{ data: { id: string } | null; error: null }>;
          }
          const elo = {} as LeadElo;
          elo.select = () => elo;
          elo.eq = () => elo;
          elo.limit = () => elo;
          elo.maybeSingle = async () => ({ data: { id: "existente" }, error: null });
          return elo;
        }
        return query(table);
      },
    } as never;
    rpcReturns = LEAD_NEW;

    const r = await abrirNegocioDaConversaNova(adminWithLead, conversation);

    expect(r).toEqual({ criado: false, motivo: "ja_existe" });
  });

  it("blocked contact: does not become an opportunity", async () => {
    settingsOfOrg = configured;
    contact = { ...(contact as Record<string, unknown>), is_blocked: true };

    const r = await abrirNegocioDaConversaNova(admin, conversation);

    expect(r).toEqual({ criado: false, motivo: "contato_bloqueado" });
    expect(rpcs).toHaveLength(0);
  });

  it("personal contact: does not become an opportunity (spec 21)", async () => {
    settingsOfOrg = configured;
    contact = { ...(contact as Record<string, unknown>), is_personal: true };

    const r = await abrirNegocioDaConversaNova(admin, conversation);

    expect(r).toEqual({ criado: false, motivo: "contato_pessoal" });
    expect(rpcs).toHaveLength(0);
  });

  it("internal contact (team): DOES NOT get a card — the case that the maintainer measured", async () => {
    settingsOfOrg = {
      ...configured,
      crm: { internal_contact_tags: ["equipe"] },
    };
    contact = {
      ...(contact as Record<string, unknown>),
      tags: ["equipe"],
    };

    const r = await abrirNegocioDaConversaNova(admin, conversation);

    expect(r).toEqual({ criado: false, motivo: "contato_interno" });
    expect(rpcs).toHaveLength(0);
  });

  it("contact without name or telephone number: the title tells where it came from", async () => {
    settingsOfOrg = configured;
    contact = {
      id: CONTACT,
      display_name: null,
      name: null,
      phone_number: null,
      is_blocked: false,
      is_personal: false,
    };

    await abrirNegocioDaConversaNova(admin, conversation);

    expect(rpcDoBirth()?.args.p_title).toBe(
      `New contact via ${ORIGEM_DA_ENTRADA_AUTOMATICA.rotulo}`,
    );
  });

  it("registration beats payload: message without a name does not rename who the CRM knows", async () => {
    settingsOfOrg = configured;

    await abrirNegocioDaConversaNova(admin, { ...conversation, nomeDoContato: "~5511999990000" });

    expect(rpcDoBirth()?.args.p_title).toBe("Ana Souza");
  });

  it("reading the settings that fails does not launch: it returns an error and the conversation continues", async () => {
    const adminWithFailure = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: { message: "timeout" } }),
          }),
        }),
      }),
      rpc: async () => {
        throw new Error("não deveria chamar rpc");
      },
    } as never;

    const r = await abrirNegocioDaConversaNova(adminWithFailure, conversation);

    expect(r).toMatchObject({ criado: false, motivo: "erro" });
    expect(loggerWarn).toHaveBeenCalled();
  });
});

describe("the reasons for the birth reach whoever calls", () => {


  it.each([
    [{ criado: false, motivo: "pos_venda", detalhe: "comprou há 2 dias" }],
    [{ criado: false, motivo: "contato_da_equipe" }],
    [{ criado: false, motivo: "reaberto", detalhe: "janela de 3 dias", leadId: LEAD_NEW }],
  ])("%o", async (doBirth) => {
    vi.resetModules();
    vi.doMock("@/lib/leads/nascimento-do-lead", () => ({
      garantirLeadDaConversa: async () => doBirth,
    }));
    settingsOfOrg = configured;

    const mod = await import("@/lib/leads/entrada-automatica-no-funil");
    const r = await mod.abrirNegocioDaConversaNova(admin, conversation);

    expect(r).toEqual(doBirth);
    vi.doUnmock("@/lib/leads/nascimento-do-lead");
    vi.resetModules();
  });
});

describe("reading the organization's jsonb", () => {
  it("missing, empty or crooked is OFF — never launches", () => {
    for (const settings of [null, undefined, {}, { entrada_automatica_no_funil: null }, "lixo", 42]) {
      expect(entradaAutomaticaNoFunilDeclarada(settings)).toEqual({ ativa: false });
    }
  });

  it("only the explicit `true` connects", () => {
    expect(
      entradaAutomaticaNoFunilDeclarada({
        entrada_automatica_no_funil: { ativa: "true", pipeline_id: PIPELINE },
      }),
    ).toEqual({ ativa: false });
    expect(
      entradaAutomaticaNoFunilDeclarada({
        entrada_automatica_no_funil: { ativa: true, pipeline_id: PIPELINE },
      }).ativa,
    ).toBe(true);
  });

  it("funnel and stage from a previous version are ignored: they do not choose destination or disconnect", () => {
    expect(
      entradaAutomaticaNoFunilDeclarada({
        entrada_automatica_no_funil: { ativa: true, pipeline_id: PIPELINE, stage_id: "primeira" },
      }),
    ).toEqual({ ativa: true });
  });
});

describe("slice scope controls", () => {
  it("the WEBHOOK remains the same: source capture does not pass through this port", async () => {
    const { readFile } = await import("node:fs/promises");
    const route = await readFile("app/api/v1/webhooks/in/[token]/route.ts", "utf8");
    expect(route).not.toContain("entrada-automatica-no-funil");
    expect(route).toContain("pipeline_id: source.default_pipeline_id");
    expect(route).toContain("stage_id: source.default_stage_id");
  });

  it("whoever opens a conversation DOES NOT break when the entry into the funnel overflows (attendant, cron and AI agent)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/atendimento/origem", () => ({
      beginServiceAtOrigin: async () => ({ conversation_id: CONVERSATION }),
    }));
    vi.doMock("@/lib/leads/entrada-automatica-no-funil", () => ({
      abrirNegocioDaConversaNova: async () => {
        throw new Error("boom");
      },
    }));
    vi.doMock("@/lib/logger", () => ({
      logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: (...a: unknown[]) => loggerError(...(a as [])),
      },
    }));

    const { ensureConversation } = await import("@/lib/automation/start-conversation");
    const id = await ensureConversation({} as never, ORG, CONTACT, "sessao-1");
    expect(id).toBe(CONVERSATION);
    expect(loggerError).toHaveBeenCalled();
    vi.doUnmock("@/lib/atendimento/origem");
    vi.doUnmock("@/lib/leads/entrada-automatica-no-funil");
    vi.doUnmock("@/lib/logger");
    vi.resetModules();
  });
});