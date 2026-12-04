import { describe, expect, it } from "vitest";

import { ehEventoNosso, idDeEventoDoGoogle } from "@/lib/agenda/google/escrita";

import {
  type AgendamentoParaGoogle,
  type EventoDoGoogle,
  type EventoExternoLido,
  type LeituraDeEvento,
  doEventoDoGoogle,
  paraEventoDoGoogle,
  participantesDoAgendamento,
} from "@/lib/agenda/google/evento";

const ORG = "11111111-1111-4111-8111-111111111111";
const APPOINTMENT = "22222222-2222-4222-8222-222222222222";

function appointment(overwrites: Partial<AgendamentoParaGoogle> = {}): AgendamentoParaGoogle {
  return {
    id: APPOINTMENT,
    organization_id: ORG,
    title: "Consulta de avaliação",
    description: "Primeira consulta",
    starts_at: "2026-09-02T17:00:00.000Z",
    ends_at: "2026-09-02T17:30:00.000Z",
    time_zone: "America/Sao_Paulo",
    status: "confirmed",
    location_kind: "in_person",
    location_details: "Rua das Acácias, 120",
    ...overwrites,
  };
}


function eventRead(r: LeituraDeEvento): EventoExternoLido {
  if (r.tipo !== "evento") throw new Error(`esperava um evento legível, veio "${r.tipo}"`);
  return r.evento;
}

const TIMEZONE_OF_CALENDAR = { fusoDoCalendario: "America/Sao_Paulo" };



