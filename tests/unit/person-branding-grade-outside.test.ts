import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withServiceJob, guardServiceTools } from "@/lib/customer-service/fronteira-server";
import type { JobRow, Queryable } from "@/lib/agent-engine/queue/queue";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));

const { updateAppointmentHandler: changeAppointmentHandler, bookAppointmentHandler: markAppointmentHandler, canBookOutsideWorkingHours: canMarkOutOfGrid } = await import(
  "@/app/api/v1/agenda/agendamentos/_handler"
);

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const OWNER = "bbbbbbbb-0000-4000-8000-00000000000b";
const OTHER_OWNER = "bbbbbbbb-0000-4000-8000-0000000000bb";
const TYPE = "cccccccc-0000-4000-8000-00000000000c";
const CONNECTION = "eeeeeeee-0000-4000-8000-00000000000e";
const MY_COMMITMENT = "ffffffff-0000-4000-8000-00000000000f";

const PERSON: Actor = { type: "user", id: OWNER, role: "admin" };
const AGENT: Actor = { type: "ai_agent", id: "run-1", role: "agent" };
const TOKEN: Actor = { type: "api_token", id: "tok-1", role: "admin" };
const WEBHOOK: Actor = { type: "webhook_source", id: "src-1" };

const NOW = new Date("2026-10-05T12:00:00.000Z");


const IN_GRID = "2026-10-07T13:00:00.000Z";
const OUT_OF_GRID = "2026-10-07T13:30:00.000Z";
const END_DO_FIT = "2026-10-07T14:30:00.000Z";

type Row = Record<string, unknown>;

function readField(row: Row, column: string): unknown {

  return column.split(".").reduce<unknown>((value, key) => (value as Row | null)?.[key], row);
}

function instant(value: unknown): number {
  return new Date(String(value)).getTime();
}

interface Database {
  tabelas: Record<string, Row[]>;
  client: SupabaseClient;
}

type Look = "tudo" | "atendente";
const ESCONDIDAS_ATTENDANT = new Set(["calendar_connections", "calendar_selected_external_events"]);

function databaseInMemory(tables: Record<string, Row[]>, look: Look = "tudo"): Database {
  const reading = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    const visible = () => (look === "atendente" && ESCONDIDAS_ATTENDANT.has(table) ? [] : (tables[table] ?? []));
    const rows = () => visible().filter((row) => filters.every((f) => f(row)));
    const chain = {
      eq: (c: string, v: unknown) => (filters.push((l) => readField(l, c) === v), chain),
      neq: (c: string, v: unknown) => (filters.push((l) => readField(l, c) !== v), chain),
      lt: (c: string, v: unknown) => (filters.push((l) => instant(readField(l, c)) < instant(v)), chain),
      gt: (c: string, v: unknown) => (filters.push((l) => instant(readField(l, c)) > instant(v)), chain),
      gte: (c: string, v: unknown) => (filters.push((l) => instant(readField(l, c)) >= instant(v)), chain),
      lte: (c: string, v: unknown) => (filters.push((l) => instant(readField(l, c)) <= instant(v)), chain),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(ok, failure),
    };
    return chain;
  };

  const client = {
    from: (table: string) => ({
      select: () => reading(table),
      insert: (row: Row) => {
        const recorded = { id: `novo-${(tables[table] ?? []).length + 1}`, ...row };
        (tables[table] ??= []).push(recorded);
        const answer = { data: recorded, error: null };
        return {
          select: () => ({ single: async () => answer }),
          then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok),
        };
      },
    }),
    rpc: async (fn: string, args: Row) => {
      if (fn === "fn_google_coverage") return { data: false, error: null };


      if (fn === "fn_calendar_owner_google_busy_time") {
        const occupy = (tables.calendar_selected_external_events ?? []).filter((l) => {
          const connection = l.calendar_connections as Row;
          return (
            l.organization_id === args.p_org &&
            connection.user_id === args.p_owner &&
            instant(l.starts_at) < instant(args.p_ate) &&
            instant(l.ends_at) > instant(args.p_de)
          );
        });
        return {
          data: occupy.map((l) => ({
            starts_at: l.starts_at,
            ends_at: l.ends_at,
            transparency: l.transparency,
            status: l.status,
            connection_status: (l.calendar_connections as Row).status,
          })),
          error: null,
        };
      }
      if (fn === "fn_calendar_owner_google_connections") {
        const doOwner = (tables.calendar_connections ?? []).filter(
          (l) => l.organization_id === args.p_org && l.user_id === args.p_owner,
        );
        return { data: doOwner.map((l) => ({ status: l.status, last_sync_at: l.last_sync_at })), error: null };
      }
      if (fn === "fn_appointment_change") {
        const row = (tables.calendar_appointments ?? []).find((l) => l.id === args.p_id);
        if (!row) return { data: null, error: { code: "P0002", message: "não achou" } };
        Object.assign(row, args.p_patch as Row, { revision: Number(row.revision) + 1 });
        return { data: { ...row }, error: null };
      }
      if (fn === "fn_teammates_can_edit_calendar") return { data: true, error: null };


      if (fn === "emit_event") return { data: null, error: null };
      throw new Error(`[dublê] rpc não prevista: ${fn}`);
    },
  } as unknown as SupabaseClient;

  return { tabelas: tables, client };
}


