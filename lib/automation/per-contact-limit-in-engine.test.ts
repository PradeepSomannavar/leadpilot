// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { registerAction } from "@/lib/automation/actions";
import { runAutomationForEvent } from "@/lib/automation/engine";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT_A = "22222222-2222-4222-8222-222222222222";
const CONTACT_B = "33333333-3333-4333-8333-333333333333";
const LEAD_A = "44444444-4444-4444-8444-444444444444";
const LEAD_B = "55555555-5555-4555-8555-555555555555";
const RULE = "77777777-7777-4777-8777-7777777777a1";

const rulesThatRan: string[] = [];
registerAction({
  type: "call_webhook",
  async execute(ctx) {
    rulesThatRan.push(ctx.ruleId);
    return { type: "call_webhook", status: "success" };
  },
});

let executionsOfRace = 0;
let barrierOfRace: (() => Promise<void>) | null = null;
registerAction({
  type: "acao_da_corrida",
  async execute() {
    executionsOfRace += 1;
    if (barrierOfRace) await barrierOfRace();
    return { type: "acao_da_corrida", status: "success" };
  },
});

function barrierOfTwoDrains() {
  let entries = 0;
  let notifyEntry!: () => void;
  let notifyEnd!: () => void;
  const entryOfSecond = new Promise<void>((resolve) => {
    notifyEntry = resolve;
  });
  const endOfAny = new Promise<void>((resolve) => {
    notifyEnd = resolve;
  });
  return {
    async entrarNaAcao() {
      entries += 1;
      if (entries >= 2) notifyEntry();
      await Promise.race([entryOfSecond, endOfAny]);
    },
    avisarQueODrenoTerminou: () => notifyEnd(),
  };
}

type Row = Record<string, unknown>;


function matches(rowLocal: Row, filter: Filter): boolean {
  const value = rowLocal[filter.coluna];
  if (filter.op === "eq") return value === filter.valor;
  if (filter.op === "in") return (filter.valor as unknown[]).includes(value);


  return (
    typeof value === "string" &&
    typeof filter.valor === "string" &&
    value >= filter.valor
  );
}

type Filter = { coluna: string; op: "eq" | "gte" | "in"; valor: unknown };

function databaseFake(tables: Record<string, Row[]>) {
  function query(table: string) {
    const filters: Filter[] = [];
    let limit: number | null = null;
    let inserting: Row | null = null;
    let updating: Row | null = null;
    let keyUnique: string[] | null = null;
    let ignoreDuplicate = false;
    const saved = () => tables[table] ?? [];
    const matched = () => saved().filter((l) => filters.every((f) => matches(l, f)));
    async function execute() {
      if (inserting) {
        const alreadyExists =
          keyUnique !== null &&
          saved().some((l) => keyUnique!.every((c) => l[c] === inserting![c]));
        if (alreadyExists && ignoreDuplicate) return { data: [], error: null };
        const rowLocal = {
          id: `run-${saved().length + 1}`,
          created_at: new Date().toISOString(),
          ...inserting,
        };
        (tables[table] ??= []).push(rowLocal);
        return { data: [rowLocal], error: null };
      }
      if (updating) {
        for (const rowLocal of matched()) Object.assign(rowLocal, updating);
        return { data: matched(), error: null };
      }
      const rows = matched();
      return { data: limit === null ? rows : rows.slice(0, limit), error: null };
    }
    const q = {
      select: () => q,
      insert: (rowLocal: Row, options?: { onConflict?: string; ignoreDuplicates?: boolean }) => {
        inserting = rowLocal;
        keyUnique = options?.onConflict
          ? options.onConflict.split(",").map((c) => c.trim())
          : null;
        ignoreDuplicate = options?.ignoreDuplicates === true;
        return q;
      },


      upsert: (rowLocal: Row, options?: { onConflict?: string; ignoreDuplicates?: boolean }) =>
        q.insert(rowLocal, { ignoreDuplicates: true, ...options }),
      update: (rowLocal: Row) => {
        updating = rowLocal;
        return q;
      },
      order: () => q,
      limit: (n: number) => {
        limit = n;
        return q;
      },
      eq: (c: string, v: unknown) => {
        filters.push({ coluna: c, op: "eq", valor: v });
        return q;
      },
      gte: (c: string, v: unknown) => {
        filters.push({ coluna: c, op: "gte", valor: v });
        return q;
      },
      in: (c: string, v: unknown[]) => {
        filters.push({ coluna: c, op: "in", valor: v });
        return q;
      },
      maybeSingle: async () => {
        const r = await execute();
        const rows = (r.data ?? []) as Row[];
        return { data: rows[0] ?? null, error: null };
      },
      then: (ok: (r: { data: Row[]; error: null }) => unknown) => execute().then(ok),
    };
    return q;
  }
  return { cliente: { from: query } as unknown as SupabaseClient, tabelas: tables };
}

