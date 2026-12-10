import { describe, expect, it, vi } from "vitest";

import {
  crmScheduleFollowup,
  crmCancelFollowup,
  crmListFollowups,
  crmCloseDemand,
  crmProposeReactivation,
  crmListAtRiskLeads,
} from "@/lib/mcp/tools/retention";
import { ACTIVITY_LABELS } from "@/lib/leads/activity-vocabulary";
import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

vi.mock("@/lib/audit", () => ({ audit: vi.fn().mockResolvedValue(undefined) }));

const ORG = "aaaaaaaa-1111-4111-8111-111111111111";
const LEAD = "aaaaaaaa-2222-4222-8222-222222222222";
const CONTACT = "aaaaaaaa-3333-4333-8333-333333333333";
const RETURN = "aaaaaaaa-4444-4444-8444-444444444444";
const STAGE = "aaaaaaaa-5555-4555-8555-555555555555";
const STAGE_LOSS = "aaaaaaaa-6666-4666-8666-666666666666";

type Op = "select" | "insert" | "update";
type Terminal = "maybeSingle" | "single" | "list";

interface Query {
  table: string;
  op: Op;
  terminal: Terminal;

  cols: string;
  filtros: Record<string, unknown>;
}

type Resolve = (c: Query) => { data?: unknown; error?: unknown };

interface Capturas {
  inserts: Array<{ table: string; values: Record<string, unknown> }>;
  updates: Array<{ table: string; values: Record<string, unknown> }>;
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
}

function newCapturas(): Capturas {
  return { inserts: [], updates: [], rpcs: [] };
}

