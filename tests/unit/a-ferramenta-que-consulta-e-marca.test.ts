import { beforeEach, describe, expect, it, vi } from "vitest";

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

const { organizationAvailableSlots: timesFreeOfOrg, typeIdBySlug: idOfTypeBySlug } = await import("@/lib/agenda/consulta");
const { crmFindAndBookAppointment } = await import("@/lib/mcp/tools/agendamento");
const handlers = await import("@/app/api/v1/agenda/agendamentos/_handler");
const { temFerramentaDeMarcacao: hasToolOfMarking } = await import("@/lib/agent-engine/agent/inbound-turn");
const { ApiError } = await import("@/lib/api/types");



const ctx: McpContext = {
  organizationId: "org-1",
  role: "agent",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "tok-1",
  requestId: "req-1",
  supabase: {} as unknown as SupabaseClient,
};

const CONTACT = "11111111-1111-4111-8111-111111111111";

const SUCCESS: AvailabilityQueryResult = {
  ok: true,
  slots: [
    { inicio: new Date("2026-09-01T17:00:00Z"), fim: new Date("2026-09-01T17:30:00Z") },
    { inicio: new Date("2026-09-01T18:00:00Z"), fim: new Date("2026-09-01T18:30:00Z") },
  ],
  fusoDaRegra: "America/Sao_Paulo",
  publicouHorarios: true,
  fusoSuposto: false,
  fontesDefasadas: [],
  agendaExternaNuncaLida: false,
  googleCoberturaParcial: false,
};

const COMMITMENT = { id: "apt-1", status: "confirmed", meeting_state: "ready" };
const HOUR_14 = /14[:h]00/;

