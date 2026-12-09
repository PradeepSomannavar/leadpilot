import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AvailabilityQueryResult } from "@/lib/calendar/consulta";
import { ENTIDADE_DO_AGENDAMENTO } from "@/lib/calendar/tipos";
import type { HandlerCtx } from "@/lib/api/handlers/types";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));

vi.mock("@/lib/calendar/consulta", async (original) => {
  const real = await original<typeof import("@/lib/calendar/consulta")>();
  return { ...real, organizationAvailableSlots: vi.fn() };
});

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const { organizationAvailableSlots: timesFreeOfOrg } = await import("@/lib/calendar/consulta");
const { logger } = await import("@/lib/logger");
const { bookAppointmentHandler: markAppointmentHandler, updateAppointmentHandler: changeAppointmentHandler, cancelAppointmentHandler: cancelAppointmentHandler } =
  await import("@/app/api/v1/agenda/agendamentos/_handler");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER = "bbbbbbbb-0000-4000-8000-00000000000b";
const TYPE = "cccccccc-0000-4000-8000-00000000000c";
const CONTACT = "dddddddd-0000-4000-8000-00000000000d";
const APPOINTMENT = "ffffffff-0000-4000-8000-00000000000f";

const SCHEDULE = "2026-09-02T13:00:00.000Z";
const OTHER_SCHEDULE = "2026-09-02T15:00:00.000Z";

const NAME_OF_TYPE = "Limpeza de pele";

type Row = Record<string, unknown>;

interface Database {
  tipo: Row | null;
  contato: Row | null;
  agendamento: Row | null;
  criado: Row | null;
  inserido: Record<string, Row[]>;

  emitidos: Row[];

  recusaDoEmit: { message: string } | null;
}

let database: Database;
let scheduleOfertado: string;

function coletaOk(): AvailabilityQueryResult {
  const start = new Date(scheduleOfertado);
  return {
    ok: true,
    slots: [{ inicio: start, fim: new Date(start.getTime() + 30 * 60_000) }],
    fusoDaRegra: "America/Sao_Paulo",
    publicouHorarios: true,
    fusoSuposto: false,
    fontesDefasadas: [],
    agendaExternaNuncaLida: false,
    googleCoberturaParcial: false,
  };
}

function dadoOfTable(table: string): unknown {
  switch (table) {
    case "calendar_event_types":
      return database.tipo;
    case "contacts":
      return database.contato;
    case "calendar_appointments":
      return database.agendamento;


    case "crm_leads":
      return [];
    default:
      return null;
  }
}

function customer(): SupabaseClient {
  const reading = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["eq", "neq", "in", "is", "not", "or", "gte", "lte", "lt", "gt", "order", "limit"]) {
      chain[m] = () => chain;
    }
    const answer = () => ({ data: dadoOfTable(table), error: null });
    chain.maybeSingle = async () => answer();
    chain.single = async () => answer();
    chain.then = (r: (v: unknown) => unknown) =>
      r(table === "calendar_appointments" ? { data: [], error: null } : answer());
    return chain;
  };

  return {
    from: (table: string) => ({
      select: () => reading(table),
      insert: (row: Row) => {
        if (table === "event_log") {


          const refusal = {
            data: null,
            error: {
              code: "42501",
              message: 'new row violates row-level security policy for table "event_log"',
            },
          };
          return {
            select: () => ({ single: async () => refusal, maybeSingle: async () => refusal }),
            then: (r: (v: unknown) => unknown) => r(refusal),
          };
        }
        (database.inserido[table] ??= []).push(row);
        const answer = { data: database.criado ?? row, error: null };
        return {
          select: () => ({ single: async () => answer, maybeSingle: async () => answer }),
          then: (r: (v: unknown) => unknown) => r(answer),
        };
      },
      update: (patch: Row) => {
        const chain: Record<string, unknown> = {};
        const answer = () => ({ data: { ...(database.agendamento ?? {}), ...patch }, error: null });
        for (const m of ["eq", "in"]) chain[m] = () => chain;
        chain.select = () => chain;
        chain.single = async () => answer();
        chain.then = (r: (v: unknown) => unknown) => r(answer());
        return chain;
      },
    }),
    rpc: async (fn: string, args: Row) => {
      if (fn === "fn_appointment_change") {
        return { data: { ...database.agendamento, ...(args.p_patch as Row), revision: 2 }, error: null };
      }
      if (fn === "emit_event") {
        if (database.recusaDoEmit) return { data: null, error: database.recusaDoEmit };
        database.emitidos.push(args);
        return { data: "evento-1", error: null };
      }
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER, role: "admin" },
  requestId: "req-1",
};


function triggers(): Row[] {
  return database.emitidos.filter((l) => l.p_entity_kind === ENTIDADE_DO_AGENDAMENTO);
}