function fakeSupabase(resolve: Resolve, cap: Capturas) {
  const from = (table: string) => {
    const c: Query = { table, op: "select", terminal: "list", cols: "", filtros: {} };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: (cols: string) => {
        c.cols = cols;
        return chain;
      },
      insert: (values: Record<string, unknown>) => {
        cap.inserts.push({ table, values });
        c.op = "insert";
        return chain;
      },
      update: (values: Record<string, unknown>) => {
        cap.updates.push({ table, values });
        c.op = "update";
        return chain;
      },
      eq: (col: string, val: unknown) => {
        c.filtros[col] = val;
        return chain;
      },
      in: () => chain,
      is: () => chain,
      gt: () => chain,
      lt: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: () => Promise.resolve(resolve({ ...c, terminal: "maybeSingle" })),
      single: () => Promise.resolve(resolve({ ...c, terminal: "single" })),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve(resolve({ ...c, terminal: "list" })).then(response),
    };
    return chain;
  };
  return {
    from,
    rpc: (fn: string, args: Record<string, unknown>) => {
      cap.rpcs.push({ fn, args });
      if (fn === 'fn_service_begin') return Promise.resolve({ data: { organization_id: ORG, contact_id: CONTACT, conversation_id: 'conv-1', service_revision: 1, demanda_id: null, demanda_revision: null, status: 'open', demanda_fechada_em: null }, error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
}

function ctxOf(resolve: Resolve, cap: Capturas): McpContext {
  return {
    organizationId: ORG,
    role: "agent",
    actor: { type: "ai_agent", id: "agente-1", role: "agent", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: "req-1",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: fakeSupabase(resolve, cap) as any,
  } as McpContext;
}


const pathFree: Resolve = (c) => {
  if (c.table === "crm_leads" && c.terminal === "maybeSingle") {
    return { data: { id: LEAD, contact_id: CONTACT, stage_id: STAGE, status: "open" }, error: null };
  }
  if (c.table === "cron_jobs" && c.op === "insert") {
    return {
      data: {
        id: RETURN,
        contact_id: CONTACT,
        next_run_at: "2026-08-06T13:00:00.000Z",
        enabled: true,
        payload: { reason: "reconfirmar", promise: "volto quarta", promised_at: "2026-08-06T13:00:00Z" },
        cancelled_at: null,
        cancel_reason: null,
      },
      error: null,
    };
  }
  return { data: c.terminal === "list" ? [] : null, error: null };
};


function fromHereDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

describe("crm_schedule_followup", () => {
  it("schedule, record feedback and ISSUE activity on the business timeline", async () => {
    const cap = newCapturas();
    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: fromHereDays(2),
        in_hours: undefined,
        reason: "reconfirmar a consulta",
        promise: "confirmo com você na quarta",
        context: undefined,
      },
      ctxOf(pathFree, cap),
    )) as { agendado: boolean; retorno_id: string; lead_id: string | null };

    expect(response.agendado).toBe(true);
    expect(response.retorno_id).toBe(RETURN);
    expect(response.lead_id).toBe(LEAD);

    const cron = cap.inserts.find((i) => i.table === "cron_jobs");
    expect(cron?.values.organization_id).toBe(ORG);
    expect(cron?.values.contact_id).toBe(CONTACT);
    expect(cron?.values.job_kind).toBe("followup_turn");



    const activity = cap.inserts.find((i) => i.table === "crm_lead_activities");
    expect(activity?.values.type).toBe("followup_scheduled");
    expect(activity?.values.lead_id).toBe(LEAD);
    expect(activity?.values.organization_id).toBe(ORG);
  });

  it("there is already a living return → teaches and does NOT create the second", async () => {
    const cap = newCapturas();
    const withReturnAlive: Resolve = (c) => {
      if (c.table === "cron_jobs" && c.op === "select" && c.terminal === "list") {
        return {
          data: [
            {
              id: RETURN,
              contact_id: CONTACT,
              next_run_at: "2026-08-06T13:00:00.000Z",
              enabled: true,
              payload: { reason: "já marcado", promised_at: "2026-08-06T13:00:00Z" },
              cancelled_at: null,
              cancel_reason: null,
            },
          ],
          error: null,
        };
      }
      return pathFree(c);
    };

    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: fromHereDays(2),
        in_hours: undefined,
        reason: "de novo",
        promise: "volto",
        context: undefined,
      },
      ctxOf(withReturnAlive, cap),
    )) as { agendado: boolean; motivo: string; mensagem: string };

    expect(response.agendado).toBe(false);
    expect(response.motivo).toBe("ja_existe_retorno");
    expect(cap.inserts.filter((i) => i.table === "cron_jobs")).toHaveLength(0);
  });

  it("lead_id that does not exist + valid contact_id: schedule by the customer, do not refuse", async () => {
    const cap = newCapturas();
    const leadFantasma: Resolve = (c) => {


      if (c.table === "crm_leads" && c.terminal === "maybeSingle") return { data: null, error: null };
      if (c.table === "contacts" && c.terminal === "maybeSingle") return { data: { id: CONTACT }, error: null };
      return pathFree(c);
    };

    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: "00000000-0000-0000-0000-000000000000",
        contact_id: CONTACT,
        promised_at: fromHereDays(3),
        in_hours: undefined,
        reason: "cliente pediu para decidir com calma",
        promise: "volto em três dias",
        context: undefined,
      },
      ctxOf(leadFantasma, cap),
    )) as { agendado: boolean; contact_id?: string; motivo?: string };

    expect(response.agendado).toBe(true);
    expect(response.contact_id).toBe(CONTACT);
    expect(cap.inserts.some((i) => i.table === "cron_jobs")).toBe(true);
  });

  it("lead_id that does not exist and WITHOUT contact_id continues to be declined", async () => {


    const cap = newCapturas();
    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: "00000000-0000-0000-0000-000000000000",
        contact_id: undefined,
        promised_at: fromHereDays(3),
        in_hours: undefined,
        reason: "x",
        promise: "y",
        context: undefined,
      },
      ctxOf(() => ({ data: null, error: null }), cap),
    )) as { agendado: boolean; motivo: string };

    expect(response.agendado).toBe(false);
    expect(response.motivo).toBe("negocio_nao_encontrado");
  });

  it("in_hours is converted to absolute instant with the server clock", async () => {
    const cap = newCapturas();
    const before = Date.now();
    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: undefined,
        in_hours: 72,
        reason: "cliente pediu três dias para decidir",
        promise: "volto em três dias",
        context: undefined,
      },
      ctxOf(pathFree, cap),
    )) as { agendado: boolean };

    expect(response.agendado).toBe(true);
    const cron = cap.inserts.find((i) => i.table === "cron_jobs");
    const payload = cron?.values.payload as { promised_at: string };
    const recorded = Date.parse(payload.promised_at);

    expect(recorded).toBeGreaterThan(before + 71.9 * 3_600_000);
    expect(recorded).toBeLessThan(before + 72.1 * 3_600_000);
  });

  it("without in_hours and without promised_at, it teaches WHEN instead of bursting", async () => {
    const cap = newCapturas();
    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: undefined,
        in_hours: undefined,
        reason: "x",
        promise: "y",
        context: undefined,
      },
      ctxOf(pathFree, cap),
    )) as { agendado: boolean; motivo: string; mensagem: string };

    expect(response.agendado).toBe(false);
    expect(response.motivo).toBe("quando_ausente");
    expect(response.mensagem).toContain("in_hours");
    expect(cap.inserts.filter((i) => i.table === "cron_jobs")).toHaveLength(0);
  });

  it("in_hours beats promised_at when both come — the deadline is the reliable data", async () => {
    const cap = newCapturas();
    const guessTemplate = "2023-10-13T10:00:00Z";
    const before = Date.now();
    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: guessTemplate,
        in_hours: 72,
        reason: "x",
        promise: "y",
        context: undefined,
      },
      ctxOf(pathFree, cap),
    )) as { agendado: boolean };



    expect(response.agendado).toBe(true);
    const cron = cap.inserts.find((i) => i.table === "cron_jobs");
    const recorded = Date.parse((cron?.values.payload as { promised_at: string }).promised_at);
    expect(recorded).toBeGreaterThan(before + 71.9 * 3_600_000);
  });

  it("promised_at alone is still valid — who knows, maybe the moment will send the moment", async () => {
    const cap = newCapturas();
    const target = fromHereDays(2);
    await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: target,
        in_hours: undefined,
        reason: "x",
        promise: "y",
        context: undefined,
      },
      ctxOf(pathFree, cap),
    );
    const cron = cap.inserts.find((i) => i.table === "cron_jobs");
    expect((cron?.values.payload as { promised_at: string }).promised_at).toBe(target);
  });

  it("relative date ('tomorrow') becomes teaching, not exception", async () => {
    const cap = newCapturas();
    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: "amanhã de manhã",
        in_hours: undefined,
        reason: "x",
        promise: "y",
        context: undefined,
      },
      ctxOf(pathFree, cap),
    )) as { agendado: boolean; motivo: string; mensagem: string };

    expect(response.agendado).toBe(false);
    expect(response.motivo).toBe("instante_invalido");
    expect(response.mensagem).toContain("ISO 8601");
  });

  it("rejecting a date in the past returns the CURRENT instant, so the model can correct", async () => {
    const cap = newCapturas();
    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: "2023-10-13T10:00:00Z",
        in_hours: undefined,
        reason: "x",
        promise: "y",
        context: undefined,
      },
      ctxOf(pathFree, cap),
    )) as { agendado: boolean; motivo: string; mensagem: string };

    expect(response.agendado).toBe(false);
    expect(response.motivo).toBe("instante_no_passado");

    expect(response.mensagem).toContain(String(new Date().getUTCFullYear()));
    expect(response.mensagem.toUpperCase()).toContain("NOW IS");
  });

  it("business without a linked client is rejected — there is no one to talk to again", async () => {
    const cap = newCapturas();
    const withoutContact: Resolve = (c) =>
      c.table === "crm_leads" && c.terminal === "maybeSingle"
        ? { data: { id: LEAD, contact_id: null }, error: null }
        : pathFree(c);

    const response = (await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: fromHereDays(2),
        in_hours: undefined,
        reason: "x",
        promise: "y",
        context: undefined,
      },
      ctxOf(withoutContact, cap),
    )) as { agendado: boolean; motivo: string };

    expect(response.agendado).toBe(false);
    expect(response.motivo).toBe("negocio_sem_contato");
    expect(cap.inserts.filter((i) => i.table === "cron_jobs")).toHaveLength(0);
  });
});