describe("crm_find_and_book_appointment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(timesFreeOfOrg).mockResolvedValue(SUCCESS);
    vi.mocked(idOfTypeBySlug).mockResolvedValue({ id: "tipo-1" } as never);
    vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue(COMMITMENT as never);
  });

  it("free time: book on the SAME call, at the same time as the calendar confirmed", async () => {
    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "14:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;

    expect(r.marcado).toBe(true);
    expect(handlers.marcarAgendamentoHandler).toHaveBeenCalledTimes(1);



    const [, goal, body] = vi.mocked(handlers.marcarAgendamentoHandler).mock.calls[0]!;
    expect((goal as { organization_id: string }).organization_id).toBe("org-1");
    expect((body as { starts_at: string }).starts_at).toBe("2026-09-01T17:00:00.000Z");
    expect((body as { contact_id: string }).contact_id).toBe(CONTACT);


    expect(r.inicio).toBe("2026-09-01T17:00:00.000Z");
    expect(String(r.quando)).toMatch(HOUR_14);
  });

  it("time requested outside the list: NOTHING is marked and the response shows the times of the day", async () => {
    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "16:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;

    expect(handlers.marcarAgendamentoHandler).not.toHaveBeenCalled();
    expect(r.marcado).toBe(false);
    expect(r.motivo).toBe("horario_indisponivel");



    const times = r.horarios as Array<{ inicio: string; quando: string }>;
    expect(times.length).toBeGreaterThan(0);
    expect(times.some((h) => HOUR_14.test(h.quando))).toBe(true);
  });

  it("the DAY is respected: slot from another day is not suitable for the requested time", async () => {
    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-02", horario: "14:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;



    expect(handlers.marcarAgendamentoHandler).not.toHaveBeenCalled();
    expect(r.marcado).toBe(false);
  });

  it("query refused by business does not cancel the shift: returns as a response to the model", async () => {
    vi.mocked(timesFreeOfOrg).mockResolvedValue({
      ok: false,
      codigo: "tipo_desconhecido",
      motivoParaCliente: "não existe atendimento com esse nome",
    } as never);

    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "14:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;

    expect(r.marcado).toBe(false);
    expect(r.motivo).toBe("tipo_desconhecido");
    expect(handlers.marcarAgendamentoHandler).not.toHaveBeenCalled();
  });

  it("Appointment refused after free time returns as a response, with the day attached", async () => {
    vi.mocked(handlers.marcarAgendamentoHandler).mockRejectedValue(
      new ApiError(409, "agenda_horario_indisponivel", undefined, "req-1", "slot tomado"),
    );

    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "14:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;

    expect(r.marcado).toBe(false);
    expect(r.motivo).toBe("agenda_horario_indisponivel");
    const times = r.horarios as Array<{ inicio: string; quando: string }>;
    expect(times.length).toBeGreaterThan(0);
    expect(times.some((h) => HOUR_14.test(h.quando))).toBe(false);
    expect(times.some((h) => /15[:h]00/.test(h.quando))).toBe(true);

    expect(String(r.mensagem)).not.toContain("crm_find_free_slots");
    expect(String(r.mensagem)).toContain("Offer the customer one of the options in `horarios` from this same response — don't call the lookup again.");
  });

  it("refusal of OTHER nature maintains her teaching — it does not become 'offer a time from the list'", async () => {
    vi.mocked(handlers.marcarAgendamentoHandler).mockRejectedValue(
      new ApiError(422, "agenda_tipo_desativado", undefined, "req-1", "tipo desativado"),
    );

    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "14:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;

    expect(r.marcado).toBe(false);
    expect(r.motivo).toBe("agenda_tipo_desativado");
    expect(String(r.mensagem)).toContain("Ask which other service works, or say someone from the team will confirm.");
    expect(String(r.mensagem)).not.toContain("acabou de ficar indisponível");
  });

  it("the rejected time was the ONLY time of the day: the teaching team orders consultation another day", async () => {


    vi.mocked(timesFreeOfOrg).mockResolvedValue({
      ...SUCCESS,
      slots: [{ inicio: new Date("2026-09-01T17:00:00Z"), fim: new Date("2026-09-01T17:30:00Z") }],
    });
    vi.mocked(handlers.marcarAgendamentoHandler).mockRejectedValue(
      new ApiError(409, "agenda_horario_indisponivel", undefined, "req-1", "slot tomado"),
    );

    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "14:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;

    expect(r.marcado).toBe(false);
    expect(r.horarios).toEqual([]);
    expect(String(r.mensagem)).toContain("crm_find_free_slots");
    expect(String(r.mensagem)).not.toContain("desta mesma resposta");
  });
  it("external calendar NEVER synchronized: the signal reaches the model, and the marking leaves with reservation", async () => {
    vi.mocked(timesFreeOfOrg).mockResolvedValue({ ...SUCCESS, agendaExternaNuncaLida: true });
    vi.mocked(handlers.marcarAgendamentoHandler).mockResolvedValue({
      ...COMMITMENT,
      status: "pending",
    } as never);

    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "14:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;

    expect(r.marcado).toBe(true);
    expect(r.agenda_externa_nunca_lida).toBe(true);
    expect(String(r.mensagem)).toContain("The time was RESERVED for this person, and nobody else can take it — but");
    expect(String(r.mensagem)).toContain("This agent's external calendar has never been synced, so there may be appointments that don't show up here.");
    expect(String(r.mensagem)).toContain("don't claim it's confirmed");
  });

  it("external agenda never read WITHOUT notice of the appointment: the reservation becomes the entire message", async () => {
    vi.mocked(timesFreeOfOrg).mockResolvedValue({ ...SUCCESS, agendaExternaNuncaLida: true });

    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "14:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;



    expect(String(r.mensagem)).toContain("This agent's external calendar has never been synced, so there may be appointments that don't show up here.");
    expect(String(r.mensagem).startsWith(" ")).toBe(false);
  });

  it("healthy agenda: no caveats are invented", async () => {
    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "14:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;

    expect(r.agenda_externa_nunca_lida).toBe(false);
    expect(String(r.mensagem ?? "")).not.toContain("nunca foi sincronizada");
  });

  it("refusal also publishes the signal: the schedule list comes from the same query", async () => {
    vi.mocked(timesFreeOfOrg).mockResolvedValue({ ...SUCCESS, agendaExternaNuncaLida: true });
    const r = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "consulta", dia: "2026-09-01", horario: "09:00", contact_id: CONTACT },
      ctx,
    )) as Record<string, unknown>;

    expect(r.marcado).toBe(false);
    expect(r.agenda_externa_nunca_lida).toBe(true);
  });

});

