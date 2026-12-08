import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  tipos: vi.fn(),
  horarios: vi.fn(),
  lista: vi.fn(),
  marcar: vi.fn(),
  remarcar: vi.fn(),
  auditoria: vi.fn(async () => undefined),
}));

vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: calls.auditoria }));

vi.mock("@/lib/mcp/tools/agendamento", async () => {
  const { z } = await import("zod");
  return {
    crmListEventTypes: { name: "crm_list_event_types", inputSchema: {}, handler: calls.tipos },
    crmFindFreeSlots: {
      name: "crm_find_free_slots",
      inputSchema: {
        event_type_slug: z.string(),
        dia: z.string().optional(),
        dias_a_frente: z.number().optional(),
      },
      handler: calls.horarios,
    },
    crmListAppointments: { name: "crm_list_appointments", inputSchema: {}, handler: calls.lista },
    crmBookAppointment: {
      name: "crm_book_appointment",
      inputSchema: {
        event_type_slug: z.string(),
        starts_at: z.string(),
        contact_id: z.string(),
      },
      handler: calls.marcar,
    },
    crmRescheduleAppointment: {
      name: "crm_reschedule_appointment",
      inputSchema: { appointment_id: z.string(), new_starts_at: z.string() },
      handler: calls.remarcar,
    },
  };
});

import {
  speakDateTime,
  buildVoiceCalendar,
  normalizeTime,
  type VoiceCalendar,
} from "./agenda-da-voz";

const START = "2030-01-07T17:00:00.000Z";

function calendarOf(contactId: string | null = "contato-1"): VoiceCalendar {
  return buildVoiceCalendar({
    supabase: { from: vi.fn() } as never,
    organizationId: "org-da-ligacao",
    callId: "chamada-1",
    agentId: "agente-1",
    contactId,
  });
}


function contextOf(handler: { mock: { calls: unknown[][] } }, index = 0) {
  return handler.mock.calls[index]![1] as {
    organizationId: string;
    contatoDoTurno?: string;
    role: string;
    actor: { type: string; id: string; agent_id?: string };
  };
}


function entryOf(handler: { mock: { calls: unknown[][] } }, index = 0) {
  return handler.mock.calls[index]![0] as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  calls.tipos.mockResolvedValue({
    tipos: [
      { slug: "consulta-inicial", nome: "Consulta inicial", duracao_minutos: 30 },
      { slug: "retorno", nome: "Follow-up", duracao_minutos: 15 },
    ],
  });
  calls.horarios.mockResolvedValue({
    horarios: [
      { inicio: START, quando: "segunda-feira 07/01 às 14:00" },
      { inicio: "2030-01-08T12:00:00.000Z", quando: "terça-feira 08/01 às 09:00" },
    ],
    publicou_horarios: true,
  });
  calls.lista.mockResolvedValue({
    compromissos: [
      {
        id: "3f0c1b7a-2d7e-4c1f-9a55-8f0f2f9e1d10",
        titulo: "Consulta inicial",
        inicio: "2030-01-07T17:00:00.000Z",
        quando: "segunda-feira 07/01 às 14:00",
        situacao: "confirmed",
        tipo: { slug: "consulta-inicial", nome: "Consulta inicial" },
      },
    ],
  });
  calls.marcar.mockResolvedValue({
    marcado: true,
    compromisso: { quando: "segunda-feira 07/01 às 14:00" },
    aguarda_confirmacao: false,
  });
  calls.remarcar.mockResolvedValue({
    remarcado: true,
    compromisso: { quando: "terça-feira 08/01 às 09:00" },
  });
});

describe("short speech", () => {
  it("translates calendar label into speech", () => {
    expect(speakDateTime("segunda-feira 07/01 às 14:00")).toBe("Monday, January 7, at 2 PM");
    expect(speakDateTime("terça-feira 08/01 às 09:30")).toBe("Tuesday, January 8, at 9:30 AM");
  });

  it("accepts the ways that the model speaks", () => {
    expect(normalizeTime("14")).toBe("14:00");
    expect(normalizeTime("14h")).toBe("14:00");
    expect(normalizeTime("14h30")).toBe("14:30");
    expect(normalizeTime("9:05")).toBe("09:05");
    expect(normalizeTime("meio-dia")).toBeNull();
    expect(normalizeTime("25:00")).toBeNull();
  });
});

