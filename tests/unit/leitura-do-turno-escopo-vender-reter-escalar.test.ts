import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/calendar/consulta", async (original) => ({
  ...(await original<typeof import("@/lib/calendar/consulta")>()),
  listAppointments: vi.fn(),
}));
vi.mock("@/lib/followup/retorno-crm", async (original) => ({
  ...(await original<typeof import("@/lib/followup/retorno-crm")>()),
  listCallbacksInCrm: vi.fn(),
}));
vi.mock("@/lib/escalation/continuidade", () => ({
  readHumanContinuity: vi.fn().mockResolvedValue({
    houveAtendimentoHumano: false,
    resumo: null,
    pendenciaComOCliente: null,
    decisoes: [],
  }),
}));

const { listAppointments: listAppointments } = await import("@/lib/calendar/consulta");
const { listCallbacksInCrm: listReturnsInCrm } = await import("@/lib/followup/retorno-crm");
const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");

const ORG = "11111111-1111-4111-8111-111111111111";
const OF_CONVERSATION = "22222222-2222-4222-8222-222222222222";
const OF_OTHER_CUSTOMER = "66666666-6666-4666-8666-666666666666";
const NONEXISTENT = "99999999-9999-4999-8999-999999999999";
const DEAL_SHIFT = "33333333-3333-4333-8333-333333333333";
const DEAL_OF_B = "44444444-4444-4444-8444-444444444444";
const DEAL_OF_B_2 = "45444444-4444-4444-8444-444444444444";
const PIPELINE = "77777777-7777-4777-8777-777777777777";
const CONVERSATION_SHIFT = "aaaaaaaa-1111-4111-8111-111111111111";
const CONVERSATION_OF_B = "aaaaaaaa-2222-4222-8222-222222222222";
const CASE_SHIFT = "bbbbbbbb-1111-4111-8111-111111111111";
const CASE_OF_B = "bbbbbbbb-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;
interface Query {
  tabela: string;
  filtros: Record<string, unknown>;
}

function databaseFalse(tables: Record<string, Row[]>) {
  const queries: Query[] = [];
  const from = (table: string) => {
    const record: Query = { tabela: table, filtros: {} };
    queries.push(record);
    let rows = [...(tables[table] ?? [])];
    let limit: number | undefined;
    let onlyCount = false;
    const answer = () => ({
      data: onlyCount ? null : rows.slice(0, limit),
      count: rows.length,
      error: null,
    });
    const target: Record<string, unknown> = {
      select: (cLocal?: string, o?: { head?: boolean }) => {
        if (o?.head) onlyCount = true;
        return chain;
      },
      eq: (column: string, value: unknown) => {
        record.filtros[column] = value;
        rows = rows.filter((l) => l[column] === value);
        return chain;
      },
      in: (column: string, values: unknown[]) => {
        rows = rows.filter((l) => values.includes(l[column]));
        return chain;
      },
      is: (column: string, value: unknown) => {
        rows = rows.filter((l) => (l[column] ?? null) === value);
        return chain;
      },
      limit: (n: number) => {
        limit = n;
        return chain;
      },
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      single: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
        Promise.resolve(answer()).then(ok, failure),
    };
    const chain: unknown = new Proxy(target, {
      get: (t, p: string) => (p in t ? t[p] : () => chain),
    });
    return chain;
  };
  return {
    from,
    consultas: queries,
    auth: { admin: { getUserById: () => Promise.resolve({ data: { user: null }, error: null }) } },
  };
}

let supabase = databaseFalse({});