function trigger(): { event_type: string; payload: Row; organizacao: unknown } {
  expect(
    triggers(),
    "a transição não emitiu gatilho nenhum: o motor de regras não fica sabendo do compromisso e nenhuma automação de agenda roda — sem erro e sem log",
  ).toHaveLength(1);
  const row = triggers()[0]!;
  return {
    event_type: row.p_event_type as string,
    payload: row.p_payload as Row,
    organizacao: row.p_organization_id,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  scheduleOfertado = SCHEDULE;
  database = {
    tipo: {
      id: TYPE,
      name: NAME_OF_TYPE,
      is_active: true,
      duration_minutes: 30,
      default_owner_user_id: USER,
      requires_confirmation: false,
      location_kind: "in_person",
      location_details: null,
    },
    contato: { id: CONTACT },
    agendamento: {
      id: APPOINTMENT,
      event_type_id: TYPE,
      owner_user_id: USER,
      contact_id: CONTACT,
      starts_at: SCHEDULE,
      status: "confirmed",
      time_zone: "America/Sao_Paulo",
    },
    criado: {
      id: APPOINTMENT,
      starts_at: SCHEDULE,
      ends_at: "2026-09-02T13:30:00.000Z",
      status: "confirmed",
      time_zone: "America/Sao_Paulo",
    },
    inserido: {},
    emitidos: [],
    recusaDoEmit: null,
  };
  vi.mocked(timesFreeOfOrg).mockImplementation(async () => coletaOk());
});

describe("the four agenda triggers lead to the type of actual service", () => {
  it("appointment.created — the control: here the name ALWAYS arrived", async () => {
    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    const { event_type, payload } = trigger();
    expect(event_type).toBe("appointment.created");
    expect(
      payload.event_type_name,
      "nem o caminho que já estava certo leva o nome: a sonda está olhando para o lugar errado, e os outros três casos deste arquivo não valem nada",
    ).toBe(NAME_OF_TYPE);
  });

  it("appointment.confirmed — the 'notify me confirmed' rule only works if you know WHAT", async () => {
    database.agendamento!.status = "pending";

    await changeAppointmentHandler(customer(), ctx, { id: APPOINTMENT, status: "confirmed" });

    const { event_type, payload } = trigger();
    expect(event_type).toBe("appointment.confirmed");
    expect(
      payload.event_type_name,
      "a confirmação anuncia um nome genérico: a condição 'Tipo de atendimento contém …' que o editor de regras oferece nunca casa, e o operador que a configurou acha que configurou",
    ).toBe(NAME_OF_TYPE);
  });

  it("appointment.rescheduled — rescheduling also says what the schedule is about", async () => {
    scheduleOfertado = OTHER_SCHEDULE;

    await changeAppointmentHandler(customer(), ctx, { id: APPOINTMENT, starts_at: OTHER_SCHEDULE });

    const { event_type, payload } = trigger();
    expect(event_type).toBe("appointment.rescheduled");
    expect(
      payload.event_type_name,
      "a remarcação anuncia um nome genérico: quem quis avisar só a cliente de um tipo específico recebe uma regra que não dispara nunca",
    ).toBe(NAME_OF_TYPE);
  });

  it("appointment.cancelled — and cancel is where you most want to filter by type", async () => {
    await cancelAppointmentHandler(customer(), ctx, { id: APPOINTMENT, reason: "cliente pediu" });

    const { event_type, payload } = trigger();
    expect(event_type).toBe("appointment.cancelled");
    expect(
      payload.event_type_name,
      "o cancelamento anuncia um nome genérico: a regra de recuperação por tipo de atendimento não roda, e o horário vago não vira nada",
    ).toBe(NAME_OF_TYPE);
  });

  it("the DELETED type falls into the generic instead of overturning the cancellation", async () => {
    database.tipo = null;

    await cancelAppointmentHandler(customer(), ctx, { id: APPOINTMENT, reason: "cliente pediu" });

    expect(trigger().payload.event_type_name).toBe("Appointment");
    expect(
      database.emitidos,
      "o cancelamento caiu junto com a leitura do tipo: um compromisso fica sem desmarcar porque uma linha de catálogo sumiu",
    ).not.toHaveLength(0);
  });
});

describe("across the screen, the trigger arrives despite the event_log RLS", () => {
  it("confirm on the screen emits by emit_event, with the organization of the CONTEXT", async () => {
    database.agendamento!.status = "pending";

    await changeAppointmentHandler(customer(), ctx, { id: APPOINTMENT, status: "confirmed" });

    const { event_type, organizacao: organization } = trigger();
    expect(event_type).toBe("appointment.confirmed");
    expect(
      organization,
      "o evento saiu sem a organização do contexto autenticado: emit_event cairia na primeira organização do usuário, ou em nenhuma",
    ).toBe(ORG);
  });

  it("emit_event refused does not undo the marking — and leaves a trace in the log", async () => {
    database.recusaDoEmit = { message: "caller_not_authorized_for_org" };

    const created = await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    expect(created, "falhar em emitir derrubou um compromisso já gravado").toBeTruthy();
    expect(logger.error).toHaveBeenCalledWith(
      "[agenda] gatilho de automação não foi emitido",
      expect.objectContaining({ error: "caller_not_authorized_for_org", organization_id: ORG }),
    );
  });
});
