import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));

const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");
const { allTools, getToolByName } = await import("@/lib/mcp/tools");
const { catalogEntry } = await import("@/lib/mcp/tools/catalog");
const { ESCOPO_DAS_ESCRITAS: SCOPE_OF_WRITES, escritaCabeNoTurno: writeFitsInShift } = await import("@/lib/ai/runtime/escopo-das-escritas");
const { MODULOS_OPCIONAIS: MODULES_OPTIONAL } = await import("@/lib/instalacao/modulos");
const { CAPACIDADES_DA_ORGANIZACAO: CAPABILITIES_OF_ORGANIZATION } = await import("@/lib/organizacao/capacidades");

const ORG = "11111111-1111-4111-8111-111111111111";
const SHIFT = "22222222-2222-4222-8222-222222222222";
const OF_B = "66666666-6666-4666-8666-666666666666";
const NONEXISTENT = "99999999-9999-4999-8999-999999999999";
const PIPELINE = "77777777-7777-4777-8777-777777777777";
const DEAL_SHIFT = "33333333-3333-4333-8333-333333333333";
const DEAL_OF_B = "44444444-4444-4444-8444-444444444444";
const CONVERSATION_SHIFT = "aaaaaaaa-1111-4111-8111-111111111111";
const CONVERSATION_OF_B = "aaaaaaaa-2222-4222-8222-222222222222";
const COMMITMENT_SHIFT = "cccccccc-1111-4111-8111-111111111111";
const COMMITMENT_OF_B = "cccccccc-2222-4222-8222-222222222222";
const RETURN_SHIFT = "dddddddd-1111-4111-8111-111111111111";
const RETURN_OF_B = "dddddddd-2222-4222-8222-222222222222";
const CASE_SHIFT = "bbbbbbbb-1111-4111-8111-111111111111";
const CASE_OF_B = "bbbbbbbb-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;

const TABLES: Record<string, Row[]> = {
  conversations: [
    { id: CONVERSATION_OF_B, organization_id: ORG, contact_id: OF_B },
    { id: CONVERSATION_SHIFT, organization_id: ORG, contact_id: SHIFT },
  ],
  calendar_appointments: [
    { id: COMMITMENT_OF_B, organization_id: ORG, contact_id: OF_B },
    { id: COMMITMENT_SHIFT, organization_id: ORG, contact_id: SHIFT },
  ],
  cron_jobs: [
    { id: RETURN_OF_B, organization_id: ORG, contact_id: OF_B, kind: "at", job_kind: "followup_turn" },
    { id: RETURN_SHIFT, organization_id: ORG, contact_id: SHIFT, kind: "at", job_kind: "followup_turn" },
  ],
  agent_cases: [
    { id: CASE_OF_B, organization_id: ORG, conversation_id: CONVERSATION_OF_B },
    { id: CASE_SHIFT, organization_id: ORG, conversation_id: CONVERSATION_SHIFT },
  ],
  crm_leads: [
    { id: DEAL_OF_B, organization_id: ORG, contact_id: OF_B, pipeline_id: PIPELINE, status: "open", last_activity_at: "2020-01-01T00:00:00Z", created_at: "2020-01-01T00:00:00Z" },
    { id: DEAL_SHIFT, organization_id: ORG, contact_id: SHIFT, pipeline_id: PIPELINE, status: "open", last_activity_at: "2020-01-01T00:00:00Z", created_at: "2020-01-01T00:00:00Z" },
  ],
};


function databaseFalse() {
  let queries = 0;
  const from = (table: string) => {
    queries++;
    let rows = [...(TABLES[table] ?? [])];
    const target: Record<string, unknown> = {
      eq: (column: string, value: unknown) => {
        rows = rows.filter((l) => l[column] === value);
        return chain;
      },
      in: (column: string, values: unknown[]) => {
        rows = rows.filter((l) => values.includes(l[column]));
        return chain;
      },
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(ok, failure),
    };
    const chain: unknown = new Proxy(target, { get: (t, p: string) => (p in t ? t[p] : () => chain) });
    return chain;
  };
  return { from, contagem: () => queries };
}

