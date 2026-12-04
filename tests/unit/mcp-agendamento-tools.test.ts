import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type * as AgendaConsulta from "@/lib/agenda/consulta";
import type { AvailabilityQueryResult } from "@/lib/agenda/consulta";
import type { McpContext } from "@/lib/mcp/types";

vi.mock("@/app/api/v1/agenda/agendamentos/_handler", () => ({
  marcarAgendamentoHandler: vi.fn(),
  alterarAgendamentoHandler: vi.fn(),
  cancelarAgendamentoHandler: vi.fn(),
}));

vi.mock("@/lib/agenda/consulta", async (original) => {
  const real = await original<typeof AgendaConsulta>();
  return { ...real, organizationAvailableSlots: vi.fn(), listAppointments: vi.fn(), typeIdBySlug: vi.fn() };
});

const { organizationAvailableSlots: timesFreeOfOrg, listAppointments: listAppointments, typeIdBySlug: idDoTypeBySlug } = await import("@/lib/agenda/consulta");
const {
  crmFindFreeSlots,
  crmListAppointments,
  crmBookAppointment,
  crmFindAndBookAppointment,
  crmRescheduleAppointment,
  crmCancelAppointment,
} = await import("@/lib/mcp/tools/agendamento");
const handlers = await import("@/app/api/v1/agenda/agendamentos/_handler");
const { ApiError } = await import("@/lib/api/types");

const ctx: McpContext = {
  organizationId: "org-1",
  role: "agent",


  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "tok-1",
  requestId: "req-1",
  supabase: {} as unknown as SupabaseClient,
};

function respondeWith(r: AvailabilityQueryResult) {
  vi.mocked(timesFreeOfOrg).mockResolvedValue(r);
}

const SUCCESS: AvailabilityQueryResult = {
  ok: true,
  slots: [{ inicio: new Date("2026-09-01T14:00:00Z"), fim: new Date("2026-09-01T14:30:00Z") }],
  fusoDaRegra: "America/Sao_Paulo",
  publicouHorarios: true,
  fusoSuposto: false,
  fontesDefasadas: [],
  agendaExternaNuncaLida: false,
    googleCoberturaParcial: false,
};