function appointment(start: string, end: string, extra: Row = {}): Row {
  return {
    id: `ag-${start}-${String(extra.status ?? "confirmed")}-${String(extra.owner_user_id ?? OWNER)}`,
    organization_id: ORG,
    event_type_id: TYPE,
    owner_user_id: OWNER,
    contact_id: null,
    starts_at: start,
    ends_at: end,
    status: "confirmed",
    time_zone: "America/Sao_Paulo",
    revision: 1,
    ...extra,
  };
}


function eventDoGoogle(start: string, end: string, owner: string = OWNER): Row {
  return {
    organization_id: ORG,
    connection_id: CONNECTION,
    starts_at: start,
    ends_at: end,
    transparency: "opaque",
    status: "confirmed",
    calendar_connections: { user_id: owner, status: "healthy" },
  };
}

function calendar(
  args: {
    agendamentos?: Row[];
    eventosDoGoogle?: Row[];
    olhar?: Look;

    fimDaJornada?: string;

    diasBloqueados?: string[];

    bufferAntesMin?: number;

    bufferDepoisMin?: number;
  } = {},
): Database {
  return databaseInMemory({
    calendar_event_types: [
      {
        id: TYPE,
        organization_id: ORG,
        name: "Avaliação",
        is_active: true,
        duration_minutes: 60,
        buffer_before_minutes: args.bufferAntesMin ?? 0,
        buffer_after_minutes: args.bufferDepoisMin ?? 0,
        minimum_notice_minutes: 120,
        slot_interval_minutes: null,
        booking_window_days: 30,
        default_owner_user_id: OWNER,
        requires_confirmation: false,
        location_kind: "in_person",
        location_details: null,
      },
    ],
    attendant_availability: [
      {
        organization_id: ORG,
        user_id: OWNER,
        schedule: {
          timezone: "America/Sao_Paulo",
          windows: [{ dow: 3, start: "09:00", end: args.fimDaJornada ?? "18:00" }],
        },
      },
    ],
    calendar_availability_exceptions: (args.diasBloqueados ?? []).map((day) => ({
      organization_id: ORG,
      user_id: OWNER,
      exception_date: day,
      is_unavailable: true,

      start_minute: 0,
      end_minute: 1440,
    })),
    calendar_connections: [
      { organization_id: ORG, user_id: OWNER, status: "healthy", last_sync_at: NOW.toISOString() },
    ],
    calendar_appointments: args.agendamentos ?? [],
    calendar_selected_external_events: args.eventosDoGoogle ?? [],
  }, args.olhar);
}

function ctx(actor: Actor): HandlerCtx {
  return { organization_id: ORG, actor, requestId: "req-1" };
}

const REFUSAL = { status: 422, code: "agenda_horario_indisponivel" };