function rule(triggerConfig: Record<string, unknown>, actionType = "call_webhook"): Row {
  return {
    id: RULE,
    organization_id: ORG,
    trigger_event: "lead.created",
    is_active: true,
    name: "Boas-vindas ao contato novo",
    conditions: [],
    actions: [{ type: actionType, config: { url: "https://exemplo.test/hook" } }],
    trigger_config: triggerConfig,
  };
}


function world(
  triggerConfig: Record<string, unknown>,
  withContact: boolean,
  actionType = "call_webhook",
) {
  return databaseFake({
    automation_rules: [rule(triggerConfig, actionType)],
    crm_leads: [
      { id: LEAD_A, organization_id: ORG, contact_id: withContact ? CONTACT_A : null },
      { id: LEAD_B, organization_id: ORG, contact_id: withContact ? CONTACT_B : null },
    ],
    contacts: [
      { id: CONTACT_A, organization_id: ORG },
      { id: CONTACT_B, organization_id: ORG },
    ],
    automation_rule_runs: [],
  });
}

let event = 0;
function leadCreated(leadId: string): EventRow {
  event += 1;
  return {
    id: `00000000-0000-4000-8000-00000000000${event}`,
    organization_id: ORG,
    event_type: "lead.created",
    entity_kind: "crm_lead",
    entity_id: leadId,
    payload: { lead_id: leadId },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

function rowsOfExecution(tables: Record<string, Row[]>, contactId?: string): Row[] {
  return (tables.automation_rule_runs ?? []).filter(
    (l) => contactId === undefined || l.contact_id === contactId,
  );
}

beforeEach(() => {
  rulesThatRan.length = 0;
  executionsOfRace = 0;
  barrierOfRace = null;
  event = 0;
});

describe("disabled option preserves existing behavior", () => {
  it("absent key: the same contact runs the rule on every message", async () => {
    const { cliente: customer, tabelas: tables } = world({}, true);

    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(rulesThatRan).toEqual([RULE, RULE]);


    expect(rowsOfExecution(tables).length).toBe(2);
  });

  it("explicit `false` key behaves the same", async () => {
    const { cliente: customer } = world({ uma_vez_por_contato: false }, true);

    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(rulesThatRan).toEqual([RULE, RULE]);
  });

  it("malformed value (`\"sim\"`) does NOT enable the option: strict `=== true` read", async () => {
    const { cliente: customer } = world({ uma_vez_por_contato: "sim" }, true);

    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(rulesThatRan).toEqual([RULE, RULE]);
  });
});

describe("with the option enabled, the contact runs only once", () => {
  it("⭐ first message runs; second does NOT, and the decision records the reason", async () => {
    const { cliente: customer, tabelas: tables } = world({ uma_vez_por_contato: true }, true);

    const first = await runAutomationForEvent(customer, leadCreated(LEAD_A));
    expect(first.status).toBe("ok");
    expect(rulesThatRan).toEqual([RULE]);

    const firstRow = rowsOfExecution(tables)[0]!;
    expect(firstRow.contact_id).toBe(CONTACT_A);
    expect(firstRow.status).toBe("success");

    const second = await runAutomationForEvent(customer, leadCreated(LEAD_A));


    expect(rulesThatRan, "a segunda mensagem do mesmo contato rodou a ação").toEqual([RULE]);

    expect(second).toEqual({
      consumer_key: "automation-rules",
      status: "ok",
      detail: "uma_vez_por_contato",
    });
    const block = rowsOfExecution(tables).at(-1)!;
    expect(block.rule_id).toBe(RULE);
    expect(block.contact_id).toBe(CONTACT_A);
    expect(block.status).toBe("failed");
    expect(block.actions_result).toEqual([
      { type: "call_webhook", status: "skipped", error: "uma_vez_por_contato" },
    ]);
  });

  it("rule counter stays truthful: blocked processing is not counted as execution", async () => {
    const { cliente: customer, tabelas: tables } = world({ uma_vez_por_contato: true }, true);

    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(tables.automation_rules![0]!.run_count).toBe(1);
  });

  it("⭐ a DIFFERENT contact still runs", async () => {
    const { cliente: customer } = world({ uma_vez_por_contato: true }, true);

    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    await runAutomationForEvent(customer, leadCreated(LEAD_B));

    expect(rulesThatRan).toEqual([RULE, RULE]);
  });

  it("⭐ decision comes from PERSISTED STATE, not process memory", async () => {
    const { cliente: customer, tabelas: tables } = world({ uma_vez_por_contato: true }, true);
    tables.automation_rule_runs!.push({
      id: "run-de-antes",
      organization_id: ORG,
      rule_id: RULE,
      event_id: null,
      contact_id: CONTACT_A,
      status: "success",
      actions_result: [],
    });

    const r = await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(rulesThatRan, "a linha persistida não barrou a execução").toEqual([]);
    expect(r.detail).toBe("uma_vez_por_contato");
  });

  it("ANOTHER contact's run cannot block this one: key is rule+contact", async () => {
    const { cliente: customer, tabelas: tables } = world({ uma_vez_por_contato: true }, true);
    tables.automation_rule_runs!.push({
      id: "run-do-outro",
      organization_id: ORG,
      rule_id: RULE,
      event_id: null,
      contact_id: CONTACT_B,
      status: "success",
      actions_result: [],
    });

    await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(rulesThatRan).toEqual([RULE]);
  });

  it("ANOTHER rule's run cannot block this one", async () => {
    const { cliente: customer, tabelas: tables } = world({ uma_vez_por_contato: true }, true);
    tables.automation_rule_runs!.push({
      id: "run-de-outra-regra",
      organization_id: ORG,
      rule_id: "99999999-9999-4999-8999-999999999999",
      event_id: null,
      contact_id: CONTACT_A,
      status: "success",
      actions_result: [],
    });

    await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(rulesThatRan).toEqual([RULE]);
  });
});

describe("FAIL-OPEN when the event has no resolvable contact", () => {
  it("⭐ without contact in payload or lead, runs as before and stores null `contact_id`", async () => {
    const { cliente: customer, tabelas: tables } = world({ uma_vez_por_contato: true }, false);

    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    await runAutomationForEvent(customer, leadCreated(LEAD_A));


    expect(rulesThatRan).toEqual([RULE, RULE]);
    const rows = rowsOfExecution(tables);
    expect(rows.length).toBe(2);
    for (const rowLocal of rows) expect(rowLocal.contact_id).toBeNull();
  });

  it("PAYLOAD contact also counts: validation does not depend on a lead", async () => {
    const { cliente: customer } = world({ uma_vez_por_contato: true }, false);
    const withContactInPayload = (leadId: string): EventRow => {
      const row = leadCreated(leadId);
      return { ...row, payload: { ...row.payload, contact_id: CONTACT_A } };
    };

    await runAutomationForEvent(customer, withContactInPayload(LEAD_A));
    await runAutomationForEvent(customer, withContactInPayload(LEAD_A));

    expect(rulesThatRan).toEqual([RULE]);
  });
});

describe("TWO concurrent drains for the same rule/contact", () => {
  it("⭐ action runs ONCE: the second drain loses the reservation and only records the block", async () => {
    const { cliente: customer, tabelas: tables } = world({ uma_vez_por_contato: true }, true, "acao_da_corrida");
    const barrier = barrierOfTwoDrains();
    barrierOfRace = barrier.entrarNaAcao;

    const drain = (leadId: string) =>
      runAutomationForEvent(customer, leadCreated(leadId)).then((result) => {
        barrier.avisarQueODrenoTerminou();
        return result;
      });
    const [one, two] = await Promise.all([drain(LEAD_A), drain(LEAD_A)]);



    expect(executionsOfRace, "os dois drenos executaram a ação da mesma regra").toBe(1);
    expect(rulesThatRan, "a ação de outra regra não devia ter rodado").toEqual([]);


    const reservations = tables.automation_rule_contact_claims!;
    expect(reservations.length).toBe(1);
    expect(reservations[0]!.rule_id).toBe(RULE);
    expect(reservations[0]!.contact_id).toBe(CONTACT_A);
    expect(reservations[0]!.organization_id).toBe(ORG);



    const returned = [one.detail, two.detail].filter((d) => d === "uma_vez_por_contato");
    expect(returned.length, "nenhum dos dois drenos se declarou barrado").toBe(1);

    const rows = rowsOfExecution(tables, CONTACT_A);
    expect(rows.length).toBe(2);
    expect(rows.map((l) => l.status).sort()).toEqual(["failed", "success"]);
    const block = rows.find((l) => l.status === "failed")!;
    expect(block.actions_result).toEqual([
      { type: "acao_da_corrida", status: "skipped", error: "uma_vez_por_contato" },
    ]);
  });

  it("a single drain still executes and reserves without blocking the common case", async () => {
    const { cliente: customer, tabelas: tables } = world({ uma_vez_por_contato: true }, true, "acao_da_corrida");

    const result = await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(result.status).toBe("ok");
    expect(executionsOfRace).toBe(1);
    expect(tables.automation_rule_contact_claims!.length).toBe(1);
    expect(rowsOfExecution(tables, CONTACT_A).map((l) => l.status)).toEqual(["success"]);
  });
});

describe("synthetic counterexample of personal text in the receipt", () => {
  it("thrown provider messages must not remain in receipts", async () => {
    registerAction({
      type: "prova_erro_pessoal",
      async execute() {
        throw new Error("Provedor recusou pessoa.sintetica@example.test; telefone +5511999990000");
      },
    });
    const { cliente: customer, tabelas: tables } = world({ uma_vez_por_contato: true }, true, "prova_erro_pessoal");
    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    const rowLocal = rowsOfExecution(tables).at(-1);
    expect(rowLocal?.status).toBe("failed");
    expect(JSON.stringify(rowLocal?.actions_result)).not.toContain("pessoa.sintetica@example.test");
  });
  it("action-returned detail.error must not retain provider text either", async () => {
    registerAction({
      type: "prova_detalhe_pessoal",
      async execute() {
        return {
          type: "prova_detalhe_pessoal",
          status: "failed",
          detail: {
            reason: "whatsapp_falhou",
            error: "Erro para pessoa.sintetica@example.test; telefone +5511999990000",
          },
        };
      },
    });
    const { cliente: customer, tabelas: tables } = world(
      { uma_vez_por_contato: true },
      true,
      "prova_detalhe_pessoal",
    );
    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    const rowLocal = rowsOfExecution(tables).at(-1);
    expect(rowLocal?.status).toBe("failed");
    expect(JSON.stringify(rowLocal?.actions_result)).not.toContain("pessoa.sintetica@example.test");
  });
});


const NOW = new Date("2026-11-06T12:00:00.000Z");
const TIME = 60 * 60 * 1000;

function executionOfBefore(
  hoursAgo: number,
  options: { contactId?: string; status?: string } = {},
): Row {
  const { contactId = CONTACT_A, status = "success" } = options;
  return {
    id: `run-de-${hoursAgo}h-${status}-${contactId.slice(0, 4)}`,
    organization_id: ORG,
    rule_id: RULE,
    event_id: null,
    contact_id: contactId,
    status,
    actions_result: [],
    created_at: new Date(NOW.getTime() - hoursAgo * TIME).toISOString(),
  };
}

describe("minimum per-contact interval: do not repeat for N hours (#2974)", () => {
  beforeEach(() => {


    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("⭐ same-contact run 2 h ago with `repetir_apos_horas: 24` does NOT execute and records the decision", async () => {
    const { cliente: customer, tabelas: tables } = world({ repetir_apos_horas: 24 }, true);
    tables.automation_rule_runs!.push(executionOfBefore(2));

    const result = await runAutomationForEvent(customer, leadCreated(LEAD_A));


    expect(rulesThatRan, "a ação rodou dentro da janela de 24 h").toEqual([]);

    expect(result).toEqual({
      consumer_key: "automation-rules",
      status: "ok",
      detail: "intervalo_por_contato",
    });


    const block = rowsOfExecution(tables).at(-1)!;
    expect(block.rule_id).toBe(RULE);
    expect(block.contact_id).toBe(CONTACT_A);
    expect(block.status, "`skipped` conta junto de `failed` na doutrina do motor").toBe("failed");
    expect(block.actions_result).toEqual([
      { type: "call_webhook", status: "skipped", error: "intervalo_por_contato" },
    ]);


    expect(tables.automation_rules![0]!.last_run_at).toBeUndefined();
  });

  it("⭐ same-contact run 25 h ago: the window ended and the rule runs normally", async () => {
    const { cliente: customer, tabelas: tables } = world({ repetir_apos_horas: 24 }, true);
    tables.automation_rule_runs!.push(executionOfBefore(25));

    const result = await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(rulesThatRan).toEqual([RULE]);
    expect(result.status).toBe("ok");
    expect(result.detail).toBeUndefined();
    expect(rowsOfExecution(tables).at(-1)).toMatchObject({
      contact_id: CONTACT_A,
      status: "success",
    });
    expect(tables.automation_rules![0]!.run_count).toBe(1);
  });

  it("⭐ another contact executes after 2 h: the counter is per CONTACT, not per rule", async () => {
    const { cliente: customer, tabelas: tables } = world({ repetir_apos_horas: 24 }, true);
    tables.automation_rule_runs!.push(executionOfBefore(2, { contactId: CONTACT_A }));

    await runAutomationForEvent(customer, leadCreated(LEAD_B));

    expect(rulesThatRan, "o contador barrou um contato que nunca passou pela regra").toEqual([RULE]);
  });

  it("⭐ window uses DATABASE and CLOCK: executes, blocks after 2 h, executes again after 25 h", async () => {
    const { cliente: customer, tabelas: tables } = world({ repetir_apos_horas: 24 }, true);

    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    expect(rulesThatRan, "a primeira passagem não executou").toEqual([RULE]);

    vi.setSystemTime(new Date(NOW.getTime() + 2 * TIME));
    const blocked = await runAutomationForEvent(customer, leadCreated(LEAD_A));
    expect(blocked.detail).toBe("intervalo_por_contato");
    expect(rulesThatRan).toEqual([RULE]);

    vi.setSystemTime(new Date(NOW.getTime() + 25 * TIME));
    await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(rulesThatRan, "a linha do próprio bloqueio rolou a janela").toEqual([RULE, RULE]);
    expect(rowsOfExecution(tables).map((l) => l.status)).toEqual(["success", "failed", "success"]);
  });

  it("⭐ with BOTH keys, interval takes precedence and detail names the blocking limit", async () => {
    const { cliente: customer, tabelas: tables } = world({ repetir_apos_horas: 24, uma_vez_por_contato: true }, true);
    tables.automation_rule_runs!.push(executionOfBefore(2));

    const blocked = await runAutomationForEvent(customer, leadCreated(LEAD_A));

    expect(rulesThatRan).toEqual([]);
    expect(blocked.detail, "a tela precisa saber QUAL opção barrou").toBe("intervalo_por_contato");



    expect(tables.automation_rule_contact_claims ?? []).toEqual([]);



    vi.setSystemTime(new Date(NOW.getTime() + 23 * TIME));
    await runAutomationForEvent(customer, leadCreated(LEAD_A));
    expect(rulesThatRan).toEqual([RULE]);
  });

  it.each([
    ["texto", "sim"],
    ["zero", 0],
    ["negativo", -5],
    ["acima do teto de 30 dias", 721],
    ["fracionado", 1.5],
  ] as Array<[string, unknown]>)(
    "⭐ invalid `repetir_apos_horas` (%s) does NOT silence the rule: fails OPEN",
    async (_name, value) => {
      const { cliente: customer, tabelas: tables } = world({ repetir_apos_horas: value }, true);

      tables.automation_rule_runs!.push(executionOfBefore(2));

      const result = await runAutomationForEvent(customer, leadCreated(LEAD_A));

      expect(rulesThatRan, "configuração quebrada calou a automação").toEqual([RULE]);
      expect(result.detail).toBeUndefined();
    },
  );
});