describe("paraEventoDoGoogle", () => {
  it("writes instant with time zone, and the instant is ours", () => {
    const body = paraEventoDoGoogle(appointment());
    expect(body.start).toEqual({ dateTime: "2026-09-02T17:00:00.000Z", timeZone: "America/Sao_Paulo" });
    expect(body.end).toEqual({ dateTime: "2026-09-02T17:30:00.000Z", timeZone: "America/Sao_Paulo" });
  });

  it("never writes all day: our schedule always has a time", () => {
    const body = paraEventoDoGoogle(appointment());
    expect(body.start).not.toHaveProperty("date");
    expect(body.end).not.toHaveProperty("date");
  });

  it("normalizes the instant whether it is in UTC or with offset", () => {
    const withOffset = paraEventoDoGoogle(
      appointment({ starts_at: "2026-09-02T14:00:00-03:00", ends_at: "2026-09-02T14:30:00-03:00" }),
    );
    expect(withOffset.start.dateTime).toBe("2026-09-02T17:00:00.000Z");
    expect(withOffset.end.dateTime).toBe("2026-09-02T17:30:00.000Z");
  });

  it("commitment ALWAYS occupies the agenda", () => {
    expect(paraEventoDoGoogle(appointment()).transparency).toBe("opaque");
  });

  it("the observation becomes a description of the event, and the address becomes the location", () => {
    const body = paraEventoDoGoogle(appointment());
    expect(body.description).toBe("Primeira consulta");
    expect(body.location).toBe("Rua das Acácias, 120");


    expect(paraEventoDoGoogle(appointment({ description: "   " }))).not.toHaveProperty(
      "description",
    );
  });

  it("translates our five statuses into Google's three", () => {
    const ofValue = (status: AgendamentoParaGoogle["status"]) => paraEventoDoGoogle(appointment({ status })).status;
    expect(ofValue("pending")).toBe("tentative");
    expect(ofValue("confirmed")).toBe("confirmed");
    expect(ofValue("cancelled")).toBe("cancelled");


    expect(ofValue("completed")).toBe("confirmed");
    expect(ofValue("no_show")).toBe("confirmed");
  });

  it("⚠️ the body does NOT take iCalUID — sending it with the id is what produced 400", () => {
    const body = paraEventoDoGoogle(appointment());
    expect(body, "iCalUID de volta ao corpo — o 400 volta junto").not.toHaveProperty("iCalUID");



    expect(idDeEventoDoGoogle(APPOINTMENT).startsWith("deskcommapp")).toBe(true);
    expect(ehEventoNosso(idDeEventoDoGoogle(APPOINTMENT))).toBe(true);

    expect(ehEventoNosso("abc123doGoogle")).toBe(false);
    expect(ehEventoNosso(null)).toBe(false);
  });

  it("carries tenant identity on private properties", () => {


    const body = paraEventoDoGoogle(appointment());
    expect(body.extendedProperties.private).toMatchObject({
      deskcomm_org: ORG,
      deskcomm_appointment: APPOINTMENT,
    });
  });

  it("does not send `sequence` or `recurrence` — and that is a decision, not forgetfulness", () => {


    const body = paraEventoDoGoogle(appointment());
    expect(body).not.toHaveProperty("sequence");
    expect(body).not.toHaveProperty("recurrence");
  });

  it("the alarm that goes off is that of the diary owner, not the client", () => {


    expect(paraEventoDoGoogle(appointment()).reminders).toEqual({ useDefault: true });
  });

  it("write the location according to the type, and do not invent a link that does not yet exist", () => {
    const local = (a: Partial<AgendamentoParaGoogle>) => paraEventoDoGoogle(appointment(a)).location;
    expect(local({ location_kind: "in_person" })).toBe("Rua das Acácias, 120");
    expect(local({ location_kind: "phone", location_details: "+55 11 90000-0000" })).toBe("+55 11 90000-0000");
    expect(local({ location_kind: "whatsapp", location_details: null })).toBe("WhatsApp");
    expect(local({ location_kind: "video_link", meeting_url: "https://meet.exemplo/abc" })).toBe(
      "https://meet.exemplo/abc",
    );

    expect(local({ location_kind: "google_meet", location_details: null, meeting_url: null })).toBeUndefined();
  });

  it("Tag the organizer and confirm everyone", () => {
    const body = paraEventoDoGoogle(
      appointment({
        participantes: [
          { email: "atendente@clinica.com.br", nome: "Dra. Ana", organizador: true },
          { email: "cliente@exemplo.com" },
        ],
      }),
    );
    expect(body.attendees).toEqual([
      {
        email: "atendente@clinica.com.br",
        responseStatus: "accepted",
        displayName: "Dra. Ana",
        organizer: true,
      },
      { email: "cliente@exemplo.com", responseStatus: "accepted" },
    ]);
  });

  it("scheduling without a guest does not send the key — this is the common case with WhatsApp", () => {


    const body = paraEventoDoGoogle(appointment());
    expect(body).not.toHaveProperty("attendees");
  });

  it("the email in the form and the guest entered become attendees, without repeating", () => {
    expect(
      participantesDoAgendamento({
        contactEmail: "lead@clinica.test",
        contactName: "Ian",
        guestEmail: "acompanhante@casa.test",
      }),
    ).toEqual([
      { email: "lead@clinica.test", nome: "Ian", aguardandoResposta: true },
      { email: "acompanhante@casa.test", aguardandoResposta: true },
    ]);
    expect(
      participantesDoAgendamento({
        contactEmail: "MESMO@clinica.test",
        guestEmail: "mesmo@clinica.test",
      }),
    ).toEqual([{ email: "MESMO@clinica.test", aguardandoResposta: true }]);
    expect(participantesDoAgendamento({ contactEmail: "  ", guestEmail: null })).toEqual([]);
  });

  it("rejects the line that is not translatable, instead of sending the event in half", () => {
    expect(() => paraEventoDoGoogle(appointment({ title: "   " }))).toThrow(/appointment without a title/);
    expect(() => paraEventoDoGoogle(appointment({ starts_at: "ontem" }))).toThrow(/invalid starts_at/);
    expect(() => paraEventoDoGoogle(appointment({ ends_at: "2026-09-02T16:00:00.000Z" }))).toThrow(
      /ending before it starts/,
    );
    expect(() => paraEventoDoGoogle(appointment({ time_zone: "" }))).toThrow(/appointment without time_zone/);
    expect(() =>
      paraEventoDoGoogle(appointment({ participantes: [{ email: "  " }] })),
    ).toThrow(/participant without email/);
  });

  it.each([
    ["com observação visível", "Primeira consulta", "Primeira consulta"],
    ["sem observação (null)", null, undefined],
    ["com observação em branco", "   ", undefined],
  ])("⚠️ never leaks INTERNAL notes to Google — %s", (label, description, expected) => {
    const withNoteInternal = {
      ...appointment({ description }),
      notes: "queixa clínica: paciente com ansiedade e dor torácica recorrente",
    } as unknown as AgendamentoParaGoogle;
    const body = paraEventoDoGoogle(withNoteInternal);
    expect(body.description).toBe(expected);


    const serializa = JSON.stringify(body);
    expect(serializa).not.toContain("queixa clínica");
    expect(serializa).not.toContain("dor torácica");
    expect("notes" in body).toBe(false);
  });
});