describe("crm_cancel_followup", () => {
  const returnAgendado = {
    id: RETURN,
    contact_id: CONTACT,
    next_run_at: "2026-08-06T13:00:00.000Z",
    enabled: true,
    payload: { reason: "reconfirmar" },
    cancelled_at: null,
    cancel_reason: null,
  };

  it("cancel, mark the reason at the bank and ISSUE activity", async () => {
    const cap = newCapturas();
    const resolveLocal: Resolve = (c) => {
      if (c.table === "cron_jobs" && c.op === "select" && c.terminal === "maybeSingle") {
        return { data: returnAgendado, error: null };
      }
      if (c.table === "cron_jobs" && c.op === "update") return { data: [{ id: RETURN }], error: null };
      if (c.table === "crm_leads" && c.terminal === "list") {
        return {
          data: [
            {
              id: LEAD,
              organization_id: ORG,
              pipeline_id: "p1",
              status: "open",
              last_activity_at: null,
              created_at: "2026-08-01T00:00:00Z",
            },
          ],
          error: null,
        };
      }
      if (c.table === "contacts" && c.terminal === "maybeSingle") {
        return { data: { id: CONTACT }, error: null };
      }
      return { data: c.terminal === "list" ? [] : null, error: null };
    };

    const response = (await crmCancelFollowup.handler(
      { followup_id: RETURN, reason: "o cliente já respondeu" },
      ctxOf(resolveLocal, cap),
    )) as { cancelado: boolean; lead_id: string | null };

    expect(response.cancelado).toBe(true);
    const upd = cap.updates.find((u) => u.table === "cron_jobs");
    expect(upd?.values.enabled).toBe(false);
    expect(upd?.values.cancel_reason).toBe("o cliente já respondeu");
    expect(upd?.values.cancelled_at).toBeTruthy();


    const activity = cap.inserts.find((i) => i.table === "crm_lead_activities");
    expect(activity?.values.type).toBe("followup_cancelled");
    expect(activity?.values.lead_id).toBe(LEAD);
  });

  it("return already triggered → canceled=false and NO update", async () => {
    const cap = newCapturas();
    const alreadyDisparado: Resolve = (c) =>
      c.table === "cron_jobs" && c.terminal === "maybeSingle"
        ? { data: { ...returnAgendado, enabled: false }, error: null }
        : { data: c.terminal === "list" ? [] : null, error: null };

    const response = (await crmCancelFollowup.handler(
      { followup_id: RETURN, reason: "tarde demais" },
      ctxOf(alreadyDisparado, cap),
    )) as { cancelado: boolean; motivo: string };

    expect(response.cancelado).toBe(false);
    expect(response.motivo).toBe("ja_encerrado");
    expect(cap.updates).toHaveLength(0);
  });
});