describe("leitura", () => {
  it("lists the types by text handler, in the connection organization", async () => {
    const speech = await calendarOf().listarTipos();

    expect(calls.tipos).toHaveBeenCalledTimes(1);
    expect(contextOf(calls.tipos).organizationId).toBe("org-da-ligacao");
    expect(speech).toContain("Consulta inicial, 30 minutes");
    expect(speech.split(/(?<=[.!?])\s+/).length).toBeLessThanOrEqual(2);
  });

  it("find free time without letting the organization come from the arguments", async () => {
    const speech = await calendarOf().horariosLivres({
      tipo: "consulta-inicial",
      dias_a_frente: 7,

      organization_id: "org-intrusa",
    } as never);

    expect(entryOf(calls.horarios)).toEqual({ event_type_slug: "consulta-inicial", dias_a_frente: 7 });
    expect(contextOf(calls.horarios).organizationId).toBe("org-da-ligacao");
    expect(speech).toContain("Monday, January 7, at 2 PM");
  });

  it("lists only the appointments of the call contact", async () => {
    const speech = await calendarOf().listarCompromissos({});

    expect(entryOf(calls.lista)).toEqual({ limite: 20 });
    expect(contextOf(calls.lista).contatoDoTurno).toBe("contato-1");
    expect(speech).toContain("Monday, January 7, at 2 PM");

    expect(speech).not.toMatch(/3f0c1b7a/);
  });
});

describe("(d) prepare do not write, confirm mark", () => {
  it("preparation of MARK resolves the time in the handler and only writes it in the second step", async () => {
    const calendar = calendarOf();

    const preparation = await calendar.preparar({ tipo: "consulta-inicial", hora: "14:00", dias_a_frente: 7 });

    expect("recusa" in preparation).toBe(false);
    if ("recusa" in preparation) return;
    expect(preparation.operacao).toBe("marcar");
    expect(preparation.args).toEqual({ event_type_slug: "consulta-inicial", starts_at: START });
    expect(preparation.resumo).toBe("Consulta inicial, Monday, January 7, at 2 PM.");

    expect(calls.marcar).not.toHaveBeenCalled();

    const speech = await calendar.executar(preparation.operacao, preparation.args);

    expect(calls.marcar).toHaveBeenCalledTimes(1);
    expect(entryOf(calls.marcar)).toEqual({
      event_type_slug: "consulta-inicial",
      starts_at: START,
      contact_id: "contato-1",
    });
    expect(contextOf(calls.marcar).organizationId).toBe("org-da-ligacao");
    expect(speech).toBe("Done: I booked Monday, January 7, at 2 PM.");
    expect(speech).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
  });

  it("when the type requires approval, the line does NOT say it is confirmed", async () => {
    calls.marcar.mockResolvedValueOnce({
      marcado: true,
      compromisso: { quando: "segunda-feira 07/01 às 14:00" },
      aguarda_confirmacao: true,
    });
    const calendar = calendarOf();

    const speech = await calendar.executar("marcar", {
      event_type_slug: "consulta-inicial",
      starts_at: START,
    });

    expect(speech).toContain("The time is reserved and the team will confirm.");
    expect(speech.toLowerCase()).not.toContain("está marcado");
  });

  it("no contact identified, does not prepare and does not write", async () => {
    const calendar = calendarOf(null);

    const preparation = await calendar.preparar({ tipo: "consulta-inicial", hora: "14:00" });

    expect("recusa" in preparation).toBe(true);
    if (!("recusa" in preparation)) return;
    expect(preparation.recusa).toContain("I can't book through this call because I didn't identify your profile.");
    expect(calls.horarios).not.toHaveBeenCalled();
    expect(calls.marcar).not.toHaveBeenCalled();
  });

  it("time without vacancy is rejected with alternatives — and nothing is written", async () => {
    const calendar = calendarOf();

    const preparation = await calendar.preparar({ tipo: "consulta-inicial", hora: "16:00" });

    expect("recusa" in preparation).toBe(true);
    if (!("recusa" in preparation)) return;
    expect(preparation.recusa).toContain("There's no opening at that time.");
    expect(preparation.recusa).toContain("I have Monday, January 7, at 2 PM and Tuesday, January 8, at 9 AM.");
    expect(calls.marcar).not.toHaveBeenCalled();
  });
});

describe("(e) remarcar", () => {
  it("preparation of REMARK executes reschedule, never book", async () => {
    const calendar = calendarOf();

    const preparation = await calendar.preparar({
      tipo: "consulta-inicial",
      hora: "09:00",
      remarcar: true,
      dias_a_frente: 7,
    });

    expect("recusa" in preparation).toBe(false);
    if ("recusa" in preparation) return;
    expect(preparation.operacao).toBe("remarcar");
    expect(preparation.args).toEqual({
      appointment_id: "3f0c1b7a-2d7e-4c1f-9a55-8f0f2f9e1d10",
      new_starts_at: "2030-01-08T12:00:00.000Z",
    });

    expect(calls.marcar).not.toHaveBeenCalled();

    const speech = await calendar.executar(preparation.operacao, preparation.args);

    expect(calls.remarcar).toHaveBeenCalledTimes(1);
    expect(calls.marcar).not.toHaveBeenCalled();
    expect(speech).toBe("Done: I rescheduled it to Tuesday, January 8, at 9 AM.");
  });
});