describe("temFerramentaDeMarcacao (#831)", () => {
  it("recognizes the JOINT tool as 'can record agenda'", () => {
    expect(hasToolOfMarking(["crm_find_and_book_appointment"])).toBe(true);
    expect(hasToolOfMarking(["crm_book_appointment"])).toBe(true);

    expect(hasToolOfMarking(["crm_find_free_slots"])).toBe(false);
  });

  it("RESCHEDULING alone is not marking — the gate does not widen beyond what #831 asks for", () => {
    expect(hasToolOfMarking(["crm_reschedule_appointment"])).toBe(false);
    expect(hasToolOfMarking(["crm_reschedule_appointment", "crm_find_free_slots"])).toBe(
      false,
    );

    expect(hasToolOfMarking(["crm_reschedule_appointment", "crm_book_appointment"])).toBe(
      true,
    );
  });

  it("o POINT OF USE: those who only reschedule receive the CONSULTATION block, not the one for booking", async () => {
    const { blocoResidenteDaAgenda: blockResidentOfCalendar } = await import("@/lib/agent-engine/agent/inbound-turn");

    const onlyReschedules = blockResidentOfCalendar([
      "crm_reschedule_appointment",
      "crm_find_free_slots",
    ]);
    expect(onlyReschedules).not.toBeNull();

    expect(onlyReschedules!).toContain("a team member confirms the time.");
    expect(onlyReschedules!).not.toContain("never confirm without checking");
    expect(onlyReschedules!).not.toContain("crm_book_appointment");
  });

  it("whoever has the joint appointment and the consultation DOES NOT hear the name of the separate appointment", async () => {
    const { blocoResidenteDaAgenda: blockResidentOfCalendar } = await import("@/lib/agent-engine/agent/inbound-turn");

    const block = blockResidentOfCalendar(["crm_find_free_slots", "crm_find_and_book_appointment"]);
    expect(block).not.toBeNull();
    expect(block!).toContain("never confirm without checking");
    expect(block!).toContain("crm_find_and_book_appointment");
    expect(block!).not.toContain("crm_book_appointment");
    expect(block!).not.toContain("crm_reschedule_appointment");
  });

  it("in EVERY combination of scheduling tools, the block only names those that the agent has", async () => {
    const { blocoResidenteDaAgenda: blockResidentOfCalendar, temFerramentaDeMarcacao: hasToolOfMarking } = await import(
      "@/lib/agent-engine/agent/inbound-turn"
    );
    const CALENDAR = [
      "crm_find_free_slots",
      "crm_book_appointment",
      "crm_reschedule_appointment",
      "crm_find_and_book_appointment",
    ];

    let blocksMedidos = 0;
    for (let mask = 0; mask < 1 << CALENDAR.length; mask++) {
      const has = CALENDAR.filter((_, i) => (mask & (1 << i)) !== 0);
      const block = blockResidentOfCalendar(["crm_update_lead_state", ...has]);
      if (block === null) continue;
      blocksMedidos++;
      for (const ausente of CALENDAR.filter((name) => !has.includes(name))) {
        expect(block, `[${has.join(", ")}] não tem ${ausente}`).not.toContain(ausente);
      }

      if (hasToolOfMarking(has)) {
        for (const brand of ["crm_book_appointment", "crm_find_and_book_appointment"]) {
          if (has.includes(brand)) expect(block, `[${has.join(", ")}]`).toContain(brand);
        }
      }
    }


    expect(blocksMedidos).toBe(14);
  });

  it("agent without any scheduling tool does not receive a block", async () => {
    const { blocoResidenteDaAgenda: blockResidentOfCalendar } = await import("@/lib/agent-engine/agent/inbound-turn");
    expect(blockResidentOfCalendar(["crm_update_lead_state"])).toBeNull();
  });
});