async function run(name: string, args: Record<string, unknown>, contactShift?: string) {
  const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
  const tools = pickToolsFromMcp({
    toolIds: [name],
    auth: {
      organizationId: ORG,
      role: "ai_operator",
      scopes: ["mcp:read", "mcp:write"],
      actor: actor,
      apiTokenId: "tok-1",
    },
    ctx: {
      organizationId: ORG,
      role: "ai_operator",
      actor: actor,
      apiTokenId: "tok-1",
      requestId: "req-1",
      supabase,
    },
    supabase,
    pipelineIds: [PIPELINE],
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    ...(contactShift ? { contatoDoTurno: contactShift } : {}),
  } as never);
  return (await tools[name]!.execute!(args, { toolCallId: "c1", messages: [] } as never)) as Record<
    string,
    unknown
  >;
}

const refusal = (r: unknown) => ({
  permitido: (r as { permitido?: unknown }).permitido,
  motivo: (r as { motivo?: unknown }).motivo,
});

const deal = (id: string, contact: string | null, over: Row = {}): Row => ({
  id,
  organization_id: ORG,
  contact_id: contact,
  title: `negócio ${id.slice(0, 4)}`,
  status: "open",
  pipeline_id: PIPELINE,
  stage_id: null,
  owner_user_id: null,
  owner_agent_id: null,
  last_activity_at: "2020-01-01T00:00:00Z",
  created_at: "2020-01-01T00:00:00Z",
  ...over,
});

beforeEach(() => {
  vi.mocked(listAppointments)
    .mockReset()
    .mockResolvedValue({ ok: true, agendamentos: [], proximo: null } as never);
  vi.mocked(listReturnsInCrm)
    .mockReset()
    .mockResolvedValue({ ok: true, alvo: { contactId: OF_CONVERSATION, leadId: null }, retornos: [] } as never);
});

describe("crm_list_leads: only deals from the shift contact, filtered before the limit", () => {


  const tables = () => ({
    crm_leads: [deal(DEAL_OF_B, OF_OTHER_CUSTOMER), deal(DEAL_OF_B_2, OF_OTHER_CUSTOMER), deal(DEAL_SHIFT, OF_CONVERSATION)],
  });

  it("⭐ with a shift, no business from another client leaves, and the one on the shift leaves even with a limit of 1", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_list_leads", { limit: 1 }, OF_CONVERSATION);
    const leads = r.leads as Row[];
    expect(leads.map((l) => l.id)).toEqual([DEAL_SHIFT]);
  });

  it("CONTROL: without shift, the organization's listing continues as before", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_list_leads", { limit: 5 });
    expect((r.leads as Row[]).map((l) => l.id)).toContain(DEAL_OF_B);
  });
});

describe("crm_get_lead: a refusal only for another customer and for non-existent", () => {
  const tables = () => ({
    crm_leads: [deal(DEAL_OF_B, OF_OTHER_CUSTOMER), deal(DEAL_SHIFT, OF_CONVERSATION)],
  });

  it("⭐ another client's business is declined, and nothing comes of it", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_get_lead", { lead_id: DEAL_OF_B }, OF_CONVERSATION);
    expect(refusal(r)).toEqual({ permitido: false, motivo: "fora_da_conversa" });
    expect(JSON.stringify(r)).not.toContain(OF_OTHER_CUSTOMER);
  });

  it("⭐ non-existent and from another client give the SAME response, byte for byte", async () => {
    supabase = databaseFalse(tables());
    const ofOther = await run("crm_get_lead", { lead_id: DEAL_OF_B }, OF_CONVERSATION);
    const nonexistent = await run("crm_get_lead", { lead_id: NONEXISTENT }, OF_CONVERSATION);
    expect(JSON.stringify(nonexistent)).toBe(JSON.stringify(ofOther));
  });

  it("shift contact business opens", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_get_lead", { lead_id: DEAL_SHIFT }, OF_CONVERSATION);
    expect((r.lead as Row).id).toBe(DEAL_SHIFT);
  });

  it("CONTROL: without a shift, any business in the organization opens", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_get_lead", { lead_id: DEAL_OF_B });
    expect((r.lead as Row).id).toBe(DEAL_OF_B);
  });
});