function created(database: Database): Row[] {
  return (database.tabelas.calendar_appointments ?? []).filter((l) => String(l.id).startsWith("novo-"));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("who scores outside the grid", () => {
  it("a PERSON can — it’s the fit they agreed with the client", () => {
    expect(canMarkOutOfGrid(PERSON)).toBe(true);
  });

  it("the AI, server token, and webhook cannot", () => {
    expect(canMarkOutOfGrid(AGENT)).toBe(false);
    expect(canMarkOutOfGrid(TOKEN)).toBe(false);
    expect(canMarkOutOfGrid(WEBHOOK)).toBe(false);
  });
});

describe("mark — the rule at the point of use", () => {
  it("CONTROL: AI marks ON the grid when the schedule is free", async () => {


    const database = calendar();
    await markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: IN_GRID });
    expect(created(database), "a IA não conseguiu marcar nem o horário que a grade oferece").toHaveLength(1);
  });

  it("off-grid AI is REFUSED — even with free schedule", async () => {
    const database = calendar();
    await expect(
      markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: OUT_OF_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(created(database), "a IA marcou num horário que a agenda nunca ofereceu").toHaveLength(0);
  });

  it("off-grid server token is REFUSED — integration does not choose snap", async () => {
    const database = calendar();
    await expect(
      markAppointmentHandler(database.client, ctx(TOKEN), { event_type_id: TYPE, starts_at: OUT_OF_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(created(database)).toHaveLength(0);
  });

  it("the person outside the grid, in free time, MARKS", async () => {
    const database = calendar();
    await markAppointmentHandler(database.client, ctx(PERSON), { event_type_id: TYPE, starts_at: OUT_OF_GRID });
    expect(created(database), "a pessoa não conseguiu marcar o encaixe").toHaveLength(1);
    expect(created(database)[0]).toMatchObject({ starts_at: OUT_OF_GRID, ends_at: END_DO_FIT });
  });

  it("the person even schedules OUT OF HOURS — the fit does not require grid rules", async () => {

    const database = calendar();
    await markAppointmentHandler(database.client, ctx(PERSON), {
      event_type_id: TYPE,
      starts_at: "2026-10-07T23:00:00.000Z",
    });
    expect(created(database), "o encaixe ainda respeita o expediente — a pessoa não consegue marcar depois do horário").toHaveLength(1);
  });

  it("what DOES NOT occupy does not block the fit: pulled over, cancelled, missing, another person responsible", async () => {
    const database = calendar({
      agendamentos: [

        appointment("2026-10-07T12:30:00.000Z", OUT_OF_GRID),
        appointment(OUT_OF_GRID, END_DO_FIT, { status: "cancelled" }),
        appointment(OUT_OF_GRID, END_DO_FIT, { status: "no_show" }),
        appointment(OUT_OF_GRID, END_DO_FIT, { owner_user_id: OTHER_OWNER }),
      ],
    });
    await markAppointmentHandler(database.client, ctx(PERSON), { event_type_id: TYPE, starts_at: OUT_OF_GRID });
    expect(
      created(database),
      "o encaixe foi recusado por algo que não ocupa o horário — cancelado/falta liberam, e a agenda de outra pessoa não é a deste dono",
    ).toHaveLength(1);
  });

  it("the person outside the grid upon ANOTHER APPOINTMENT is REFUSED", async () => {
    const database = calendar({ agendamentos: [appointment(IN_GRID, "2026-10-07T14:00:00.000Z")] });
    await expect(
      markAppointmentHandler(database.client, ctx(PERSON), { event_type_id: TYPE, starts_at: OUT_OF_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(created(database), "duas pessoas na mesma cadeira: o encaixe passou por cima de um compromisso").toHaveLength(0);
  });

  it("the person outside the grid on top of a GOOGLE CALENDAR event is REFUSED", async () => {


    const database = calendar({ eventosDoGoogle: [eventDoGoogle(IN_GRID, "2026-10-07T14:00:00.000Z")] });
    await expect(
      markAppointmentHandler(database.client, ctx(PERSON), { event_type_id: TYPE, starts_at: OUT_OF_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(
      created(database),
      "o encaixe marcou em cima de um compromisso do Google Agenda que a grade estava escondendo",
    ).toHaveLength(0);
  });
});

describe("the grid (IA) — the same collection that the fitting reads", () => {

  it("the AI IN the grid on top of a GOOGLE event from the same person responsible is REFUSED", async () => {
    const database = calendar({ eventosDoGoogle: [eventDoGoogle(IN_GRID, "2026-10-07T14:00:00.000Z")] });
    await expect(
      markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: IN_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(
      created(database),
      "a IA marcou em cima do Google Agenda do responsável — a grade não recebeu o que a coleta trouxe",
    ).toHaveLength(0);
  });

  it("the AI IN the grid with a Google event from ANOTHER BRAND responsible — his agenda is not this owner’s", async () => {
    const database = calendar({
      eventosDoGoogle: [eventDoGoogle(IN_GRID, "2026-10-07T14:00:00.000Z", OTHER_OWNER)],
    });
    await markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: IN_GRID });
    expect(
      created(database),
      "o Google de outra pessoa ocupou a agenda deste responsável — a coleta perdeu o filtro de dono",
    ).toHaveLength(1);
  });

  it("the AI IN the grid on top of ANOTHER SCHEDULE is REFUSED", async () => {
    const database = calendar({ agendamentos: [appointment(IN_GRID, "2026-10-07T14:00:00.000Z")] });
    await expect(
      markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: IN_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(created(database), "a IA marcou em cima de um compromisso que já existe").toHaveLength(0);
  });
});

describe("OWNER's Google is valid for those who don't see his connection (issue #879)", () => {
  const ATTENDANT: Actor = { type: "user", id: "bbbbbbbb-0000-4000-8000-0000000000a7", role: "agent" };

  it("CONTROL: with the attendant's eyes and without Google, the BRAND plug-in — looking alone doesn't stop", async () => {
    const database = calendar({ olhar: "atendente" });
    await markAppointmentHandler(database.client, ctx(ATTENDANT), { event_type_id: TYPE, starts_at: OUT_OF_GRID });
    expect(created(database)).toHaveLength(1);
  });

  it("the attendant's FITTING on the owner's Google is REFUSED", async () => {
    const database = calendar({
      olhar: "atendente",
      eventosDoGoogle: [eventDoGoogle(IN_GRID, "2026-10-07T14:00:00.000Z")],
    });
    await expect(
      markAppointmentHandler(database.client, ctx(ATTENDANT), { event_type_id: TYPE, starts_at: OUT_OF_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(
      created(database),
      "o atendente marcou em cima do Google do dono — a coleta leu a ocupação com o olhar de quem pergunta",
    ).toHaveLength(0);
  });

  it("GRADE, with a client that does not see the connection, also REFUSES the owner's Google time", async () => {
    const database = calendar({
      olhar: "atendente",
      eventosDoGoogle: [eventDoGoogle(IN_GRID, "2026-10-07T14:00:00.000Z")],
    });
    await expect(
      markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: IN_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(created(database), "a grade ofereceu o horário do Google do dono a quem não enxerga a conexão").toHaveLength(0);
  });
});

describe("the date exception is the LOCAL day — night in negative time zone (issue #878)", () => {


  const NIGHT = "2026-10-08T00:00:00.000Z";

  it("CONTROL: no blocking, AI sets at 9pm on Wednesday", async () => {
    const database = calendar({ fimDaJornada: "23:00" });
    await markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: NIGHT });
    expect(created(database), "a grade não oferece 21:00 nem sem bloqueio — o caso abaixo não provaria nada").toHaveLength(1);
  });

  it("AI at 21:00 on a BLOCKED day is REFUSED — the exception is fetched on the local day, not UTC", async () => {
    const database = calendar({ fimDaJornada: "23:00", diasBloqueados: ["2026-10-07"] });
    await expect(
      markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: NIGHT }),
    ).rejects.toMatchObject(REFUSAL);
    expect(created(database), "a IA marcou às 21:00 de um dia bloqueado: a coleta procurou a exceção no dia UTC").toHaveLength(0);
  });

  it("to PEOPLE at 9:00 pm on the blocked day BRAND — the fitting eliminates the date exception, on purpose", async () => {
    const database = calendar({ fimDaJornada: "23:00", diasBloqueados: ["2026-10-07"] });
    await markAppointmentHandler(database.client, ctx(PERSON), { event_type_id: TYPE, starts_at: NIGHT });
    expect(created(database)).toHaveLength(1);
  });
});

describe("reschedule — same rule", () => {
  const MY_START = IN_GRID;
  const MY_END = "2026-10-07T14:00:00.000Z";

  function my(): Row {
    return { ...appointment(MY_START, MY_END), id: MY_COMMITMENT };
  }

  function scheduleDoMy(database: Database): unknown {
    return database.tabelas.calendar_appointments!.find((l) => l.id === MY_COMMITMENT)!.starts_at;
  }

  it("AI rescheduling out of grid is REFUSED", async () => {
    const database = calendar({ agendamentos: [my()] });
    await expect(
      changeAppointmentHandler(database.client, ctx(AGENT), { id: MY_COMMITMENT, starts_at: "2026-10-07T16:30:00.000Z" }),
    ).rejects.toMatchObject(REFUSAL);
    expect(scheduleDoMy(database)).toBe(MY_START);
  });

  it("the person moves the socket closer to HIMSELF — the commitment itself is not conflict", async () => {
    const database = calendar({ agendamentos: [my()] });
    await changeAppointmentHandler(database.client, ctx(PERSON), { id: MY_COMMITMENT, starts_at: OUT_OF_GRID });
    expect(
      scheduleDoMy(database),
      "o compromisso se viu como conflito ao ser movido 30 minutos: o encaixe nasce possível e fica preso",
    ).toBe(OUT_OF_GRID);
  });

  it("the person rescheduling above ANOTHER APPOINTMENT is REFUSED", async () => {
    const database = calendar({
      agendamentos: [my(), appointment("2026-10-07T17:00:00.000Z", "2026-10-07T18:00:00.000Z")],
    });
    await expect(
      changeAppointmentHandler(database.client, ctx(PERSON), { id: MY_COMMITMENT, starts_at: "2026-10-07T16:30:00.000Z" }),
    ).rejects.toMatchObject(REFUSAL);
    expect(scheduleDoMy(database)).toBe(MY_START);
  });

  it("the person rescheduling a GOOGLE CALENDAR event is REFUSED", async () => {
    const database = calendar({
      agendamentos: [my()],
      eventosDoGoogle: [eventDoGoogle("2026-10-07T17:00:00.000Z", "2026-10-07T18:00:00.000Z")],
    });
    await expect(
      changeAppointmentHandler(database.client, ctx(PERSON), { id: MY_COMMITMENT, starts_at: "2026-10-07T16:30:00.000Z" }),
    ).rejects.toMatchObject(REFUSAL);
    expect(scheduleDoMy(database)).toBe(MY_START);
  });

  it("the AI moves to just AFTER the end itself, with a break before — the appointment does not occupy itself", async () => {
    const database = calendar({ agendamentos: [my()], bufferAntesMin: 30 });
    await changeAppointmentHandler(database.client, ctx(AGENT), {
      id: MY_COMMITMENT,
      starts_at: MY_END,
    });
    expect(
      scheduleDoMy(database),
      "o compromisso se viu como conflito ao ser movido para o minuto seguinte ao próprio fim: o horário de saída cruzou a janela alargada",
    ).toBe(MY_END);
  });

  it("CONTROL: with the same interval, the destiny that invades the breath of ANOTHER commitment is REFUSED", async () => {
    const database = calendar({
      agendamentos: [my(), appointment("2026-10-07T14:15:00.000Z", "2026-10-07T14:45:00.000Z")],
      bufferAntesMin: 30,
    });
    await expect(
      changeAppointmentHandler(database.client, ctx(AGENT), { id: MY_COMMITMENT, starts_at: "2026-10-07T15:00:00.000Z" }),
    ).rejects.toMatchObject(REFUSAL);
    expect(scheduleDoMy(database), "o intervalo deixou de valer contra outro compromisso").toBe(MY_START);
  });

  it("CONTROL: without gap, the SAME destination pasted on the neighbor is ACCEPTED", async () => {


    const database = calendar({
      agendamentos: [my(), appointment("2026-10-07T14:15:00.000Z", "2026-10-07T14:45:00.000Z")],
    });
    await changeAppointmentHandler(database.client, ctx(AGENT), { id: MY_COMMITMENT, starts_at: "2026-10-07T15:00:00.000Z" });
    expect(scheduleDoMy(database), "o ajuste do intervalo encostou na ocupação real").toBe("2026-10-07T15:00:00.000Z");
  });
});

describe("the interval before service is valid for WRITING, not just for reading (issue #876)", () => {
  const NEIGHBOR_START = "2026-10-07T12:00:00.000Z";
  const NEIGHBOR_END = "2026-10-07T12:45:00.000Z";

  it("CONTROL: without a configured interval, the AI sticks to the previous appointment", async () => {
    const database = calendar({ agendamentos: [appointment(NEIGHBOR_START, NEIGHBOR_END)] });
    await markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: IN_GRID });
    expect(created(database), "sem intervalo, colar no vizinho é o comportamento de sempre").toHaveLength(1);
  });

  it("CONTROL: neighbor that ends EXACTLY at the end of the interval does not slash — the interval does not gain weight", async () => {
    const database = calendar({
      agendamentos: [appointment("2026-10-07T12:00:00.000Z", "2026-10-07T12:30:00.000Z")],
      bufferAntesMin: 30,
    });
    await markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: IN_GRID });
    expect(created(database), "o intervalo barrou um vizinho que respeita o intervalo pedido").toHaveLength(1);
  });

  it("the AI dial WITHIN the interval before service is REFUSED", async () => {
    const database = calendar({ agendamentos: [appointment(NEIGHBOR_START, NEIGHBOR_END)], bufferAntesMin: 30 });
    await expect(
      markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: IN_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(created(database), "a escrita aceitou o horário que a leitura esconde: a coleta ignorou o intervalo").toHaveLength(0);
  });

  it("the break also reaches the neighboring GOOGLE AGENDA event", async () => {
    const database = calendar({
      eventosDoGoogle: [eventDoGoogle(NEIGHBOR_START, NEIGHBOR_END)],
      bufferAntesMin: 30,
    });
    await expect(
      markAppointmentHandler(database.client, ctx(AGENT), { event_type_id: TYPE, starts_at: IN_GRID }),
    ).rejects.toMatchObject(REFUSAL);
    expect(created(database)).toHaveLength(0);
  });
});



describe("taken during diary consultation", () => {
  it.each(["handler direto", "ferramenta do turno"])(
    "%s does not reserve after the human takes over in the query",
    async (path) => {
      const database = calendar();
      let current = true;
      const rpc = database.client.rpc.bind(database.client);
      vi.spyOn(database.client, "rpc").mockImplementation(((name: string, args?: Record<string, unknown>) => {
        const answer = rpc(name, args);
        return answer.then((result) => {
          if (name === "fn_calendar_owner_google_busy_time") current = false;
          return result;
        });
      }) as typeof database.client.rpc);
      const boundary = {
        organization_id: ORG,
        contact_id: "contato",
        conversation_id: "conversa",
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
        status: "open",
        demanda_fechada_em: null,
      };
      const db = {
        query: async (sql: string) => ({
          rows: [sql.includes("from job_queue") ? { current: current } : boundary],
        }),
      } as unknown as Queryable;
      const work = {
        id: "trabalho",
        organization_id: ORG,
        contact_id: "contato",
        kind: "inbound_turn",
        locked_by: "worker",
        claim_acquired_at: "2026-10-05T12:00:00Z",
        payload: { service_boundary: boundary },
      } as unknown as JobRow;
      const entry = { event_type_id: TYPE, starts_at: IN_GRID };
      await withServiceJob(db, work, async () => {
        const effect = async () => markAppointmentHandler(database.client, ctx(AGENT), entry);
        const tools = guardServiceTools({
          crm_book_appointment: { inputSchema: {} as never, execute: effect },
        });
        await expect(
          path === "handler direto"
            ? effect()
            : tools!.crm_book_appointment!.execute!({}, {} as never),
        ).rejects.toThrow("service_boundary_stale");
      });
      expect(current).toBe(false);
      expect(created(database)).toHaveLength(0);
    },
  );
});