describe("(g) reschedule with more than one appointment", () => {
  it("refuses and passes it on to the team, without reading the timetable or writing", async () => {
    calls.lista.mockResolvedValue({
      compromissos: [
        {
          id: "3f0c1b7a-2d7e-4c1f-9a55-8f0f2f9e1d10",
          titulo: "Consulta inicial",
          inicio: "2030-01-07T17:00:00.000Z",
          quando: "segunda-feira 07/01 às 14:00",
          situacao: "confirmed",
          tipo: { slug: "consulta-inicial", nome: "Consulta inicial" },
        },
        {
          id: "9a1d2c3b-0000-4c1f-9a55-8f0f2f9e1d11",
          titulo: "Follow-up",
          inicio: "2030-01-09T17:00:00.000Z",
          quando: "quarta-feira 09/01 às 14:00",
          situacao: "confirmed",
          tipo: { slug: "retorno", nome: "Follow-up" },
        },
      ],
    });

    const preparation = await calendarOf().preparar({ tipo: "retorno", hora: "09:00", remarcar: true });

    expect("recusa" in preparation).toBe(true);
    if (!("recusa" in preparation)) return;
    expect(preparation.recusa).toContain("You have more than one appointment booked, and through this call I can only reschedule when there's one.");
    expect(calls.horarios).not.toHaveBeenCalled();
    expect(calls.remarcar).not.toHaveBeenCalled();
  });
});

describe("(h) writing leaves a trace of the voice agent and the call", () => {
  type Trace = {
    toolName: string;
    chamadaDeVoz: string;
    success: boolean;
    desfecho?: string;
    motivo?: string;
    ctx: { requestId: string; actor: { type: string; id: string; agent_id?: string } };
  };
  const trace = (i = 0) => (calls.auditoria.mock.calls as unknown as Trace[][])[i]![0]!;

  it("mark records mcp.tool_called with actor = agent and voice_call_id = the call", async () => {
    await calendarOf().executar("marcar", { event_type_slug: "consulta-inicial", starts_at: START });

    expect(calls.auditoria).toHaveBeenCalledTimes(1);
    expect(trace()).toMatchObject({
      toolName: "crm_book_appointment",
      chamadaDeVoz: "chamada-1",
      success: true,
      ctx: { requestId: "chamada-1", actor: { type: "ai_agent", id: "agente-1", agent_id: "agente-1" } },
    });

    expect(contextOf(calls.marcar).actor).toMatchObject({ id: "agente-1", agent_id: "agente-1" });
  });

  it("handler refusal enters as refusal, not success", async () => {
    calls.marcar.mockResolvedValueOnce({ marcado: false, motivo: "agenda_horario_indisponivel", mensagem: "x" });

    await calendarOf().executar("marcar", { event_type_slug: "consulta-inicial", starts_at: START });

    expect(trace()).toMatchObject({ success: false, desfecho: "recusa", motivo: "agenda_horario_indisponivel" });
  });

  it("reading does not record write trail", async () => {
    await calendarOf().horariosLivres({ tipo: "consulta-inicial" });
    expect(calls.auditoria).not.toHaveBeenCalled();
  });
});

describe("(i) the text ruler", () => {
  it("the tools that voice uses do not depend on the module or the organization's capabilities", async () => {
    const { catalogEntry } = await import("@/lib/mcp/tools/catalogo");
    for (const name of [
      "crm_list_event_types",
      "crm_find_free_slots",
      "crm_list_appointments",
      "crm_book_appointment",
      "crm_reschedule_appointment",
    ]) {
      const entry = catalogEntry(name);
      expect(entry, name).toBeDefined();
      expect(entry?.modulo, name).toBeUndefined();
      expect(entry?.capacidade, name).toBeUndefined();
    }
  });
});

describe("(f) organization of arguments", () => {
  it("organization_id from another org does not reach the handler and the writing uses the org of the connection", async () => {
    const calendar = calendarOf();

    await calendar.executar("marcar", {
      event_type_slug: "consulta-inicial",
      starts_at: START,
      organization_id: "org-intrusa",
      org_id: "org-intrusa",
    });

    const entry = entryOf(calls.marcar);
    expect(entry).not.toHaveProperty("organization_id");
    expect(entry).not.toHaveProperty("org_id");
    expect(entry).toEqual({
      event_type_slug: "consulta-inicial",
      starts_at: START,
      contact_id: "contato-1",
    });
    expect(contextOf(calls.marcar).organizationId).toBe("org-da-ligacao");
  });
});