describe("crm_list_appointments: the agenda, in turn, is that of the conversation contact", () => {
  const tables = () => ({
    crm_leads: [deal(DEAL_OF_B, OF_OTHER_CUSTOMER), deal(DEAL_SHIFT, OF_CONVERSATION)],
  });
  const PERIOD = { de: "2026-10-01T00:00:00-03:00", ate: "2026-10-08T00:00:00-03:00" };

  it("⭐ the entire organization period becomes the shift contact period", async () => {
    supabase = databaseFalse(tables());
    await run("crm_list_appointments", PERIOD, OF_CONVERSATION);
    expect(vi.mocked(listAppointments).mock.calls[0]![2]).toMatchObject({ contactId: OF_CONVERSATION });
  });

  it("⭐ contact_id of another customer is declined and the agenda is not read", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_list_appointments", { contact_id: OF_OTHER_CUSTOMER }, OF_CONVERSATION);
    expect(refusal(r)).toEqual({ permitido: false, motivo: "fora_da_conversa" });
    expect(listAppointments).not.toHaveBeenCalled();
  });

  it("⭐ lead_id from another customer and non-existent lead_id: the SAME refusal", async () => {
    supabase = databaseFalse(tables());
    const ofOther = await run("crm_list_appointments", { lead_id: DEAL_OF_B }, OF_CONVERSATION);
    const nonexistent = await run("crm_list_appointments", { lead_id: NONEXISTENT }, OF_CONVERSATION);
    expect(refusal(ofOther)).toEqual({ permitido: false, motivo: "fora_da_conversa" });
    expect(JSON.stringify(nonexistent)).toBe(JSON.stringify(ofOther));
    expect(listAppointments).not.toHaveBeenCalled();
  });

  it("the business of the shift contact list, within the contact", async () => {
    supabase = databaseFalse(tables());
    await run("crm_list_appointments", { lead_id: DEAL_SHIFT }, OF_CONVERSATION);
    expect(vi.mocked(listAppointments).mock.calls[0]![2]).toMatchObject({
      contactId: OF_CONVERSATION,
      leadId: DEAL_SHIFT,
    });
  });

  it("CONTROL: without shift, the period covers the organization", async () => {
    supabase = databaseFalse(tables());
    await run("crm_list_appointments", PERIOD);
    expect(vi.mocked(listAppointments).mock.calls[0]![2]).toMatchObject({ contactId: null });
  });
});

describe("crm_search_contacts: shift contact is filtered BEFORE the page", () => {
  const contact = (id: string, name: string): Row => ({
    id,
    organization_id: ORG,
    kind: "person",
    is_merged_into: null,
    is_personal: false,
    name: name,
    phone_number: null,
    email: null,
    tags: [],
  });


  const tables = () => ({
    contacts: [contact(OF_OTHER_CUSTOMER, "Maria B"), contact(OF_CONVERSATION, "Maria A")],
  });

  it("⭐ with limit 1, the shift contact comes even when another matches before", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_search_contacts", { query: "Maria", limit: 1 }, OF_CONVERSATION);
    expect((r.contacts as Row[]).map((c) => c.id)).toEqual([OF_CONVERSATION]);
  });

  it("CONTROL: without shift, the search reaches the organization", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_search_contacts", { query: "Maria", limit: 5 });
    expect((r.contacts as Row[]).map((c) => c.id)).toEqual([OF_OTHER_CUSTOMER, OF_CONVERSATION]);
  });
});