describe("crm_list_followups", () => {
  it("returns the status of each return, including the canceled one with the reason", async () => {
    const cap = newCapturas();
    const resolveLocal: Resolve = (c) => {
      if (c.table === "crm_leads" && c.terminal === "maybeSingle") {
        return { data: { id: LEAD, contact_id: CONTACT }, error: null };
      }
      if (c.table === "cron_jobs" && c.terminal === "list") {
        return {
          data: [
            {
              id: RETURN,
              contact_id: CONTACT,
              next_run_at: "2026-08-06T13:00:00.000Z",
              enabled: false,
              payload: { reason: "reconfirmar" },
              cancelled_at: "2026-08-05T10:00:00.000Z",
              cancel_reason: "desmarcado por uma pessoa da equipe",
            },
          ],
          error: null,
        };
      }
      return { data: c.terminal === "list" ? [] : null, error: null };
    };

    const response = (await crmListFollowups.handler(
      { lead_id: LEAD, contact_id: undefined, limit: 20 },
      ctxOf(resolveLocal, cap),
    )) as {
      retornos: Array<{ situacao: string; motivo_do_cancelamento: string | null }>;
    };



    expect(response.retornos[0]?.situacao).toBe("cancelado");
    expect(response.retornos[0]?.motivo_do_cancelamento).toBe("desmarcado por uma pessoa da equipe");
  });
});

