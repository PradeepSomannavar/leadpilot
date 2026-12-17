// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const sent = vi.hoisted(() => [] as Row[]);

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/automation/throttle", async () => {
  const real = await vi.importActual<typeof import("@/lib/automation/throttle")>(
    "@/lib/automation/throttle",
  );
  return {
    ...real,
    checkDailyLimit: async () => ({ allowed: true }),
    spaceOutSend: async () => undefined,
  };
});
vi.mock("@/lib/customer-service/automation-source", () => ({
  serviceForAutomation: async () => ({ conversation_id: "conversa-da-ligacao" }),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: async (_admin: unknown, _req: unknown, payload: Row) => {
    sent.push(payload);
    return { id: `msg-${sent.length}`, status: "sent" };
  },
}));

import "@/lib/automation/actions/register-all";
import { getAction } from "@/lib/automation/actions";
import { runAutomationForEvent } from "@/lib/automation/engine";
import { automationRulesHandler } from "@/lib/automation/engine.handler";
import type { EventRow } from "@/lib/event-log/dispatcher";
import {
  EXPECTED_ENTITY_BY_TRIGGER,
  TRIGGER_EVENTS,
  createAutomationRuleSchema,
} from "@/lib/schemas/webhooks";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CHANNEL = "33333333-3333-4333-8333-333333333333";
const RULE = "77777777-7777-4777-8777-7777777777a1";
const CONVERSATION = "conversa-da-ligacao";

type Filter = { coluna: string; op: "eq" | "in" | "gt" | "gte"; valor: unknown };

function matches(row: Row, filter: Filter): boolean {
  const value = row[filter.coluna];
  if (filter.op === "eq") return value === filter.valor;
  if (filter.op === "in") return (filter.valor as unknown[]).includes(value);
  return typeof value === "string" && typeof filter.valor === "string" && value >= filter.valor;
}


