import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { ALVO_DE_VINCULO_DO_AGENDAMENTO, VINCULO_DE_AGENDAMENTO } from "@/lib/calendar/tipos";
import type { AvailabilityQueryResult } from "@/lib/calendar/consulta";
import type { HandlerCtx } from "@/lib/api/handlers/types";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));

vi.mock("@/lib/calendar/consulta", async (original) => {
  const real = await original<typeof import("@/lib/calendar/consulta")>();
  return { ...real, organizationAvailableSlots: vi.fn() };
});

const { organizationAvailableSlots: timesFreeOfOrg } = await import("@/lib/calendar/consulta");
const { bookAppointmentHandler: markAppointmentHandler, updateAppointmentHandler: changeAppointmentHandler, cancelAppointmentHandler: cancelAppointmentHandler } =
  await import("@/app/api/v1/agenda/agendamentos/_handler");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER = "bbbbbbbb-0000-4000-8000-00000000000b";
const TYPE = "cccccccc-0000-4000-8000-00000000000c";
const CONTACT = "dddddddd-0000-4000-8000-00000000000d";
const DEAL = "eeeeeeee-0000-4000-8000-00000000000e";
const APPOINTMENT = "ffffffff-0000-4000-8000-00000000000f";

const SCHEDULE = "2026-09-02T13:00:00.000Z";
const OTHER_SCHEDULE = "2026-09-02T15:00:00.000Z";

type Row = Record<string, unknown>;

interface Database {
  tipo: Row | null;
  contato: Row | null;
  agendamento: Row | null;
  negocios: Row[];
  criado: Row | null;
  erroAoGravar: Record<string, string>;
  inserido: Record<string, Row[]>;
  rpc: Array<{ fn: string; args: Row }>;
}

let database: Database;

let scheduleOfertado: string;