describe("crm_close_demand", () => {
  const leadOpen = {
    id: LEAD,
    organization_id: ORG,
    pipeline_id: "p1",
    stage_id: STAGE,
    status: "open",
    contact_id: CONTACT,
  };

  it("closes as lost, demands reason and ISSUES activity", async () => {
    const cap = newCapturas();
    const resolveLocal: Resolve = (c) => {
      if (c.table === "crm_leads" && c.terminal === "maybeSingle") return { data: leadOpen, error: null };
      if (c.table === "crm_stages" && c.terminal === "maybeSingle") {
        return { data: { id: STAGE_LOSS, name: "Lost" }, error: null };
      }
      return { data: c.terminal === "list" ? [] : null, error: null };
    };

    const response = (await crmCloseDemand.handler(
      { lead_id: LEAD, outcome: "lost", reason: "sem orçamento" },
      ctxOf(resolveLocal, cap),
    )) as { encerrado: boolean };

    expect(response.encerrado).toBe(true);
    const upd = cap.updates.find((u) => u.table === "crm_leads");
    expect(upd?.values.stage_id).toBe(STAGE_LOSS);
    expect(upd?.values.lost_reason).toBe("sem orçamento");


    expect(upd?.values.status).toBeUndefined();

    const activity = cap.inserts.find((i) => i.table === "crm_lead_activities");
    expect(activity?.values.type).toBe("demand_closed");
    expect(String(activity?.values.reason)).toContain("sem orçamento");
  });

  it("losing without reason is rejected as teaching, and nothing is written", async () => {
    const cap = newCapturas();
    const response = (await crmCloseDemand.handler(
      { lead_id: LEAD, outcome: "lost", reason: undefined },
      ctxOf(() => ({ data: null, error: null }), cap),
    )) as { encerrado: boolean; motivo: string };

    expect(response.encerrado).toBe(false);
    expect(response.motivo).toBe("validation_failed");
    expect(cap.updates).toHaveLength(0);
  });

  it("funnel without terminal stage becomes teaching, not exception", async () => {
    const cap = newCapturas();
    const withoutStage: Resolve = (c) => {
      if (c.table === "crm_leads" && c.terminal === "maybeSingle") return { data: leadOpen, error: null };
      return { data: null, error: null };
    };

    const response = (await crmCloseDemand.handler(
      { lead_id: LEAD, outcome: "won", reason: undefined },
      ctxOf(withoutStage, cap),
    )) as { encerrado: boolean; motivo: string };

    expect(response.encerrado).toBe(false);
    expect(response.motivo).toBe("pipeline_no_won_stage");
  });
});

describe("crm_propose_reactivation", () => {
  it("refuses deal that has already been completed — there is no contact to resume", async () => {
    const cap = newCapturas();
    const closed: Resolve = (c) =>
      c.table === "crm_leads" && c.terminal === "maybeSingle"
        ? { data: { id: LEAD, contact_id: CONTACT, stage_id: STAGE, status: "won" }, error: null }
        : { data: null, error: null };

    const response = (await crmProposeReactivation.handler({ lead_id: LEAD }, ctxOf(closed, cap))) as {
      proposta_criada: boolean;
      motivo: string;
    };

    expect(response.proposta_criada).toBe(false);
    expect(response.motivo).toBe("negocio_encerrado");
    expect(cap.inserts.filter((i) => i.table === "crm_lead_reactivations")).toHaveLength(0);
  });

  it("creates the proposal and returns it when it expires", async () => {
    const cap = newCapturas();
    const resolveLocal: Resolve = (c) => {
      if (c.table === "crm_leads" && c.terminal === "maybeSingle") {
        return { data: { id: LEAD, contact_id: CONTACT, stage_id: STAGE, status: "open" }, error: null };
      }
      if (c.table === "crm_stages" && c.terminal === "maybeSingle") {
        return { data: { expected_duration_hours: 48 }, error: null };
      }
      if (c.table === "crm_lead_reactivations" && c.op === "insert") {
        return { data: { id: "prop-1" }, error: null };
      }
      return { data: null, error: null };
    };

    const response = (await crmProposeReactivation.handler({ lead_id: LEAD }, ctxOf(resolveLocal, cap))) as {
      proposta_criada: boolean;
      vence_em: string;
    };

    expect(response.proposta_criada).toBe(true);
    const winsIn = new Date(response.vence_em).getTime() - Date.now();
    expect(winsIn).toBeGreaterThan(47 * 3_600_000);
    expect(winsIn).toBeLessThan(49 * 3_600_000);
  });
});