function databaseFake(tables: Record<string, Row[]>) {
  function query(table: string) {
    const filters: Filter[] = [];
    let limit: number | null = null;
    let inserting: Row | null = null;
    let updating: Row | null = null;
    let keyUnique: string[] | null = null;
    let ignoreDuplicate = false;
    const saved = () => (tables[table] ??= []);
    const matched = () => saved().filter((l) => filters.every((f) => matches(l, f)));
    async function execute() {
      if (inserting) {
        const alreadyExists =
          keyUnique !== null && saved().some((l) => keyUnique!.every((c) => l[c] === inserting![c]));
        if (alreadyExists && ignoreDuplicate) return { data: [], error: null };
        const row = { id: `run-${saved().length + 1}`, created_at: new Date().toISOString(), ...inserting };
        saved().push(row);
        return { data: [row], error: null };
      }
      if (updating) {
        for (const row of matched()) Object.assign(row, updating);
        return { data: matched(), error: null };
      }
      const rows = matched();
      return { data: limit === null ? rows : rows.slice(0, limit), error: null };
    }
    const q = {
      select: () => q,
      insert: (row: Row, options?: { onConflict?: string; ignoreDuplicates?: boolean }) => {
        inserting = row;
        keyUnique = options?.onConflict ? options.onConflict.split(",").map((c) => c.trim()) : null;
        ignoreDuplicate = options?.ignoreDuplicates === true;
        return q;
      },
      upsert: (row: Row, options?: { onConflict?: string; ignoreDuplicates?: boolean }) =>
        q.insert(row, { ignoreDuplicates: true, ...options }),
      update: (row: Row) => {
        updating = row;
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
      in: (c: string, v: unknown[]) => {
        filters.push({ coluna: c, op: "in", valor: v });
        return q;
      },
      gt: (c: string, v: unknown) => {
        filters.push({ coluna: c, op: "gt", valor: v });
        return q;
      },
      gte: (c: string, v: unknown) => {
        filters.push({ coluna: c, op: "gte", valor: v });
        return q;
      },
      maybeSingle: async () => {
        const r = await execute();
        const rows = (r.data ?? []) as Row[];
        return { data: rows[0] ?? null, error: null };
      },
      single: async () => {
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

function contact(extra: Row = {}): Row {
  return {
    id: CONTACT,
    organization_id: ORG,
    name: "Maria da Silva",
    phone_number: "+5527992759009",
    is_blocked: false,
    is_personal: false,
    ...extra,
  };
}

function rule(extra: Row = {}): Row {
  return {
    id: RULE,
    organization_id: ORG,
    trigger_event: "voice_call.missed",
    is_active: true,
    name: "Aviso de ligação perdida",
    conditions: [],
    actions: [
      {
        type: "send_whatsapp_message",
        config: { channel_session_id: CHANNEL, template: "Oi {{contact.name}}, vi que você ligou. Como posso ajudar?" },
      },
    ],
    trigger_config: {},
    ...extra,
  };
}

function world(options: { contato?: Row; knobs?: Row | null; regra?: Row } = {}) {
  return databaseFake({
    organizations: [{ id: ORG, locale: "pt-BR", timezone: "America/Sao_Paulo" }],
    contacts: [options.contato ?? contact()],
    automation_rules: [options.regra ?? rule()],
    automation_rule_runs: [],
    crm_leads: [],
    conversations: [{ id: CONVERSATION, organization_id: ORG, contact_id: CONTACT, channel_session_id: CHANNEL }],
    calendar_appointments: [],
    channel_sessions: [{ id: CHANNEL, organization_id: ORG, daily_message_limit: 300 }],
    channel_session_warmup: [],
    channel_knobs: options.knobs === null ? [] : [options.knobs ?? {
      organization_id: ORG,
      channel_session_id: CHANNEL,
      window_start_hour: 7,
      window_end_hour: 22,
      allow_sunday: true,
      timezone: "America/Sao_Paulo",
    }],
    pending_messages: [],
  });
}

let event = 0;

function missedCall(contactId: string = CONTACT): EventRow {
  event += 1;
  return {
    id: `00000000-0000-4000-8000-00000000000${event}`,
    organization_id: ORG,
    event_type: "voice_call.missed",
    entity_kind: "contact",
    entity_id: contactId,
    payload: { contact_id: contactId, call_id: "chamada-1", peer_phone: "+5527992759009" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

beforeEach(() => {
  sent.length = 0;
  event = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-11T15:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("catalog: 'Missed call' is a first-class trigger", () => {
  it("declared in the single source of truth with the CONTACT entity", () => {
    expect(TRIGGER_EVENTS).toContain("voice_call.missed");
    expect(EXPECTED_ENTITY_BY_TRIGGER["voice_call.missed"]).toBe("contact");
  });

  it("engine handler subscribes to the event so saved rules can run", () => {
    expect(automationRulesHandler.events).toContain("voice_call.missed");
  });

  it("rule schema accepts the trigger with the existing action", () => {
    const result = createAutomationRuleSchema.safeParse({
      name: "Ligação perdida → WhatsApp",
      trigger_event: "voice_call.missed",
      conditions: [],
      actions: [
        {
          type: "send_whatsapp_message",
          config: { channel_session_id: CHANNEL, template: "Oi! Vi que você ligou." },
        },
      ],
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});

describe("engine: missed calls send ONE message through the existing path", () => {
  it("triggers the rule and sends once with the contact in context", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-11T15:00:00Z"));
    const { cliente: customer } = world();

    const result = await runAutomationForEvent(customer, missedCall());

    expect(result.status).toBe("ok");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      conversation_id: CONVERSATION,
      type: "text",
      body: "Oi Maria da Silva, vi que você ligou. Como posso ajudar?",
    });
  });

  it("CONTROL: BLOCKED contacts still prevent sending", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-11T08:00:00Z"));
    const { cliente: customer, tabelas: tables } = world({ contato: contact({ is_blocked: true }) });

    await runAutomationForEvent(customer, missedCall());

    expect(sent).toHaveLength(0);
    const run = (tables.automation_rule_runs ?? [])[0];
    expect((run?.actions_result as Row[] | undefined)?.[0]).toMatchObject({
      type: "send_whatsapp_message",
      status: "skipped",
      detail: { reason: "contact_blocked" },
    });
  });

  it("CONTROL: PERSONAL contacts still run no rules", async () => {
    const { cliente: customer, tabelas: tables } = world({ contato: contact({ is_personal: true }) });

    const result = await runAutomationForEvent(customer, missedCall());

    expect(result).toMatchObject({ status: "skipped", detail: "contato_pessoal" });
    expect(sent).toHaveLength(0);
    expect(tables.automation_rule_runs ?? []).toHaveLength(0);
  });

  it("CONTROL: CLOSED channel window postpones the event without sending", async () => {

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-11T08:00:00Z"));
    const { cliente: customer, tabelas: tables } = world();

    await runAutomationForEvent(customer, missedCall());

    expect(sent).toHaveLength(0);
    const run = (tables.automation_rule_runs ?? [])[0];
    expect(run?.status).toBe("adiado");
    expect((run?.actions_result as Row[] | undefined)?.[0]).toMatchObject({
      status: "postponed",
      detail: { reason: "fora_da_janela_de_envio" },
    });
  });
});

describe("uses the existing executor", () => {
  it("send_whatsapp_message is the registered action for the new trigger", () => {
    expect(getAction("send_whatsapp_message")).toBeTruthy();
  });
});