describe("crm_find_free_slots", () => {
  beforeEach(() => vi.clearAllMocks());

  it("the DEFAULT path is relative — the model doesn't know what day it is", async () => {
    respondeWith(SUCCESS);
    await crmFindFreeSlots.handler({ event_type_slug: "consulta", dias_a_frente: 7 }, ctx);

    const params = vi.mocked(timesFreeOfOrg).mock.calls[0]![2];
    const days = (params.ate.getTime() - params.de.getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(7);

    expect(params.agora).toBeInstanceOf(Date);
  });

  it("without any period, takes 14 days — does not explode or return empty", async () => {
    respondeWith(SUCCESS);
    await crmFindFreeSlots.handler({ event_type_slug: "consulta" }, ctx);
    const params = vi.mocked(timesFreeOfOrg).mock.calls[0]![2];
    expect(Math.round((params.ate.getTime() - params.de.getTime()) / 86_400_000)).toBe(14);
  });

  it("the tool speaks SLUG, not uuid — the model does not invent slug", async () => {


    respondeWith(SUCCESS);
    await crmFindFreeSlots.handler({ event_type_slug: "consulta-inicial" }, ctx);
    expect(vi.mocked(timesFreeOfOrg).mock.calls[0]![2].eventTypeSlug).toBe("consulta-inicial");
  });

  it("a calendar day includes nighttime in Manaus, without asking the model to calculate UTC", async () => {
    respondeWith({
      ...SUCCESS,
      fusoDaRegra: "America/Manaus",
      slots: [
        { inicio: new Date("2026-09-13T01:00:00.000Z"), fim: new Date("2026-09-13T01:30:00.000Z") },


        { inicio: new Date("2026-09-14T01:00:00.000Z"), fim: new Date("2026-09-14T01:30:00.000Z") },


        { inicio: new Date("2026-09-14T05:00:00.000Z"), fim: new Date("2026-09-14T05:30:00.000Z") },
      ],
    });
    const r = (await crmFindFreeSlots.handler(
      { event_type_slug: "c", dia: "2026-09-13" },
      ctx,
    )) as { horarios: { inicio: string }[]; total_de_horarios: number };
    expect(r.horarios.map((h) => h.inicio)).toEqual(["2026-09-14T01:00:00.000Z"]);
    expect(r.total_de_horarios).toBe(1);

    const params = vi.mocked(timesFreeOfOrg).mock.calls[0]![2];
    expect(params.de.toISOString()).toBe("2026-09-12T10:00:00.000Z");
    expect(params.ate.toISOString()).toBe("2026-09-14T14:00:00.000Z");
  });

  describe("day and days_ahead together: the period STARTS on the day (#2889)", () => {

    const NOW = new Date("2026-08-20T15:00:00.000Z");
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => vi.useRealTimers());

    it("⚠️ day = TODAY with days_ahead — the case of GPT models — returns the period, not just today", async () => {


      respondeWith(SUCCESS);
      const r = (await crmFindFreeSlots.handler(
        { event_type_slug: "c", dia: "2026-08-20", dias_a_frente: 62 },
        ctx,
      )) as { horarios: { inicio: string }[]; total_de_horarios: number };
      expect(r.horarios.map((h) => h.inicio)).toEqual(["2026-09-01T14:00:00.000Z"]);
      const params = vi.mocked(timesFreeOfOrg).mock.calls[0]![2];
      expect(params.de.toISOString()).toBe(NOW.toISOString());
      expect(Math.round((params.ate.getTime() - params.de.getTime()) / 86_400_000)).toBe(62);
    });

    it("⚠️ future day with days_ahead = 1 still brings the entire requested day", async () => {


      respondeWith({
        ...SUCCESS,
        slots: [{ inicio: new Date("2026-09-05T20:00:00.000Z"), fim: new Date("2026-09-05T20:30:00.000Z") }],
      });
      const r = (await crmFindFreeSlots.handler(
        { event_type_slug: "c", dia: "2026-09-05", dias_a_frente: 1 },
        ctx,
      )) as { horarios: { inicio: string }[] };
      expect(r.horarios.map((h) => h.inicio)).toEqual(["2026-09-05T20:00:00.000Z"]);
      const params = vi.mocked(timesFreeOfOrg).mock.calls[0]![2];

      expect(params.de.toISOString()).toBe("2026-09-04T10:00:00.000Z");
      expect(params.ate.toISOString()).toBe("2026-09-06T14:00:00.000Z");
    });

    it("future day with days_ahead = 7: from the requested day onwards, without the day before", async () => {
      respondeWith({
        ...SUCCESS,
        slots: [

          { inicio: new Date("2026-09-05T00:00:00.000Z"), fim: new Date("2026-09-05T00:30:00.000Z") },
          { inicio: new Date("2026-09-05T14:00:00.000Z"), fim: new Date("2026-09-05T14:30:00.000Z") },
          { inicio: new Date("2026-09-11T20:00:00.000Z"), fim: new Date("2026-09-11T20:30:00.000Z") },
        ],
      });
      const r = (await crmFindFreeSlots.handler(
        { event_type_slug: "c", dia: "2026-09-05", dias_a_frente: 7 },
        ctx,
      )) as { horarios: { inicio: string }[] };
      expect(r.horarios.map((h) => h.inicio)).toEqual([
        "2026-09-05T14:00:00.000Z",
        "2026-09-11T20:00:00.000Z",
      ]);
      const params = vi.mocked(timesFreeOfOrg).mock.calls[0]![2];
      expect(params.de.toISOString()).toBe("2026-09-04T10:00:00.000Z");

      expect(params.ate.toISOString()).toBe("2026-09-12T14:00:00.000Z");
    });
  });

  it("legitimate single day order DOES NOT change: `dia` alone still clips that day", async () => {
    respondeWith(SUCCESS);
    const r = (await crmFindFreeSlots.handler(
      { event_type_slug: "c", dia: "2026-09-05" },
      ctx,
    )) as { horarios: unknown[]; total_de_horarios: number };


    expect(r.total_de_horarios).toBe(0);
    expect(r.horarios).toEqual([]);
    const params = vi.mocked(timesFreeOfOrg).mock.calls[0]![2];

    expect(params.de.toISOString()).toBe("2026-09-04T10:00:00.000Z");
    expect(params.ate.toISOString()).toBe("2026-09-06T14:00:00.000Z");
  });

  it("⚠️ the refusal that comes out is that of the CUSTOMER, never that of the OPERATOR", async () => {
    respondeWith({
      ok: false,
      codigo: "jornada_mal_configurada",
      motivoParaOperador: "fuso horário inválido (em `timezone`) — agenda de Marina Alves",
      motivoParaCliente: "Os horários ainda não estão disponíveis. Avise que a equipe confirma.",
    });
    const r = (await crmFindFreeSlots.handler({ event_type_slug: "c" }, ctx)) as {
      motivo: string;
      mensagem: string;
    };
    expect(r.motivo).toBe("jornada_mal_configurada");
    expect(r.mensagem).toBe("Os horários ainda não estão disponíveis. Avise que a equipe confirma.");
    expect(r.mensagem).not.toMatch(/timezone|Marina|campo/i);
  });

  it("the two signals that the empty list hides reach the MODEL", async () => {
    respondeWith({ ...SUCCESS, slots: [], publicouHorarios: false, fusoSuposto: true });
    const r = (await crmFindFreeSlots.handler({ event_type_slug: "c" }, ctx)) as {
      horarios: unknown[];
      publicou_horarios: boolean;
      fuso_suposto: boolean;
    };
    expect(r.horarios).toEqual([]);
    expect(r.publicou_horarios).toBe(false);
    expect(r.fuso_suposto).toBe(true);
  });

  it("CONTROL: success returns the times in ISO — otherwise the cases above would be empty", async () => {
    respondeWith(SUCCESS);
    const r = (await crmFindFreeSlots.handler({ event_type_slug: "c" }, ctx)) as {
      horarios: { inicio: string; fim: string }[];
    };
    expect(r.horarios).toHaveLength(1);
    expect(r.horarios[0]!.inicio).toBe("2026-09-01T14:00:00.000Z");
  });
});