describe("crm_list_followups: the returns, in turn, are those of the conversation contact", () => {
  const tables = () => ({
    crm_leads: [deal(DEAL_OF_B, OF_OTHER_CUSTOMER), deal(DEAL_SHIFT, OF_CONVERSATION)],
  });

  it("⭐ no target, uses turn contact", async () => {
    supabase = databaseFalse(tables());
    await run("crm_list_followups", {}, OF_CONVERSATION);
    expect(vi.mocked(listReturnsInCrm).mock.calls[0]![1]).toEqual({
      leadId: null,
      contactId: OF_CONVERSATION,
    });
  });

  it("⭐ contact_id of another customer is declined and nothing is read", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_list_followups", { contact_id: OF_OTHER_CUSTOMER }, OF_CONVERSATION);
    expect(refusal(r)).toEqual({ permitido: false, motivo: "fora_da_conversa" });
    expect(listReturnsInCrm).not.toHaveBeenCalled();
  });

  it("⭐ lead_id from another customer and non-existent lead_id: the SAME refusal", async () => {
    supabase = databaseFalse(tables());
    const ofOther = await run("crm_list_followups", { lead_id: DEAL_OF_B }, OF_CONVERSATION);
    const nonexistent = await run("crm_list_followups", { lead_id: NONEXISTENT }, OF_CONVERSATION);
    expect(refusal(ofOther)).toEqual({ permitido: false, motivo: "fora_da_conversa" });
    expect(JSON.stringify(nonexistent)).toBe(JSON.stringify(ofOther));
    expect(listReturnsInCrm).not.toHaveBeenCalled();
  });

  it("CONTROL: without a turn, the requested target continues as it came", async () => {
    supabase = databaseFalse(tables());
    await run("crm_list_followups", { contact_id: OF_OTHER_CUSTOMER });
    expect(vi.mocked(listReturnsInCrm).mock.calls[0]![1]).toEqual({
      leadId: null,
      contactId: OF_OTHER_CUSTOMER,
    });
  });
});

describe("crm_list_at_risk_leads: the radar, in turn, only covers the contact in the conversation", () => {
  const PROPOSAL_OF_B = "dddddddd-2222-4222-8222-222222222222";
  const tables = () => ({
    crm_leads: [deal(DEAL_OF_B, OF_OTHER_CUSTOMER), deal(DEAL_SHIFT, OF_CONVERSATION)],
    organizations: [{ id: ORG, settings: {} }],
    contacts: [
      { id: OF_OTHER_CUSTOMER, organization_id: ORG, name: "Bruno" },
      { id: OF_CONVERSATION, organization_id: ORG, name: "Ana" },
    ],
    demandas: [
      {
        id: "dem-b",
        organization_id: ORG,
        lead_id: null,
        contact_id: OF_OTHER_CUSTOMER,
        aberta_em: "2020-01-01T00:00:00Z",
        origem: "whatsapp",
        fechada_em: null,
        proximo_passo: null,
        contacts: { name: "Bruno" },
      },
    ],
    crm_proposals: [
      {
        id: PROPOSAL_OF_B,
        organization_id: ORG,
        lead_id: DEAL_OF_B,
        contact_id: OF_OTHER_CUSTOMER,
        titulo: "Proposta do Bruno",
        status: "rascunho",
        created_at: "2020-01-01T00:00:00Z",
      },
    ],
    agent_inbox_items: [
      { organization_id: ORG, kind: "proposta_pronta_para_revisao", status: "open", ref_id: PROPOSAL_OF_B },
    ],
  });

  it("⭐ with shift, nothing from another client leaves — business, demand or proposal", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_list_at_risk_leads", { limit: 50 }, OF_CONVERSATION);
    const text = JSON.stringify(r);
    expect(text).not.toContain(OF_OTHER_CUSTOMER);
    expect(text).not.toContain("Bruno");
    expect((r.items as Row[]).map((i) => i.lead_id ?? i.id)).toContain(DEAL_SHIFT);
  });

  it("⭐ the contact goes IN CONSULTATION of the three sources, and not afterwards", async () => {
    supabase = databaseFalse(tables());
    await run("crm_list_at_risk_leads", { limit: 50 }, OF_CONVERSATION);
    for (const table of ["crm_leads", "demandas", "crm_proposals"]) {
      const query = supabase.consultas.find(
        (c) => c.tabela === table && c.filtros["contact_id"] !== undefined,
      );
      expect(query?.filtros["contact_id"], table).toBe(OF_CONVERSATION);
    }
  });

  it("⭐ proposal from the shift contact in a business that was passed on to another client is not subject to review", async () => {
    const PROPOSAL_OLD = "dddddddd-3333-4333-8333-333333333333";
    const t = tables();
    t.crm_proposals.push({
      id: PROPOSAL_OLD,
      organization_id: ORG,
      lead_id: DEAL_OF_B,
      contact_id: OF_CONVERSATION,
      titulo: "Proposta antiga da Ana",
      status: "rascunho",
      created_at: "2020-01-02T00:00:00Z",
    });
    t.agent_inbox_items.push({
      organization_id: ORG,
      kind: "proposta_pronta_para_revisao",
      status: "open",
      ref_id: PROPOSAL_OLD,
    });
    supabase = databaseFalse(t);
    const r = await run("crm_list_at_risk_leads", { limit: 50 }, OF_CONVERSATION);
    expect(r.propostas_esperando_revisao).toEqual([]);
    expect(JSON.stringify(r)).not.toContain(DEAL_OF_B);
  });

  it("CONTROL: without shifts, the radar covers the organization", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_list_at_risk_leads", { limit: 50 });
    expect(JSON.stringify(r)).toContain(OF_OTHER_CUSTOMER);
  });
});