describe("the text that appears in the timeline", () => {
  const withoutRedundancia = (label: string, reason: string) =>
    !reason.toLowerCase().startsWith(label.toLowerCase());

  it("schedule: reason tells WHY, does not repeat 'Scheduled return'", async () => {
    const cap = newCapturas();
    await crmScheduleFollowup.handler(
      {
        lead_id: LEAD,
        contact_id: undefined,
        promised_at: fromHereDays(2),
        in_hours: undefined,
        reason: "reconfirmar a proposta",
        promise: "volto quarta",
        context: undefined,
      },
      ctxOf(pathFree, cap),
    );
    const reason = String(
      cap.inserts.find((i) => i.table === "crm_lead_activities")?.values.reason,
    );
    expect(withoutRedundancia(ACTIVITY_LABELS.followup_scheduled, reason)).toBe(true);
    expect(reason).toContain("Reconfirmar a proposta");
  });

  it("cancel: ditto, and the reason is capitalized", async () => {
    const cap = newCapturas();
    const resolveLocal: Resolve = (c) => {
      if (c.table === "cron_jobs" && c.op === "select" && c.terminal === "maybeSingle") {
        return {
          data: {
            id: RETURN,
            contact_id: CONTACT,
            next_run_at: "2026-08-06T13:00:00.000Z",
            enabled: true,
            payload: {},
            cancelled_at: null,
            cancel_reason: null,
          },
          error: null,
        };
      }
      if (c.table === "cron_jobs" && c.op === "update") return { data: [{ id: RETURN }], error: null };
      if (c.table === "crm_leads" && c.terminal === "list") {
        return {
          data: [
            {
              id: LEAD,
              organization_id: ORG,
              pipeline_id: "p1",
              status: "open",
              last_activity_at: null,
              created_at: "2026-08-01T00:00:00Z",
            },
          ],
          error: null,
        };
      }
      if (c.table === "contacts" && c.terminal === "maybeSingle") return { data: { id: CONTACT }, error: null };
      return { data: c.terminal === "list" ? [] : null, error: null };
    };
    await crmCancelFollowup.handler(
      { followup_id: RETURN, reason: "o cliente já respondeu" },
      ctxOf(resolveLocal, cap),
    );
    const reason = String(
      cap.inserts.find((i) => i.table === "crm_lead_activities")?.values.reason,
    );
    expect(withoutRedundancia(ACTIVITY_LABELS.followup_cancelled, reason)).toBe(true);
    expect(reason).toBe("O cliente já respondeu");
  });

  it("close: reason adds the outcome, does not repeat 'Demand closed'", async () => {
    const cap = newCapturas();
    const resolveLocal: Resolve = (c) => {
      if (c.table === "crm_leads" && c.terminal === "maybeSingle") {
        return {
          data: { id: LEAD, organization_id: ORG, pipeline_id: "p1", stage_id: STAGE, status: "open", contact_id: CONTACT },
          error: null,
        };
      }
      if (c.table === "crm_stages" && c.terminal === "maybeSingle") {
        return { data: { id: STAGE_LOSS, name: "Lost" }, error: null };
      }
      return { data: c.terminal === "list" ? [] : null, error: null };
    };
    await crmCloseDemand.handler(
      { lead_id: LEAD, outcome: "lost", reason: "sem orçamento" },
      ctxOf(resolveLocal, cap),
    );
    const reason = String(
      cap.inserts.find((i) => i.table === "crm_lead_activities")?.values.reason,
    );
    expect(withoutRedundancia(ACTIVITY_LABELS.demand_closed, reason)).toBe(true);
    expect(reason).toBe("Perdido — sem orçamento");
  });
});