describe("crm_list_appointments", () => {
  beforeEach(() => vi.clearAllMocks());

  it("⚠️ 'I don't know who' does NOT become an empty list — it becomes a question", async () => {
    vi.mocked(listAppointments).mockResolvedValue({
      ok: false,
      codigo: "sem_alvo",
      motivoParaOperador: "listagem sem recorte: informe contato, lead, dia ou responsável.",
      motivoParaCliente:
        "I need to know whose or which day. Ask which customer or which date you want to see the appointments for.",
    });
    const r = (await crmListAppointments.handler({}, ctx)) as {
      compromissos: unknown[];
      motivo: string;
      mensagem: string;
    };
    expect(r.motivo).toBe("sem_alvo");
    expect(r.mensagem).toMatch(/Ask which customer or which date you want to see the appointments for\./);

    expect(r.mensagem).not.toMatch(/contato, lead, dia ou responsável|recorte/);
  });

  it("lead WITHOUT commitment returns empty list — and here empty is the right answer", async () => {
    vi.mocked(listAppointments).mockResolvedValue({ ok: true, agendamentos: [] });
    const r = (await crmListAppointments.handler(
      { lead_id: "11111111-1111-4111-8111-111111111111" },
      ctx,
    )) as { compromissos: unknown[]; motivo?: string };
    expect(r.compromissos).toEqual([]);
    expect(r.motivo).toBeUndefined();
  });

  it("the cutout reaches the rule in one piece, and the limit has a pattern", async () => {
    vi.mocked(listAppointments).mockResolvedValue({ ok: true, agendamentos: [] });
    await crmListAppointments.handler({ contact_id: "22222222-2222-4222-8222-222222222222", dia: "2026-09-01" }, ctx);
    const params = vi.mocked(listAppointments).mock.calls[0]![2];
    expect(params.contactId).toBe("22222222-2222-4222-8222-222222222222");
    expect(params.dia).toBe("2026-09-01");
    expect(params.limite).toBe(20);
  });

  it("the situation comes from the bank's vocabulary, not from invented literals", async () => {
    const shape = crmListAppointments.inputSchema;
    expect(() => shape.situacao.parse("no_show")).not.toThrow();
    expect(() => shape.situacao.parse("done")).toThrow();
  });
});