function dealOpen(): Row {
  return {
    id: DEAL,
    organization_id: ORG,
    pipeline_id: "11111111-0000-4000-8000-000000000011",
    status: "open",
    last_activity_at: "2026-08-30T10:00:00.000Z",
    created_at: "2026-08-01T10:00:00.000Z",
  };
}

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
      return database.negocios;
    case "crm_pipelines":
      return null;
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
        const error = database.erroAoGravar[table];
        if (!error) (database.inserido[table] ??= []).push(row);
        const answer = {
          data: error ? null : (database.criado ?? row),
          error: error ? { message: error } : null,
        };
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
      database.rpc.push({ fn, args });
      if(fn==="fn_appointment_change") {
        expect(args.p_org).toBe(ORG);expect(args.p_id).toBe(APPOINTMENT);
        return {data:{...database.agendamento,...args.p_patch as Row,revision:2},error:null};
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


function activities(): Row[] {
  return database.inserido["crm_lead_activities"] ?? [];
}


function noticesOfTraceLost(): Array<{ fn: string; args: Row }> {
  return database.rpc.filter(
    (c) => c.fn === "emit_event" && c.args.p_event_type === "crm.activity_write_failed",
  );
}

beforeEach(() => {

  vi.clearAllMocks();
  scheduleOfertado = SCHEDULE;
  database = {
    tipo: {
      id: TYPE,
      name: "Consultation",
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
    negocios: [dealOpen()],
    criado: {
      id: APPOINTMENT,
      starts_at: SCHEDULE,
      ends_at: "2026-09-02T13:30:00.000Z",
      status: "confirmed",
      time_zone: "America/Sao_Paulo",
    },
    erroAoGravar: {},
    inserido: {},
    rpc: [],
  };
  vi.mocked(timesFreeOfOrg).mockImplementation(async () => coletaOk());
});

describe("the agenda records in the timeline", () => {
  it("marking is born as `appointment_scheduled` in the contact business", async () => {
    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    expect(
      activities(),
      "marcar não gravou atividade nenhuma: a equipe abre o dossiê do cliente e não vê que há consulta marcada — e quem lê a timeline conclui que ninguém falou com ele",
    ).toHaveLength(1);
    const row = activities()[0]!;
    expect(
      row.type,
      "a atividade nasceu com outro tipo: a timeline mostra uma frase errada sobre o que aconteceu, e ninguém desconfia de uma linha que existe",
    ).toBe("appointment_scheduled");
    expect(
      row.lead_id,
      "a atividade foi ancorada no negócio errado (ou no id do contato): o rastro da consulta aparece no dossiê de outra pessoa",
    ).toBe(DEAL);
    expect(
      row.source_id,
      "a atividade não aponta para o compromisso: quem vê a linha na timeline não tem como chegar ao horário marcado",
    ).toBe(APPOINTMENT);
    expect(
      row.actor_kind,
      "o autor humano virou outra coisa na timeline: a tela deixa de dizer que foi a atendente quem marcou",
    ).toBe("user");
    expect(
      row.organization_id,
      "a atividade nasceu carimbada com outra organização: a consulta aparece na timeline de um cliente de OUTRA empresa e some da do dono — a RLS não pega, porque a linha saiu de dentro já com o id errado",
    ).toBe(ORG);
  });

  it("the server TOKEN is not the AI: the agenda and timeline say the SAME authorship", async () => {
    const TOKEN_ID = "99999999-9999-4999-8999-999999999999";
    const token = { type: "api_token" as const, id: TOKEN_ID };

    await markAppointmentHandler(customer(), { ...ctx, actor: token }, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    const recorded = database.inserido["calendar_appointments"]?.[0];
    expect(
      recorded?.created_by_kind,
      "o agendamento nascido por token ficou carimbado como `ai`: a agenda atribui à IA o que a integração marcou, e a leitura de 'o que a IA marcou' incha",
    ).toBe("system");
    expect(
      activities()[0]?.actor_kind,
      "a timeline discordou do agendamento sobre o MESMO gesto — é esta divergência que a issue descreve",
    ).toBe("system");
    expect(
      recorded?.created_by_user_id,
      "o id do TOKEN foi para a coluna com FK para auth.users — em Postgres isso é violação de FK e a marcação morre com 500",
    ).toBeNull();
  });

  it("the commitment BELONGS to the business — without the link the dossier does not find what was marked", async () => {
    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    const links = database.inserido["crm_lead_links"] ?? [];
    expect(
      links,
      "o compromisso não foi vinculado ao negócio: a timeline diz que há consulta marcada, mas o dossiê não lista o horário — quem abre o negócio para ligar não acha o que foi combinado",
    ).toHaveLength(1);
    expect(
      links[0],
      "o vínculo nasceu apontando para outro lugar (negócio errado, alvo errado ou tipo de vínculo errado): o dossiê certo continua vazio e o compromisso pendura no de outra pessoa",
    ).toMatchObject({
      organization_id: ORG,
      lead_id: DEAL,
      target_kind: ALVO_DE_VINCULO_DO_AGENDAMENTO,
      target_id: APPOINTMENT,
      link_kind: VINCULO_DE_AGENDAMENTO,
    });
  });

  it("marking NO contact does not invent activity — the pair that proves that the probe sees", async () => {
    await markAppointmentHandler(customer(), ctx, { event_type_id: TYPE, starts_at: SCHEDULE });

    expect(
      activities(),
      "nasceu atividade para um compromisso sem contato: a timeline de alguém recebeu um agendamento que não é dele",
    ).toHaveLength(0);
    expect(
      database.inserido["calendar_appointments"],
      "o compromisso sem contato nem chegou a ser criado — a sonda está medindo um caminho que não aconteceu",
    ).toHaveLength(1);
  });

  it("cancel is born as `appointment_cancelled` — it is the operation that someone may want to deny having done", async () => {
    await cancelAppointmentHandler(customer(), ctx, { id: APPOINTMENT, reason: "cliente pediu" });

    expect(
      activities().map((l) => l.type),
      "cancelar não deixou rastro na timeline: o horário some da grade e ninguém consegue dizer quem desmarcou nem quando",
    ).toEqual(["appointment_cancelled"]);
  });

  it("rescheduling is born as `appointment_rescheduled`, not as cancellation followed by booking", async () => {
    scheduleOfertado = OTHER_SCHEDULE;
    await changeAppointmentHandler(customer(), ctx, { id: APPOINTMENT, starts_at: OTHER_SCHEDULE });

    expect(
      activities().map((l) => l.type),
      "remarcar contou outra história: a timeline diz que o cliente desistiu e voltou, quando ele só mudou de horário",
    ).toEqual(["appointment_rescheduled"]);
  });
});

describe("when timeline recording fails", () => {
  it("the mutation does NOT fall together — the agenda line continues to be born", async () => {


    database.erroAoGravar["crm_lead_activities"] = "23514: actor_kind inválido";

    const created = await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    expect(
      created.id,
      "a falha ao registrar derrubou a marcação: o cliente ouviu 'deu erro' e desligou, quando o horário dele estava livre e a operação era possível",
    ).toBe(APPOINTMENT);
    expect(
      database.inserido["calendar_appointments"],
      "o compromisso não foi gravado: a timeline levou a mutação junto com ela",
    ).toHaveLength(1);
    expect(
      activities(),
      "a atividade nasceu apesar do erro — o dublê não está simulando a recusa do banco, e o caso mede outra coisa",
    ).toHaveLength(0);
  });

  it("the NO BUSINESS branch counts the loss — control that proves the warning probe sees", async () => {
    database.negocios = [];

    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    expect(
      noticesOfTraceLost(),
      "nem o ramo previsto avisa: nenhuma perda de rastro desta feature chega ao event_log, e a garantia de '100% das mutações geram atividade' passa a ser afirmação sem medição",
    ).toHaveLength(1);
    expect(noticesOfTraceLost()[0]!.args.p_payload).toMatchObject({
      activity_type: "appointment_scheduled",
    });


    expect(
      database.inserido["crm_lead_links"] ?? [],
      "nasceu vínculo mesmo sem negócio para ancorar: o compromisso ficou pendurado num id que não é de negócio nenhum, e o dossiê que o listar mostra o dado de outro",
    ).toHaveLength(0);
  });

  it("⚠️ FROZEN DEBT: the ERROR branch does not count the loss — swallowed due to forgetfulness", async () => {
    database.erroAoGravar["crm_lead_activities"] = "23503: actor_agent_id viola FK";

    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    expect(
      noticesOfTraceLost(),
      "o handler passou a contar a falha de escrita da timeline (o que é o comportamento CERTO): troque este caso para exigir 1 aviso — a dívida foi paga",
    ).toHaveLength(0);
  });
});

describe("schedule recording location and observation in this appointment", () => {
  function rowOfCommitment(): Row {
    const rows = database.inserido["calendar_appointments"] ?? [];
    expect(rows, "o compromisso nem chegou a nascer — a sonda está no caminho errado").toHaveLength(
      1,
    );
    return rows[0]!;
  }

  it("what the screen sent beats the type's default, and does not fall into notes", async () => {
    database.tipo = { ...database.tipo, location_details: "Sala 2" };
    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
      location_details: "Rua das Flores, 10",
      description: "Trazer exames",
    });

    const row = rowOfCommitment();
    expect(row.location_details).toBe("Rua das Flores, 10");
    expect(row.description).toBe("Trazer exames");
    expect(
      row.notes,
      "observação gravada em notes: o calendário não publica notes, e o compromisso nasce mudo",
    ).toBeNull();
  });

  it("blank address does NOT inherit the type address — whoever deleted it wanted to delete it", async () => {
    database.tipo = { ...database.tipo, location_details: "Sala 2" };
    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
      location_details: "   ",
    });

    expect(rowOfCommitment().location_details).toBeNull();
  });

  it("without the fields, inherits the location of the type and is born without observation", async () => {
    database.tipo = { ...database.tipo, location_details: "Sala 2" };
    await markAppointmentHandler(customer(), ctx, {
      event_type_id: TYPE,
      starts_at: SCHEDULE,
      contact_id: CONTACT,
    });

    const row = rowOfCommitment();
    expect(row.location_details).toBe("Sala 2");
    expect(row.description).toBeNull();
  });
});