describe("crm_list_at_risk_leads", () => {
  it("does not leak business from another organization — every reading filters the org from the context", async () => {
    const cap = newCapturas();
    const filters: Array<Record<string, unknown>> = [];
    const spy: Resolve = (c) => {
      filters.push({ table: c.table, ...c.filtros });
      if(c.table==="organizations") return {data:{settings:{}},error:null};
      if (c.table !== "crm_leads") return { data: [], error: null };
      return {
        data: [
          {
            id: LEAD,
            title: "Deal",
            contact_id: CONTACT,
            owner_user_id: null,
            owner_kind: "ai_agent",
            owner_agent_id: "agente-1",
            stage_id: STAGE,
            last_activity_at: "2026-01-01T00:00:00Z",
            created_at: "2026-01-01T00:00:00Z",
            pipeline_id: "pipe-1",
          },
        ],
        error: null,
      };
    };

    await crmListAtRiskLeads.handler({ limit: 50, min_hours: undefined }, ctxOf(spy, cap));


    const tables = filters.map((f) => f.table);
    for (const expected of [
      "crm_leads",
      "ai_agents",
      "crm_stages",
      "cron_jobs",
      "conversations",
      "contacts",
      "demandas",
      "organizations",
      "calendar_appointments",
    ]) {


      expect(tables, `o radar não leu "${expected}"`).toContain(expected);
    }
    for (const reading of filters) {
      expect(reading.table === "organizations" ? reading.id : reading.organization_id, `leitura de "${reading.table}" sem filtro de org`).toBe(ORG);
    }
  });

  it("delivers open demands to the model without a next step", async () => {
    const cap = newCapturas();
    const resolveLocal: Resolve = (c) => {
      if (c.table !== "demandas") return { data: [], error: null };
      return {
        data: [
          {
            id: "d-1",
            contact_id: CONTACT,
            aberta_em: "2026-08-01T00:00:00Z",
            origem: "inbound",
            contacts: [{ display_name: "Cliente Um" }],
          },
        ],
        error: null,
      };
    };

    const r = (await crmListAtRiskLeads.handler(
      { limit: 50, min_hours: undefined },
      ctxOf(resolveLocal, cap),
    )) as { sem_proximo_passo: Array<Record<string, unknown>>; total_sem_proximo_passo: number };

    expect(r.total_sem_proximo_passo).toBe(1);
    expect(r.sem_proximo_passo[0]?.contact_id).toBe(CONTACT);
    expect(r.sem_proximo_passo[0]?.contact_name).toBe("Cliente Um");
  });

  it("the promise reaches the MODEL — the bridge assembles the handler description", () => {
    const ctx = {
      organizationId: ORG,
      role: "ai_operator",
      actor: { type: "ai_agent", id: "agente-1", role: "ai_operator" },
      apiTokenId: "tok-1",
      requestId: "run-1",
      supabase: {} as never,
    } as unknown as McpContext;
    const auth = {
      organizationId: ORG,
      role: "ai_operator",
      actor: ctx.actor,
      apiTokenId: "tok-1",
      scopes: ["mcp:read", "mcp:write", "actor:ai_agent", "role:ai_operator"],
    } as unknown as McpAuthResult;

    const mounted = pickToolsFromMcp({
      supabase: ctx.supabase,
      ctx,
      auth,
      toolIds: [crmListAtRiskLeads.name],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
    });

    const mountedLocal = mounted[crmListAtRiskLeads.name];
    expect(mountedLocal, "a capacidade não foi montada no turno").toBeDefined();
    expect(mountedLocal?.description).toBe(crmListAtRiskLeads.description);


    expect(mountedLocal?.description).toContain("sem_proximo_passo");
  });

  it("the description only promises a field that the payload actually delivers", async () => {
    const cap = newCapturas();
    const r = (await crmListAtRiskLeads.handler(
      { limit: 50, min_hours: undefined },
      ctxOf(() => ({ data: [], error: null }), cap),
    )) as Record<string, unknown>;

    const promised = [...crmListAtRiskLeads.description.matchAll(/`([a-z_]+)`/g)].map(
      (m) => m[1] as string,
    );
    const payloadLocal = new Set(Object.keys(r));
    const fieldsOfTop = promised.filter((p) => !p.startsWith("crm_"));

    expect(fieldsOfTop.length).toBeGreaterThan(0);
    for (const field of fieldsOfTop) {
      expect(payloadLocal.has(field), `a descrição promete \`${field}\`, que o payload não tem`).toBe(
        true,
      );
    }
  });
});