describe("doEventoDoGoogle", () => {
  it("reads event with time and mark it occupies", () => {
    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-1",
          summary: "Reunião do condomínio",
          start: { dateTime: "2026-09-02T14:00:00-03:00", timeZone: "America/Sao_Paulo" },
          end: { dateTime: "2026-09-02T15:00:00-03:00", timeZone: "America/Sao_Paulo" },
          updated: "2026-08-26T12:00:00.000Z",
          sequence: 3,
          iCalUID: "abc@google.com",
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e).toMatchObject({
      external_event_id: "evt-1",
      title: "Reunião do condomínio",
      starts_at: "2026-09-02T17:00:00.000Z",
      ends_at: "2026-09-02T18:00:00.000Z",
      is_all_day: false,
      status: "confirmed",
      transparency: "opaque",
      external_updated_at: "2026-08-26T12:00:00.000Z",
      ical_uid: "abc@google.com",
      sequence: 3,
      ocupa: true,
    });
  });

  it("full day uses `date` and is converted to the calendar zone", () => {
    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-dia",
          summary: "Feriado",

          start: { date: "2026-09-02" },
          end: { date: "2026-09-03" },
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.is_all_day).toBe(true);
    expect(e.starts_at).toBe("2026-09-02T03:00:00.000Z");
    expect(e.ends_at).toBe("2026-09-03T03:00:00.000Z");


    expect(e.starts_at).not.toBe("2026-09-02T00:00:00.000Z");
    expect(e.ocupa).toBe(true);
  });

  it("whole day on the day without midnight keeps falling on the right day", () => {
    const e = eventRead(
      doEventoDoGoogle(
        { id: "evt-dst", start: { date: "2018-11-04" }, end: { date: "2018-11-05" } },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.starts_at).toBe("2018-11-04T03:00:00.000Z");
    expect(e.ends_at).toBe("2018-11-05T02:00:00.000Z");
  });

  it("event marked as Available DOES NOT take time off", () => {
    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-livre",
          transparency: "transparent",
          start: { dateTime: "2026-09-02T14:00:00-03:00" },
          end: { dateTime: "2026-09-02T15:00:00-03:00" },
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.transparency).toBe("transparent");
    expect(e.ocupa).toBe(false);
  });

  it("unknown transparency value or status counts as busy", () => {


    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-estranho",
          transparency: "translucido",
          status: "quem_sabe",
          start: { dateTime: "2026-09-02T14:00:00Z" },
          end: { dateTime: "2026-09-02T15:00:00Z" },
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.transparency).toBe("opaque");
    expect(e.status).toBe("confirmed");
    expect(e.ocupa).toBe(true);
  });

  it("keeps the `tentative` as it is: it exists, and occupies", () => {
    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-talvez",
          status: "tentative",
          start: { dateTime: "2026-09-02T14:00:00Z" },
          end: { dateTime: "2026-09-02T15:00:00Z" },
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.status).toBe("tentative");
    expect(e.ocupa).toBe(true);
  });

  it("the exclusion tombstone is read as cancellation, even without any timetable", () => {


    const r = doEventoDoGoogle({ id: "evt-morto", status: "cancelled" }, TIMEZONE_OF_CALENDAR);
    expect(r).toEqual({ tipo: "cancelado", externalEventId: "evt-morto" });
  });

  it("canceled WITH schedule also ceases to occupy", () => {
    const r = doEventoDoGoogle(
      {
        id: "evt-morto-2",
        status: "cancelled",
        start: { dateTime: "2026-09-02T14:00:00Z" },
        end: { dateTime: "2026-09-02T15:00:00Z" },
      },
      TIMEZONE_OF_CALENDAR,
    );
    expect(r.tipo).toBe("cancelado");
  });

  it("refuses the master of a series because he hides the other occurrences", () => {


    const r = doEventoDoGoogle(
      {
        id: "evt-serie",
        recurrence: ["RRULE:FREQ=WEEKLY;COUNT=5"],
        start: { dateTime: "2026-09-02T14:00:00Z" },
        end: { dateTime: "2026-09-02T15:00:00Z" },
      },
      TIMEZONE_OF_CALENDAR,
    );
    expect(r).toMatchObject({ tipo: "recusado", motivo: "recorrencia_nao_expandida" });
  });

  it("accepts the INSTANCE of a series, which is what `singleEvents` delivers", () => {
    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-serie_20260902",
          recurringEventId: "evt-serie",
          start: { dateTime: "2026-09-02T14:00:00Z" },
          end: { dateTime: "2026-09-02T15:00:00Z" },
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.external_event_id).toBe("evt-serie_20260902");
    expect(e.ocupa).toBe(true);
  });

  it("refusal with named reason instead of kicking an instant", () => {
    const reason = (r: LeituraDeEvento) => (r.tipo === "recusado" ? r.motivo : `não recusou: ${r.tipo}`);

    expect(reason(doEventoDoGoogle({ status: "confirmed" }, TIMEZONE_OF_CALENDAR))).toBe("sem_id");
    expect(reason(doEventoDoGoogle({ id: "x" }, TIMEZONE_OF_CALENDAR))).toBe("sem_instante");
    expect(
      reason(doEventoDoGoogle({ id: "x", start: { dateTime: "2026-09-02T14:00:00Z" } }, TIMEZONE_OF_CALENDAR)),
    ).toBe("sem_instante");
    expect(
      reason(
        doEventoDoGoogle(
          { id: "x", start: { dateTime: "hoje de tarde" }, end: { dateTime: "2026-09-02T15:00:00Z" } },
          TIMEZONE_OF_CALENDAR,
        ),
      ),
    ).toBe("instante_invalido");
    expect(
      reason(
        doEventoDoGoogle(
          {
            id: "x",
            start: { dateTime: "2026-09-02T15:00:00Z" },
            end: { dateTime: "2026-09-02T14:00:00Z" },
          },
          TIMEZONE_OF_CALENDAR,
        ),
      ),
    ).toBe("instante_invalido");
    expect(
      reason(doEventoDoGoogle({ id: "x", start: { date: "2026-09-02" }, end: {} }, TIMEZONE_OF_CALENDAR)),
    ).toBe("instante_invalido");
    expect(
      reason(
        doEventoDoGoogle(
          { id: "x", start: { date: "2026-09-02" }, end: { date: "2026-09-03" } },
          { fusoDoCalendario: "America/Asunción" },
        ),
      ),
    ).toBe("fuso_invalido");
  });

  it("`dateTime` WITHOUT offset is wall time, and uses the event time zone", () => {
    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-sem-offset",
          start: { dateTime: "2026-09-02T14:00:00", timeZone: "America/Sao_Paulo" },
          end: { dateTime: "2026-09-02T15:00:00", timeZone: "America/Sao_Paulo" },
        },
        { fusoDoCalendario: "UTC" },
      ),
    );
    expect(e.starts_at).toBe("2026-09-02T17:00:00.000Z");
    expect(e.ends_at).toBe("2026-09-02T18:00:00.000Z");
  });

  it("without `timeZone` in the event, the wall time falls in the CALENDAR zone", () => {
    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-sem-tz",
          start: { dateTime: "2026-09-02T14:00:00" },
          end: { dateTime: "2026-09-02T15:00:00" },
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.starts_at).toBe("2026-09-02T17:00:00.000Z");
  });

  it("pure date arriving in field `dateTime` does not reproduce UTC midnight bug", () => {
    const e = eventRead(
      doEventoDoGoogle(
        { id: "evt-torto", start: { dateTime: "2026-09-02" }, end: { dateTime: "2026-09-03" } },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.starts_at).toBe("2026-09-02T03:00:00.000Z");
    expect(e.starts_at).not.toBe("2026-09-02T00:00:00.000Z");
  });

  it("appointment that the OWNER of the diary refused does not occupy his time", () => {


    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-recusado",
          start: { dateTime: "2026-09-02T14:00:00Z" },
          end: { dateTime: "2026-09-02T15:00:00Z" },
          attendees: [
            { email: "outro@exemplo.com", responseStatus: "accepted" },
            { email: "dono@clinica.com.br", self: true, responseStatus: "declined" },
          ],
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.ocupa).toBe(false);

    const ofOther = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-outro-recusou",
          start: { dateTime: "2026-09-02T14:00:00Z" },
          end: { dateTime: "2026-09-02T15:00:00Z" },
          attendees: [{ email: "outro@exemplo.com", responseStatus: "declined" }],
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(ofOther.ocupa).toBe(true);
  });

  it("`workingLocation` is a marker of where the person works, not commitment", () => {


    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-local",
          eventType: "workingLocation",
          start: { date: "2026-09-02" },
          end: { date: "2026-09-03" },
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.ocupa).toBe(false);
  });

  it("capital letters do not change the meaning — `CANCELLED` does not become a commitment", () => {
    const cancelado = doEventoDoGoogle({ id: "evt-CX", status: "CANCELLED" }, TIMEZONE_OF_CALENDAR);
    expect(cancelado.tipo).toBe("cancelado");
    const free = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-CX2",
          transparency: "TRANSPARENT",
          start: { dateTime: "2026-09-02T14:00:00Z" },
          end: { dateTime: "2026-09-02T15:00:00Z" },
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(free.ocupa).toBe(false);
  });

  it("does not kick `updated` unreadable — returns null", () => {
    const e = eventRead(
      doEventoDoGoogle(
        {
          id: "evt-u",
          updated: "outro dia",
          start: { dateTime: "2026-09-02T14:00:00Z" },
          end: { dateTime: "2026-09-02T15:00:00Z" },
        },
        TIMEZONE_OF_CALENDAR,
      ),
    );
    expect(e.external_updated_at).toBeNull();
  });

  it("never launches, no matter how bad the event comes", () => {
    const lixo: EventoDoGoogle[] = [
      {},
      { id: "a", start: null, end: null },
      { id: "b", start: { dateTime: null }, end: { dateTime: null } },
      { id: "c", start: { date: "31/02/2026" }, end: { date: "2026-09-03" } },
    ];
    for (const event of lixo) {
      expect(() => doEventoDoGoogle(event, TIMEZONE_OF_CALENDAR)).not.toThrow();
    }
  });
});

it("Meet asynchronous URL does not change location projection; manual video remains published", () => {
  const pending = appointment({ location_kind: "google_meet", location_details: "Atendimento online", meeting_url: null });
  expect(paraEventoDoGoogle({ ...pending, meeting_url: "https://meet.google.com/abc-defg-hij" })).toEqual(paraEventoDoGoogle(pending));
  expect(paraEventoDoGoogle({ ...pending, location_kind: "video_link", meeting_url: "https://video.example/room" }).location).toBe("https://video.example/room");
});