describe("crm_list_human_cases / crm_get_human_case: only cases from the shift contact", () => {
  const caseValue = (id: string, conversation: string, titulo: string): Row => ({
    id,
    organization_id: ORG,
    conversation_id: conversation,
    title: titulo,
    summary: titulo,
    blocker: "x",
    status: "awaiting_human",
    kind: "outro",
    opened_at: "2026-10-01T00:00:00Z",
  });
  const tables = () => ({
    conversations: [
      { id: CONVERSATION_OF_B, organization_id: ORG, contact_id: OF_OTHER_CUSTOMER },
      { id: CONVERSATION_SHIFT, organization_id: ORG, contact_id: OF_CONVERSATION },
    ],
    agent_cases: [caseValue(CASE_OF_B, CONVERSATION_OF_B, "caso do Bruno"), caseValue(CASE_SHIFT, CONVERSATION_SHIFT, "caso da Ana")],
    agent_case_events: [],
  });

  it("⭐ the list and open_count are from the shift contact", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_list_human_cases", { state: "abertos", limit: 20 }, OF_CONVERSATION);
    expect((r.cases as Row[]).map((c) => c.id)).toEqual([CASE_SHIFT]);
    expect(r.open_count).toBe(1);
  });

  it("⭐ case of another client and non-existent case: the SAME refusal", async () => {
    supabase = databaseFalse(tables());
    const ofOther = await run("crm_get_human_case", { case_id: CASE_OF_B }, OF_CONVERSATION);
    const nonexistent = await run("crm_get_human_case", { case_id: NONEXISTENT }, OF_CONVERSATION);
    expect(refusal(ofOther)).toEqual({ permitido: false, motivo: "fora_da_conversa" });
    expect(JSON.stringify(nonexistent)).toBe(JSON.stringify(ofOther));
    expect(JSON.stringify(ofOther)).not.toContain("Bruno");
  });

  it("shift contact case opens", async () => {
    supabase = databaseFalse(tables());
    const r = await run("crm_get_human_case", { case_id: CASE_SHIFT }, OF_CONVERSATION);
    expect(r.id).toBe(CASE_SHIFT);
  });

  it("CONTROL: without shift, the entire queue and any case remain visible", async () => {
    supabase = databaseFalse(tables());
    const list = await run("crm_list_human_cases", { state: "abertos", limit: 20 });
    expect(list.open_count).toBe(2);
    const oneCase = await run("crm_get_human_case", { case_id: CASE_OF_B });
    expect(oneCase.id).toBe(CASE_OF_B);
  });
});
