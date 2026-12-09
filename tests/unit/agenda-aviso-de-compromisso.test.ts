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
const { bookAppointmentHandler: markAppointmentHandler, updateAppointmentHandler: changeAppointmentHandler } = await import(
  "@/app/api/v1/agenda/agendamentos/_handler"
);

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER = "bbbbbbbb-0000-4000-8000-00000000000b";
const TYPE = "cccccccc-0000-4000-8000-00000000000c";
const CONTACT = "dddddddd-0000-4000-8000-00000000000d";
const APPOINTMENT = "ffffffff-0000-4000-8000-00000000000f";
const LEAD = "eeeeeeee-0000-4000-8000-00000000000e";


const SCHEDULE = "2026-09-02T13:00:00.000Z";
const END = "2026-09-02T13:30:00.000Z";
const MEET = "https://meet.example.com/sala-2";
const NAME_OF_TYPE = "Limpeza de pele";
const SLUG_OF_TYPE = "limpeza-de-pele";

type Row = Record<string, unknown>;

interface Database {
  tipo: Row | null;
  contato: Row | null;
  agendamento: Row | null;
  criado: Row | null;
  vinculos: Row[];
  inserido: Record<string, Row[]>;
  emitidos: Row[];
}

let database: Database;

function dadoOfTable(table: string): unknown {
  switch (table) {
    case "calendar_event_types":
      return database.tipo;
    case "contacts":
      return database.contato;
    case "calendar_appointments":
      return database.agendamento;
    case "crm_lead_links":
      return database.vinculos;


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
        const patch = args.p_patch as Row;
        database.agendamento = { ...(database.agendamento ?? {}), ...patch, revision: 2 };
        return { data: database.agendamento, error: null };
      }
      if (fn === "emit_event") {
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

function trigger(): { event_type: string; payload: Row } {
  expect(
    triggers(),
    "o aviso não foi emitido: quem acompanha compromisso por webhook não fica sabendo de nada",
  ).toHaveLength(1);
  const row = triggers()[0]!;
  return { event_type: row.p_event_type as string, payload: row.p_payload as Row };
}

function coletaOk(): AvailabilityQueryResult {
  const start = new Date(SCHEDULE);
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

beforeEach(() => {
  vi.clearAllMocks();
  database = {
    tipo: {
      id: TYPE,
      slug: SLUG_OF_TYPE,
      name: NAME_OF_TYPE,
      is_active: true,
      duration_minutes: 30,
      default_owner_user_id: USER,
      requires_confirmation: false,
      location_kind: "in_person",
      location_details: "Sala 2 — Rua das Flores, 100",
    },
    contato: { id: CONTACT },
    agendamento: {
      id: APPOINTMENT,
      event_type_id: TYPE,
      owner_user_id: USER,
      contact_id: CONTACT,
      starts_at: SCHEDULE,
      ends_at: END,
      status: "confirmed",
      time_zone: "America/Sao_Paulo",
      location_kind: "in_person",
      location_details: "Sala 2 — Rua das Flores, 100",
      meeting_url: MEET,
    },
    criado: {
      id: APPOINTMENT,
      starts_at: SCHEDULE,
      ends_at: END,
      status: "confirmed",
      time_zone: "America/Sao_Paulo",
    },

    vinculos: [{ lead_id: LEAD }],
    inserido: {},
    emitidos: [],
  };
  vi.mocked(timesFreeOfOrg).mockImplementation(async () => coletaOk());
});

describe("the appointment notice (#1612)", () => {
  it("appointment.created brings start, end, zone, situation, type and location", async () => {
    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    const { event_type, payload } = trigger();
    expect(event_type).toBe("appointment.created");
    expect(payload).toMatchObject({
      appointment_id: APPOINTMENT,
      contact_id: CONTACT,


      time_zone: "America/Sao_Paulo",
      transicao: "confirmed",
      inicio: SCHEDULE,
      fim: END,
      situacao: "confirmed",
      tipo: { slug: SLUG_OF_TYPE, nome: NAME_OF_TYPE },
      local: { tipo: "in_person" },
      lead_ids: [LEAD],
    });
    expect(payload.local).toEqual({ tipo: "in_person" });
    expect(payload).not.toHaveProperty("meeting_url");
    expect(JSON.stringify(payload)).not.toContain("Rua das Flores");

    expect(payload.event_type_name).toBe(NAME_OF_TYPE);
  });

  it("without opt-in, the person responsible does NOT appear in the body", async () => {
    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    const { payload } = trigger();
    expect(payload).not.toHaveProperty("owner");
    expect(payload).not.toHaveProperty("owner_user_id");
    expect(payload).not.toHaveProperty("responsavel");
  });

  it("booking an absence issues appointment.no_show — and only once", async () => {
    const customer1 = customer();
    await changeAppointmentHandler(customer1, ctx, { id: APPOINTMENT, status: "no_show" });

    const first = trigger();
    expect(first.event_type).toBe("appointment.no_show");
    expect(first.payload.situacao).toBe("no_show");
    expect(first.payload.transicao).toBe("no_show");

    await changeAppointmentHandler(customer(), ctx, { id: APPOINTMENT, status: "no_show" });

    expect(
      triggers(),
      "o mesmo desfecho foi anunciado duas vezes: o receptor contaria a mesma falta por dois avisos",
    ).toHaveLength(1);
  });

  it("schedule attendance issues appointment.completed with the right situation", async () => {
    await changeAppointmentHandler(customer(), ctx, { id: APPOINTMENT, status: "completed" });

    const { event_type, payload } = trigger();
    expect(event_type).toBe("appointment.completed");
    expect(payload.situacao).toBe("completed");


    expect(payload.inicio).toBe(SCHEDULE);
  });
});