async function run(name: string, args: Row, contactShift?: string) {
  const def = getToolByName(name)!;
  const handler = vi.spyOn(def, "handler").mockResolvedValue({ chegou_ao_handler: true } as never);
  const supabase = databaseFalse();
  const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
  const tools = pickToolsFromMcp({
    toolIds: [name],
    auth: { organizationId: ORG, role: "ai_operator", scopes: ["mcp:read", "mcp:write"], actor: actor, apiTokenId: "tok-1" },
    ctx: { organizationId: ORG, role: "ai_operator", actor: actor, apiTokenId: "tok-1", requestId: "req-1", supabase },
    supabase,
    pipelineIds: [PIPELINE],
    modulosLigados: MODULES_OPTIONAL,
    capacidadesLigadas: CAPABILITIES_OF_ORGANIZATION,
    handoffToolEnabled: true,
    proposalAiDraftEnabled: true,
    handoffSignal: { triggered: false },
    ...(contactShift ? { contatoDoTurno: contactShift } : {}),
  } as never);
  const r = await tools[name]!.execute!(args, { toolCallId: "c1", messages: [] } as never);
  const called = handler.mock.calls.length > 0;
  handler.mockRestore();
  return { r: r as Row, chamou: called, consultas: supabase.contagem() };
}

afterEach(() => vi.restoreAllMocks());


const CASES: Array<{ nome: string; args: (target: string) => Row; doTurno: string; deB: string }> = [
  ...["crm_book_appointment", "crm_find_and_book_appointment", "crm_propose_contact_field", "crm_schedule_followup"].map(
    (name) => ({ nome: name, args: (a: string) => ({ contact_id: a }), doTurno: SHIFT, deB: OF_B }),
  ),
  { nome: "crm_enroll_followup_flow", args: (a) => ({ contact_id: a, flow_id: PIPELINE }), doTurno: SHIFT, deB: OF_B },
  { nome: "crm_create_lead", args: (a) => ({ contact_id: a, pipeline_id: PIPELINE }), doTurno: SHIFT, deB: OF_B },
  { nome: "crm_update_lead", args: (a) => ({ lead_id: DEAL_SHIFT, contact_id: a }), doTurno: SHIFT, deB: OF_B },
  ...["crm_reschedule_appointment", "crm_cancel_appointment", "crm_confirm_appointment", "crm_set_appointment_outcome"].map(
    (name) => ({ nome: name, args: (a: string) => ({ appointment_id: a }), doTurno: COMMITMENT_SHIFT, deB: COMMITMENT_OF_B }),
  ),
  ...[
    "crm_create_conversation_draft",
    "crm_assign_conversation",
    "crm_send_whatsapp_message",
    "crm_request_human_handoff",
    "crm_resume_ai_attendance",
  ].map((name) => ({ nome: name, args: (a: string) => ({ conversation_id: a }), doTurno: CONVERSATION_SHIFT, deB: CONVERSATION_OF_B })),
  { nome: "crm_draft_proposal", args: (a) => ({ lead_id: DEAL_SHIFT, conversation_id: a }), doTurno: CONVERSATION_SHIFT, deB: CONVERSATION_OF_B },
  { nome: "crm_cancel_followup", args: (a) => ({ followup_id: a }), doTurno: RETURN_SHIFT, deB: RETURN_OF_B },
  ...["crm_add_case_note", "crm_close_human_case"].map((name) => ({
    nome: name,
    args: (a: string) => ({ case_id: a }),
    doTurno: CASE_SHIFT,
    deB: CASE_OF_B,
  })),
  { nome: "crm_manage_tags", args: (a) => ({ target_kind: "contact", target_id: a }), doTurno: SHIFT, deB: OF_B },
  { nome: "crm_manage_tags", args: (a) => ({ target_kind: "conversation", target_id: a }), doTurno: CONVERSATION_SHIFT, deB: CONVERSATION_OF_B },
  { nome: "crm_manage_tags", args: (a) => ({ target_kind: "lead", target_id: a }), doTurno: DEAL_SHIFT, deB: DEAL_OF_B },
];

