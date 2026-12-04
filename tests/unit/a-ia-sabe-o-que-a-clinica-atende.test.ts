import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { ResultadoDaConsulta, ResultadoDosTipos, TipoDeAtendimento } from "@/lib/agenda/consulta";
import type { McpContext } from "@/lib/mcp/types";

vi.mock("@/app/api/v1/agenda/agendamentos/_handler", () => ({
  marcarAgendamentoHandler: vi.fn(),
  alterarAgendamentoHandler: vi.fn(),
  cancelarAgendamentoHandler: vi.fn(),
}));

vi.mock("@/lib/agenda/consulta", async (original) => {
  const real = await original<typeof import("@/lib/agenda/consulta")>();
  return {
    ...real,
    listaTiposDeAtendimento: vi.fn(),
    horariosLivresDaOrg: vi.fn(),
    listaAgendamentos: vi.fn(),
    idDoTipoPorSlug: vi.fn(),
  };
});

const { listaTiposDeAtendimento: listTypesOfService, horariosLivresDaOrg: timesFreeOfOrg } = await import("@/lib/agenda/consulta");
const { crmListEventTypes, crmConfirmAppointment, crmSetAppointmentOutcome, crmFindFreeSlots } =
  await import("@/lib/mcp/tools/agendamento");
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


function type(over: Partial<TipoDeAtendimento> = {}): TipoDeAtendimento {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    nome: "HOF e Botox",
    slug: "hof-e-botox",
    descricao: null,
    categoria: "procedimento",
    duracaoMin: 45,
    localKind: "in_person",
    localDetalhes: "Sala 2",
    precisaConfirmacao: false,
    ativo: true,
    donoPadraoId: "22222222-2222-4222-8222-222222222222",
    bufferAntesMin: 0,
    bufferDepoisMin: 0,
    antecedenciaMinimaMin: 120,
    janelaDeAgendamentoDias: 60,

    lembreteLigado: false,
    levarDadosDoNegocio: false,
    lembreteAntecedenciaMin: 1440,
    lembreteDegrausExtras: [],
    lembreteMensagem: null,
    lembreteMensagens: {},
    precoPadraoCents: null,
    ...over,
  };
}

function typesRespond(r: ResultadoDosTipos): void {
  vi.mocked(listTypesOfService).mockResolvedValue(r);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("crm_list_event_types — the missing capability", () => {
  it("delivers the SLUG, which is the handle that other tools require", async () => {
    typesRespond({ ok: true, tipos: [type()] });

    const r = (await crmListEventTypes.handler({}, ctx)) as { tipos: { slug: string }[] };

    expect(r.tipos[0]?.slug).toBe("hof-e-botox");
  });

  it("DOES NOT deliver the internal id — the slug exists so the model does not hallucinate uuid", async () => {


    typesRespond({ ok: true, tipos: [type()] });

    const r = (await crmListEventTypes.handler({}, ctx)) as { tipos: Record<string, unknown>[] };

    expect(r.tipos[0]).not.toHaveProperty("id");
    expect(JSON.stringify(r.tipos)).not.toContain("11111111-1111-4111-8111-111111111111");
  });

  it("translates local instead of leaking bank vocabulary", async () => {


    typesRespond({ ok: true, tipos: [type()] });

    const r = (await crmListEventTypes.handler({}, ctx)) as { tipos: { onde: string | null }[] };

    expect(r.tipos[0]?.onde).toBe("In person · Sala 2");
    expect(JSON.stringify(r.tipos)).not.toContain("in_person");
  });

  it("ONLY asks for assets to be collected — deactivated type is a dead end", async () => {
    typesRespond({ ok: true, tipos: [] });

    await crmListEventTypes.handler({}, ctx);

    const call = vi.mocked(listTypesOfService).mock.calls[0];
    expect(call?.[1]).toBe("org-1");

    expect(call?.[2]?.incluirInativos ?? false).toBe(false);
  });

  it("says it needs confirmation — changes what the agent says after booking", async () => {
    typesRespond({ ok: true, tipos: [type({ precisaConfirmacao: true })] });

    const r = (await crmListEventTypes.handler({}, ctx)) as {
      tipos: { precisa_confirmacao: boolean }[];
    };

    expect(r.tipos[0]?.precisa_confirmacao).toBe(true);
  });

  it("reading error becomes NAMED refusal, never empty list", async () => {


    typesRespond({
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: 'relation "calendar_event_types" does not exist',
      motivoParaCliente: "Não consegui ver o que a agenda oferece agora.",
    });

    const r = (await crmListEventTypes.handler({}, ctx)) as { motivo: string; mensagem: string };

    expect(r.motivo).toBe("erro_interno");


    expect(r.mensagem).not.toContain("relation");
  });
});

function databaseWithOneRow(row: Record<string, unknown>): SupabaseClient {
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = () => query;
  query.order = () => query;
  query.then = (resolves: (v: unknown) => unknown) =>
    Promise.resolve({ data: [row], error: null }).then(resolves);
  return { from: () => query } as unknown as SupabaseClient;
}


function rowOfDatabase(price: number | null): Record<string, unknown> {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    name: "HOF e Botox",
    slug: "hof-e-botox",
    description: null,
    category: "procedimento",
    duration_minutes: 45,
    location_kind: "in_person",
    location_details: "Sala 2",
    requires_confirmation: false,
    is_active: true,
    default_owner_user_id: null,
    buffer_before_minutes: 0,
    buffer_after_minutes: 0,
    minimum_notice_minutes: 120,
    booking_window_days: 60,
    reminder_enabled: false,
    levar_dados_do_negocio: false,
    reminder_channel_session_id: null,
    reminder_meta_template_id: null,
    reminder_minutes_before: 1440,
    reminder_extra_offsets_minutes: [],
    reminder_body: null,
    reminder_bodies: {},
    default_price_cents: price,
    service_enabled: false,
  };
}