describe("as escritas de agenda", () => {
  beforeEach(() => vi.clearAllMocks());

  it("⚠️ ApiError from the handler becomes a RESPONSE — exception would kill the turn", async () => {
    vi.mocked(idDoTypeBySlug).mockResolvedValue({ id: "t-1", nome: "Consultation" });
    vi.mocked(handlers.marcarAgendamentoHandler).mockRejectedValue(
      new ApiError(409, "agenda_horario_indisponivel", undefined, "req-1", "slot tomado"),
    );

    const r = (await crmBookAppointment.handler(
      { event_type_slug: "consulta", starts_at: "2026-09-01T14:00:00Z", contact_id: "c-1" },
      ctx,
    )) as { marcado: boolean; motivo: string; mensagem: string };

    expect(r.marcado).toBe(false);
    expect(r.motivo).toBe("agenda_horario_indisponivel");

    expect(r.mensagem).toMatch(/crm_find_free_slots/);
  });

  it("each code brings HIS teaching, not a generic phrase", async () => {


    vi.mocked(handlers.cancelarAgendamentoHandler).mockRejectedValue(
      new ApiError(409, "agenda_ja_cancelado", undefined, "req-1"),
    );
    const r = (await crmCancelAppointment.handler(
      { appointment_id: "11111111-1111-4111-8111-111111111111", reason: "cliente avisou" },
      ctx,
    )) as { cancelado: boolean; mensagem: string };
    expect(r.cancelado).toBe(false);
    expect(r.mensagem).toMatch(/It's not an error:/i);
  });

  it("CONTROL: INFRA error rises — distinction is the point", async () => {
    vi.mocked(handlers.alterarAgendamentoHandler).mockRejectedValue(new Error("conexão caiu"));
    await expect(
      crmRescheduleAppointment.handler(
        { appointment_id: "22222222-2222-4222-8222-222222222222", new_starts_at: "2026-09-02T10:00:00Z" },
        ctx,
      ),
    ).rejects.toThrow("conexão caiu");
  });

  it("unknown slug is rejected BEFORE calling the handler", async () => {
    vi.mocked(idDoTypeBySlug).mockResolvedValue(null);
    const r = (await crmBookAppointment.handler(
      { event_type_slug: "nao-existe", starts_at: "2026-09-01T14:00:00Z", contact_id: "c-1" },
      ctx,
    )) as { marcado: boolean; motivo: string; mensagem: string };
    expect(r.motivo).toBe("tipo_desconhecido");
    expect(r.mensagem).toMatch(/nao-existe|não existe atendimento/);
    expect(handlers.marcarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("reschedule calls CHANGE, never cancel+schedule", async () => {


    vi.mocked(handlers.alterarAgendamentoHandler).mockResolvedValue({ id: "a-1" });
    await crmRescheduleAppointment.handler(
      { appointment_id: "33333333-3333-4333-8333-333333333333", new_starts_at: "2026-09-02T10:00:00Z" },
      ctx,
    );
    expect(handlers.alterarAgendamentoHandler).toHaveBeenCalledTimes(1);
    expect(handlers.cancelarAgendamentoHandler).not.toHaveBeenCalled();
    expect(handlers.marcarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("address and observation passed to the handler; notes remains internal", async () => {
    vi.mocked(idDoTypeBySlug).mockResolvedValue({ id: "t-1", nome: "Consultation" });
    vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue({
      id: "a-1",
      status: "confirmed",
      meeting_state: null,
      meeting_url: null,
    });
    await crmBookAppointment.handler(
      {
        event_type_slug: "consulta",
        starts_at: "2026-09-01T14:00:00Z",
        contact_id: "11111111-1111-4111-8111-111111111111",
        location_details: "Rua 1",
        description: "Trazer RG",
        notes: "queixa interna",
      },
      ctx,
    );
    expect(handlers.marcarAgendamentoHandler).toHaveBeenCalledWith(
      ctx.supabase,
      expect.anything(),
      expect.objectContaining({
        location_details: "Rua 1",
        description: "Trazer RG",
        notes: "queixa interna",
      }),
    );
  });

  it("the organization comes from the CONTEXT of the agent, never from the argument", async () => {
    vi.mocked(handlers.cancelarAgendamentoHandler).mockResolvedValue({ id: "a-1" });
    await crmCancelAppointment.handler(
      { appointment_id: "44444444-4444-4444-8444-444444444444", reason: "cliente pediu" },
      ctx,
    );
    expect(vi.mocked(handlers.cancelarAgendamentoHandler).mock.calls[0]![1].organization_id).toBe("org-1");
  });
});

describe('Meet in the service contract',()=>{
 it('pending booking carries internal context and does not promise ready/sent link',async()=>{
  vi.mocked(idDoTypeBySlug).mockResolvedValue({id:'tipo'} as never);
  vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue({id:'appointment',meeting_state:'pending',meeting_url:null});
  const meetingBooking={sourceJobId:'job',claim:{worker_id:'worker',acquired_at:'2026-09-06 10:00:00.123456+00'},boundary:{organization_id:ctx.organizationId,contact_id:'contact',conversation_id:'conversation',service_revision:1,demanda_id:null,demanda_revision:null}};
  const result=await crmBookAppointment.handler({event_type_slug:'meet',starts_at:'2030-01-01T12:00:00Z',contact_id:'contact'},{...ctx,meetingBooking});
  expect(handlers.marcarAgendamentoHandler).toHaveBeenCalledWith(ctx.supabase,expect.objectContaining({meetingBooking}),expect.anything());
  expect(result).toMatchObject({ marcado: true, compromisso: { meeting_state: "pending", meeting_url: null }, mensagem: expect.stringContaining("still being created") });
  expect(crmBookAppointment.inputSchema).not.toHaveProperty('meetingBooking');expect(crmBookAppointment.inputSchema).not.toHaveProperty('authorized');
 });
 it('list returns usable ready URL, but not URL when pending',async()=>{
  vi.mocked(listAppointments).mockResolvedValue({ok:true,agendamentos:[{id:'ready',iniciaEm:'2030-01-01T12:00:00Z',terminaEm:'2030-01-01T13:00:00Z',fuso:'UTC',meetingState:'ready',meetingUrl:'https://meet.google.com/abc-defg-hij'},{id:'pending',iniciaEm:'2030-01-01T12:00:00Z',terminaEm:'2030-01-01T13:00:00Z',fuso:'UTC',meetingState:'pending',meetingUrl:'https://meet.google.com/old-link'}]} as never);
  const result=await crmListAppointments.handler({contact_id:'contact'},ctx);
  expect(JSON.stringify(result)).toContain('https://meet.google.com/abc-defg-hij');expect(JSON.stringify(result)).not.toContain('old-link');
 });
});

describe("guest_email in markup tools (#2062)", () => {
  beforeEach(() => vi.clearAllMocks());

  const MEMBERS: Record<string, Array<{ user_id: string; email: string; revoked_at: string | null }>> = {
    "org-1": [
      { user_id: "u-1", email: "Consultora@Empresa.com", revoked_at: null },
      { user_id: "u-3", email: "ex-socio@empresa.com", revoked_at: "2026-01-01T00:00:00Z" },
    ],
    "org-2": [{ user_id: "u-2", email: "vendedor@outra.com", revoked_at: null }],
  };
  const EMAIL_BY_ID = new Map(
    Object.values(MEMBERS).flat().map((m) => [m.user_id, m.email] as const),
  );
  function supabaseOfTeam(): SupabaseClient {
    return {
      from: (table: string) => {
        expect(table).toBe("user_organizations");
        const filters: Record<string, unknown> = {};
        const q = {
          select: () => q,
          eq: (column: string, value: unknown) => ((filters[column] = value), q),
          is: (column: string, value: unknown) => ((filters[column] = value), q),
          then: (ok: (r: unknown) => unknown) =>
            Promise.resolve({
              data: Object.entries(MEMBERS)
                .filter(([org]) => !("organization_id" in filters) || org === filters.organization_id)
                .flatMap(([, ms]) => ms)
                .filter((m) => !("revoked_at" in filters) || m.revoked_at === filters.revoked_at)
                .map((m) => ({ user_id: m.user_id })),
              error: null,
            }).then(ok),
        };
        return q;
      },
      auth: {
        admin: {
          getUserById: async (id: string) => ({
            data: { user: { id, email: EMAIL_BY_ID.get(id) } },
            error: null,
          }),
        },
      },
    } as unknown as SupabaseClient;
  }
  const ctxOfTeam: McpContext = { ...ctx, supabase: supabaseOfTeam() };

  function brandConfirmed() {
    vi.mocked(idDoTypeBySlug).mockResolvedValue({ id: "t-1", nome: "Consultation" });
    vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue({
      id: "a-1",
      status: "confirmed",
      meeting_state: null,
      meeting_url: null,
    });
  }
  const ORDER = { event_type_slug: "consulta", starts_at: "2026-09-01T14:00:00Z", contact_id: "c-1" };

  it("team member passes, case insensitive (decision from #2077)", async () => {
    brandConfirmed();
    const r = (await crmBookAppointment.handler(
      { ...ORDER, guest_email: "CONSULTORA@empresa.COM" },
      ctxOfTeam,
    )) as { marcado: boolean };
    expect(r.marcado).toBe(true);
    expect(handlers.marcarAgendamentoHandler).toHaveBeenCalledTimes(1);
  });

  it("Email from outside the team is declined and NOTHING is marked", async () => {
    brandConfirmed();
    const r = (await crmBookAppointment.handler(
      { ...ORDER, guest_email: "cliente.ditou@gmail.com" },
      ctxOfTeam,
    )) as { marcado: boolean; motivo: string };
    expect(r).toMatchObject({ marcado: false, motivo: "convidado_fora_da_equipe" });
    expect(handlers.marcarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("member of ANOTHER company refuses like stranger — the conference belongs to the shift org", async () => {
    brandConfirmed();
    const ofOther = await crmBookAppointment.handler(
      { ...ORDER, guest_email: "vendedor@outra.com" },
      ctxOfTeam,
    );
    const unknown = await crmBookAppointment.handler(
      { ...ORDER, guest_email: "ninguem@lugar-nenhum.com" },
      ctxOfTeam,
    );
    expect(ofOther).toMatchObject({ marcado: false, motivo: "convidado_fora_da_equipe" });

    expect(ofOther).toEqual(unknown);
    expect(handlers.marcarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("REVOKED member is no longer on the team", async () => {
    brandConfirmed();
    const r = await crmBookAppointment.handler(
      { ...ORDER, guest_email: "ex-socio@empresa.com" },
      ctxOfTeam,
    );
    expect(r).toMatchObject({ marcado: false, motivo: "convidado_fora_da_equipe" });
  });

  it("crm_find_and_book_appointment refuses email from outside via the SAME route", async () => {
    vi.mocked(timesFreeOfOrg).mockResolvedValue({ ...SUCCESS, fusoDaRegra: "UTC" });
    brandConfirmed();
    const r = await crmFindAndBookAppointment.handler(
      {
        event_type_slug: "consulta",
        dia: "2026-09-01",
        horario: "14:00",
        contact_id: "c-1",
        guest_email: "cliente.ditou@gmail.com",
      },
      ctxOfTeam,
    );
    expect(r).toMatchObject({ marcado: false, motivo: "convidado_fora_da_equipe" });
    expect(handlers.marcarAgendamentoHandler).not.toHaveBeenCalled();


    expect((r as { horarios: Array<{ inicio: string }> }).horarios.map((h) => h.inicio)).toContain(
      "2026-09-01T14:00:00.000Z",
    );
  });

  it("crm_book_appointment WITHOUT guest_email does not ask the handler for the field — and it is not an error", async () => {
    vi.mocked(idDoTypeBySlug).mockResolvedValue({ id: "t-1", nome: "Consultation" });
    vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue({
      id: "a-1",
      status: "confirmed",
      meeting_state: null,
      meeting_url: null,
    });
    await crmBookAppointment.handler(
      { event_type_slug: "consulta", starts_at: "2026-09-01T14:00:00Z", contact_id: "c-1" },
      ctx,
    );
    expect(handlers.marcarAgendamentoHandler).toHaveBeenCalledTimes(1);
    const input = vi.mocked(handlers.marcarAgendamentoHandler).mock.calls[0]![2];
    expect(input).not.toHaveProperty("guest_email");

    expect(crmBookAppointment.inputSchema).not.toHaveProperty("guest_email_obrigatorio");
  });

  it("crm_book_appointment passes valid guest_email to the handler, which already records it", async () => {
    vi.mocked(idDoTypeBySlug).mockResolvedValue({ id: "t-1", nome: "Consultation" });
    vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue({
      id: "a-1",
      status: "confirmed",
      meeting_state: null,
      meeting_url: null,
    });
    await crmBookAppointment.handler(
      {
        event_type_slug: "consulta",
        starts_at: "2026-09-01T14:00:00Z",
        contact_id: "c-1",
        guest_email: "consultora@empresa.com",
      },
      ctxOfTeam,
    );
    expect(vi.mocked(handlers.marcarAgendamentoHandler).mock.calls[0]![2]).toMatchObject({
      guest_email: "consultora@empresa.com",
    });
  });

  it("crm_book_appointment REJECTS guest_email which is not an email, before the handler", async () => {

    expect(() => crmBookAppointment.inputSchema.guest_email!.parse("não-e-email")).toThrow();
    expect(() =>
      crmBookAppointment.inputSchema.guest_email!.parse("oi@exemplo.com"),
    ).not.toThrow();
  });

  it("crm_find_and_book_appointment passes guest_email to appointment handler", async () => {

    vi.mocked(timesFreeOfOrg).mockResolvedValue({ ...SUCCESS, fusoDaRegra: "UTC" });
    vi.mocked(idDoTypeBySlug).mockResolvedValue({ id: "t-1", nome: "Consultation" });
    vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue({
      id: "a-1",
      status: "confirmed",
      meeting_state: null,
      meeting_url: null,
    });
    const r = (await crmFindAndBookAppointment.handler(
      {
        event_type_slug: "consulta",
        dia: "2026-09-01",
        horario: "14:00",
        contact_id: "c-1",
        guest_email: "consultora@empresa.com",
      },
      ctxOfTeam,
    )) as { marcado: boolean };
    expect(r.marcado).toBe(true);
    expect(vi.mocked(handlers.marcarAgendamentoHandler).mock.calls[0]![2]).toMatchObject({
      guest_email: "consultora@empresa.com",
    });
  });

  it("crm_find_and_book_appointment WITHOUT guest_email: for marked without the field in the handler input", async () => {
    vi.mocked(timesFreeOfOrg).mockResolvedValue({ ...SUCCESS, fusoDaRegra: "UTC" });
    vi.mocked(idDoTypeBySlug).mockResolvedValue({ id: "t-1", nome: "Consultation" });
    vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue({
      id: "a-1",
      status: "confirmed",
      meeting_state: null,
      meeting_url: null,
    });
    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "14:00", contact_id: "c-1" },
      ctx,
    )) as { marcado: boolean };
    expect(r.marcado).toBe(true);
    expect(vi.mocked(handlers.marcarAgendamentoHandler).mock.calls[0]![2]).not.toHaveProperty(
      "guest_email",
    );
  });

  it("crm_find_and_book_appointment REJECT invalid guest_email", async () => {
    expect(() =>
      crmFindAndBookAppointment.inputSchema.guest_email!.parse("x"),
    ).toThrow();
    expect(() =>
      crmFindAndBookAppointment.inputSchema.guest_email!.parse("confidente@exemplo.com"),
    ).not.toThrow();
  });
});

describe("marking idempotence", () => {
  it("forwards the foreign key and stable job to the shared handler", async () => {
    vi.clearAllMocks();
    vi.mocked(idDoTypeBySlug).mockResolvedValue({ id: "t-1", nome: "Consultation" });
    vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue({
      id: "a-1",
      status: "confirmed",
      meeting_state: "none",
      meeting_url: null,
    });

    await crmBookAppointment.handler(
      {
        event_type_slug: "consulta",
        starts_at: "2026-09-01T14:00:00Z",
        contact_id: "11111111-1111-4111-8111-111111111111",
      },
      {
        ...ctx,
        idempotencyKey: "00000000-0000-4000-8000-0000000000cc",
        sourceJobId: "00000000-0000-4000-8000-0000000000bb",
      },
    );

    expect(vi.mocked(handlers.marcarAgendamentoHandler).mock.calls[0]?.[1]).toMatchObject({
      idempotencyKey: "00000000-0000-4000-8000-0000000000cc",
      sourceJobId: "00000000-0000-4000-8000-0000000000bb",
    });
  });
});