describe.each(CASES)("$name $args", ({ nome: name, args, doTurno: shift, deB: ofB }) => {
  it("with shift: from another and non-existent client they receive the SAME refusal, and the handler does not rotate", async () => {
    const alheio = await run(name, args(ofB), SHIFT);
    const nonexistent = await run(name, args(NONEXISTENT), SHIFT);
    expect(alheio.r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(nonexistent.r).toEqual(alheio.r);
    expect(nonexistent.consultas).toBe(alheio.consultas);
    expect(alheio.chamou).toBe(false);
    expect(nonexistent.chamou).toBe(false);
  });

  it("with shift: the record of the contact itself reaches the handler", async () => {
    const own = await run(name, args(shift), SHIFT);
    expect(own.r).toEqual({ chegou_ao_handler: true });
  });

  it("shiftless control: another client's record arrives at the handler, as before", async () => {
    const withoutShift = await run(name, args(ofB));
    expect(withoutShift.r).toEqual({ chegou_ao_handler: true });
  });
});

describe("every mountable script in the turn has the owner of each identifier declared", () => {
  const writes = allTools.filter((t) => t.category !== "read" && !catalogEntry(t.name)?.apenasHumano);

  it.each(writes.map((t) => [t.name, t] as const))("%s", (name, def) => {
    const fields = SCOPE_OF_WRITES[name];
    expect(fields, `${name} sem entrada em ESCOPO_DAS_ESCRITAS`).toBeDefined();

    const ids = Object.keys(def.inputSchema).filter((c) => /_ids?$/.test(c));
    for (const c of ids) expect(fields![c], `${name}.${c} sem dono declarado`).toBeDefined();
    for (const c of Object.keys(fields!)) expect(def.inputSchema, `${name}.${c} não existe`).toHaveProperty(c);
  });

  it("writing without entry is rejected in the turn (closes when in doubt)", async () => {
    const original = SCOPE_OF_WRITES.crm_save_org_memory;
    delete (SCOPE_OF_WRITES as Record<string, unknown>).crm_save_org_memory;
    try {
      const r = await run("crm_save_org_memory", { titulo: "x", corpo: "y" }, SHIFT);
      expect(r.r).toMatchObject({ permitido: false, motivo: "escrita_sem_escopo_do_turno" });
      expect(r.chamou).toBe(false);
    } finally {
      (SCOPE_OF_WRITES as Record<string, unknown>).crm_save_org_memory = original;
    }
  });



  it.each(["constructor", "valueOf", "toString", "hasOwnProperty", "__proto__"])(
    "name inherited from Object.prototype (%s) is rejected as written without input",
    async (name) => {
      const r = await writeFitsInShift({} as never, ORG, SHIFT, name, {});
      expect(r).toMatchObject({ permitido: false, motivo: "escrita_sem_escopo_do_turno" });
    },
  );
});

describe("form of value in a declared field", () => {
  it("list in place of id is rejected, not skipped", async () => {
    const list = await run("crm_book_appointment", { contact_id: [OF_B] }, SHIFT);
    expect(list.r).toMatchObject({ permitido: false, motivo: "fora_da_conversa" });
    expect(list.chamou).toBe(false);
  });

  it("missing or null field is not checked", async () => {
    const without = { from: () => { throw new Error("nada a conferir"); } };
    for (const args of [{ contact_id: null }, {}]) {
      expect(await writeFitsInShift(without as never, ORG, SHIFT, "crm_book_appointment", args)).toEqual({
        permitido: true,
      });
    }
  });

  it("the id of the contact itself in capital letters passes, as it would in Postgres", async () => {
    const contact = "abcdef12-3456-4789-8abc-def123456789";
    const without = { from: () => { throw new Error("o dono contato não consulta"); } };
    const r = await writeFitsInShift(without as never, ORG, contact, "crm_propose_contact_field", {
      contact_id: contact.toUpperCase(),
    });
    expect(r).toEqual({ permitido: true });
    const tag = await writeFitsInShift(without as never, ORG, contact, "crm_manage_tags", {
      target_kind: "contact",
      target_id: contact.toUpperCase(),
    });
    expect(tag).toEqual({ permitido: true });
  });
});