async function typesReadOfDatabase(price: number | null): Promise<void> {
  const real =
    await vi.importActual<typeof import("@/lib/agenda/consulta")>("@/lib/agenda/consulta");
  typesRespond(await real.listaTiposDeAtendimento(databaseWithOneRow(rowOfDatabase(price)), "org-1"));
}

describe("crm_list_event_types — the price the front desk charges", () => {
  it("arrives in CENTS, equal to the default_price_cents of the column that commands it reads", async () => {
    await typesReadOfDatabase(18000);

    const r = (await crmListEventTypes.handler({}, ctx)) as {
      tipos: { preco_padrao_cents: number | null }[];
    };

    expect(r.tipos[0]?.preco_padrao_cents).toBe(18000);


    expect(Number.isInteger(r.tipos[0]?.preco_padrao_cents)).toBe(true);
    expect(JSON.stringify(r.tipos)).not.toContain("R$");
  });

  it("Type without price returns null — NOT zero, which would be 'free'", async () => {
    await typesReadOfDatabase(null);

    const r = (await crmListEventTypes.handler({}, ctx)) as {
      tipos: { preco_padrao_cents?: number | null }[];
    };



    expect(r.tipos[0]).toHaveProperty("preco_padrao_cents");
    expect(r.tipos[0]?.preco_padrao_cents).toBeNull();
  });
});

describe("crm_set_appointment_outcome — outcome is about the past", () => {
  it("commitment that has not yet begun is REFUSED, and refusal teaches the right path", async () => {


    vi.mocked(handlers.alterarAgendamentoHandler).mockRejectedValue(
      new ApiError(422, "agenda_ainda_nao_aconteceu", undefined, "req-1", "não começou"),
    );

    const r = (await crmSetAppointmentOutcome.handler(
      { appointment_id: "33333333-3333-4333-8333-333333333333", outcome: "no_show" },
      { ...ctx, actor: { type: "user", id: "bbbbbbbb-1111-4111-8111-111111111111", role: "manager" } },
    )) as { registrado: boolean; motivo: string; mensagem: string };

    expect(r.registrado).toBe(false);
    expect(r.motivo).toBe("agenda_ainda_nao_aconteceu");

    expect(r.mensagem).toContain("crm_cancel_appointment");
  });

  it("passes the requested outcome to the handler, without inventing a transition", async () => {
    vi.mocked(handlers.alterarAgendamentoHandler).mockResolvedValue({ id: "a1", status: "completed" });

    await crmSetAppointmentOutcome.handler(
      { appointment_id: "33333333-3333-4333-8333-333333333333", outcome: "completed" },
      { ...ctx, actor: { type: "user", id: "bbbbbbbb-1111-4111-8111-111111111111", role: "manager" } },
    );

    expect(vi.mocked(handlers.alterarAgendamentoHandler).mock.calls[0]?.[2]).toMatchObject({
      id: "33333333-3333-4333-8333-333333333333",
      status: "completed",
    });
  });
  it.each(["completed","no_show"] as const)("model proposes %s to the human and does not write presence",async outcome=>{
    const r=await crmSetAppointmentOutcome.handler({appointment_id:"33333333-3333-4333-8333-333333333333",outcome},ctx);
    expect(r).toMatchObject({registrado:false,requer_confirmacao_humana:true,href:"/app/agenda?compromisso=33333333-3333-4333-8333-333333333333"});
    expect(handlers.alterarAgendamentoHandler).not.toHaveBeenCalled();
  });
});

describe("crm_confirm_appointment", () => {
  it("confirms what was waiting for the person", async () => {
    vi.mocked(handlers.alterarAgendamentoHandler).mockResolvedValue({ id: "a1", status: "confirmed" });

    const r = (await crmConfirmAppointment.handler(
      { appointment_id: "33333333-3333-4333-8333-333333333333" },
      ctx,
    )) as { confirmado: boolean };

    expect(r.confirmado).toBe(true);
    expect(vi.mocked(handlers.alterarAgendamentoHandler).mock.calls[0]?.[2]).toMatchObject({
      status: "confirmed",
    });
  });
});


function gridOfFourDays(): { inicio: Date; fim: Date }[] {
  const slots: { inicio: Date; fim: Date }[] = [];
  for (const day of ["01", "02", "03", "04"]) {
    for (let i = 0; i < 10; i += 1) {
      const h = String(12 + Math.floor(i / 2)).padStart(2, "0");
      const m = i % 2 === 0 ? "00" : "30";
      slots.push({
        inicio: new Date(`2026-09-${day}T${h}:${m}:00Z`),
        fim: new Date(`2026-09-${day}T${h}:${m}:00Z`),
      });
    }
  }
  return slots;
}

function timesRespond(slots: { inicio: Date; fim: Date }[]): void {
  vi.mocked(timesFreeOfOrg).mockResolvedValue({
    ok: true,
    slots,
    fusoDaRegra: "America/Sao_Paulo",
    publicouHorarios: true,
    fusoSuposto: false,
    fontesDefasadas: [],
    agendaExternaNuncaLida: false,
    googleCoberturaParcial: false,
  } as ResultadoDaConsulta);
}

describe("crm_find_free_slots — what the model can read and choose", () => {
  it("each time comes with the local label next to the machine instant", async () => {
    timesRespond([
      { inicio: new Date("2026-09-04T17:00:00Z"), fim: new Date("2026-09-04T17:30:00Z") },
    ]);

    const r = (await crmFindFreeSlots.handler(
      { event_type_slug: "consulta", dias_a_frente: 7 },
      ctx,
    )) as { horarios: { inicio: string; quando: string }[] };


    expect(r.horarios[0]?.quando).toBe("sexta-feira 04/09 às 14:00");

    expect(r.horarios[0]?.inicio).toBe("2026-09-04T17:00:00.000Z");
  });

  it("cuts through the ceiling, but SPREADS over the days — cutting through the head would hide the week", async () => {
    timesRespond(gridOfFourDays());

    const r = (await crmFindFreeSlots.handler(
      { event_type_slug: "consulta", dias_a_frente: 7, limite: 8 },
      ctx,
    )) as { horarios: { quando: string }[]; total_de_horarios: number; ha_mais: boolean };

    expect(r.horarios).toHaveLength(8);
    const daysOffered = new Set(r.horarios.map((h) => h.quando.split(" às ")[0]));
    expect(daysOffered.size).toBe(4);


    expect(r.total_de_horarios).toBe(40);
    expect(r.ha_mais).toBe(true);
  });

  it("entire list returned: `ha_mais` is false and the total matches", async () => {

    timesRespond([
      { inicio: new Date("2026-09-04T17:00:00Z"), fim: new Date("2026-09-04T17:30:00Z") },
    ]);

    const r = (await crmFindFreeSlots.handler(
      { event_type_slug: "consulta", dias_a_frente: 7 },
      ctx,
    )) as { horarios: unknown[]; total_de_horarios: number; ha_mais: boolean };

    expect(r.horarios).toHaveLength(1);
    expect(r.total_de_horarios).toBe(1);
    expect(r.ha_mais).toBe(false);
  });
});
