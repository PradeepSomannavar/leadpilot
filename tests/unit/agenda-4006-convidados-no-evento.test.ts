import { describe, expect, it } from "vitest";

import {
  type AgendamentoParaGoogle,
  type EventoDoGoogle,
  paraEventoDoGoogle,
  participantesDoAgendamento,
} from "@/lib/agenda/google/evento";
import { delta, localProjection } from "@/lib/agenda/google/sync-model";

const ORG = "11111111-1111-4111-8111-111111111111";
const APPOINTMENT = "22222222-2222-4222-8222-222222222222";
const SDR = "33333333-3333-4333-8333-333333333333";
const CLOSER = "44444444-4444-4444-8444-444444444444";

const TEAM = [
  { email: "sdr@deskcomm.test", nome: "SDR" },
  { email: "closer@deskcomm.test", nome: null },
];

function appointment(overwrites: Partial<AgendamentoParaGoogle> = {}): AgendamentoParaGoogle {
  return {
    id: APPOINTMENT,
    organization_id: ORG,
    title: "Reunião Estratégica",
    description: "Alinhar proposta",
    starts_at: "2026-11-10T17:00:00.000Z",
    ends_at: "2026-11-10T17:30:00.000Z",
    time_zone: "America/Sao_Paulo",
    status: "confirmed",
    location_kind: "in_person",
    location_details: "Rua das Acácias, 120",
    ...overwrites,
  };
}

const BLOCK_OF_DEAL =
  "<b>Negócio:</b> Plano Anual – Clínica Rosa<br>\n<b>Telefone:</b> (11) 98765-4321";

describe("#4006 · team guests at the event", () => {
  it("the team's TWO guests enter the event, in addition to the form and email entered", () => {
    const participants = participantesDoAgendamento({
      contactEmail: "rosa@clinica.test",
      contactName: "Rosa",
      guestEmail: "acompanhante@clinica.test",
      teamGuests: TEAM,
    });
    expect(participants.map((p) => p.email)).toEqual([
      "rosa@clinica.test",
      "acompanhante@clinica.test",
      "sdr@deskcomm.test",
      "closer@deskcomm.test",
    ]);

    const body = paraEventoDoGoogle(appointment({ participantes: participants }));
    expect((body.attendees ?? []).map((p) => p.email)).toEqual([
      "rosa@clinica.test",
      "acompanhante@clinica.test",
      "sdr@deskcomm.test",
      "closer@deskcomm.test",
    ]);

    expect((body.attendees ?? []).every((p) => p.responseStatus === "needsAction")).toBe(true);
  });

  it("manual email keeps coming in, and the same address twice doesn't duplicate attendee", () => {
    const participants = participantesDoAgendamento({
      contactEmail: null,
      guestEmail: "closer@deskcomm.test",


      teamGuests: TEAM,
    });
    expect(participants.map((p) => p.email)).toEqual([
      "closer@deskcomm.test",
      "sdr@deskcomm.test",
    ]);
  });

  it("Empty email or just space does not become an attendee (it is not invited, it is a clean field)", () => {
    const participants = participantesDoAgendamento({
      contactEmail: null,
      guestEmail: "   ",
      teamGuests: [{ email: "  ", nome: null }, { email: "sdr@deskcomm.test" }],
    });
    expect(participants.map((p) => p.email)).toEqual(["sdr@deskcomm.test"]);
  });

  it("the description takes the business block AFTER the text the person wrote", () => {
    const body = paraEventoDoGoogle(appointment({ contexto_do_negocio: BLOCK_OF_DEAL }));
    expect(body.description).toBe(`Alinhar proposta\n\n${BLOCK_OF_DEAL}`);
  });

  it("commitment without linked deal DOES NOT invent block", () => {
    const body = paraEventoDoGoogle(appointment({ contexto_do_negocio: "" }));
    expect(body.description).toBe("Alinhar proposta");
  });

  it("changing the team changes the published hash — otherwise the worker would never send the PATCH", () => {
    const withoutTeam = localProjection(appointment());
    const withTeam = localProjection(
      appointment({
        convidados_da_equipe: TEAM,
        convidados_equipe_ids: [SDR, CLOSER],
        team_guest_user_ids: [SDR, CLOSER],
      } as Partial<AgendamentoParaGoogle>),
    );
    expect(withTeam.outbound.guest).not.toBe(withoutTeam.outbound.guest);
  });

  it("the list published in deskcomm_guests is what allows you to uninvite later", () => {
    const body = paraEventoDoGoogle(
      appointment({
        convidados_equipe_ids: [SDR, CLOSER],
      } as Partial<AgendamentoParaGoogle>),
    );
    expect(body.extendedProperties?.private?.deskcomm_guests).toBe(`${SDR},${CLOSER}`);

    expect(body.extendedProperties?.private?.deskcomm_appointment).toBe(APPOINTMENT);
  });
});

describe("#4006 · editing the appointment changes attendees without ruining the rest", () => {
  const event = {
    attendees: [
      { email: "sdr@deskcomm.test", responseStatus: "accepted" },
      { email: "especialista@deskcomm.test", responseStatus: "needsAction" },
      { email: "acompanhante@clinica.test", responseStatus: "declined" },

      { email: "convidado-do-google@externo.test" },
    ],
  } as unknown as EventoDoGoogle;

  const withTeamRemoved = (): AgendamentoParaGoogle =>
    appointment({
      contact_email: null,
      contact_nome: null,
      guest_email: "acompanhante@clinica.test",
      convidados_da_equipe: [{ email: "sdr@deskcomm.test", nome: "SDR" }],
      convidados_equipe_ids: [SDR],
      team_guest_user_ids: [SDR],
    } as Partial<AgendamentoParaGoogle>);

  it("whoever left the team is UNinvited; whoever stayed keeps the RSVP", () => {
    const patch = delta(
      withTeamRemoved() as never,
      event,
      null,
      ["guest"],
      false,
      { convidadosAnteriores: ["especialista@deskcomm.test"] },
    ) as { attendees?: Array<{ email: string; responseStatus?: string }> };

    expect(patch.attendees?.map((p) => p.email)).toEqual([
      "sdr@deskcomm.test",
      "acompanhante@clinica.test",
      "convidado-do-google@externo.test",
    ]);

    expect(patch.attendees?.[0]?.responseStatus).toBe("accepted");
    expect(patch.attendees?.[1]?.responseStatus).toBe("declined");
  });

  it("Running the SAME update twice does not duplicate anyone (idempotency)", () => {
    const first = delta(
      withTeamRemoved() as never,
      event,
      null,
      ["guest"],
      false,
      { convidadosAnteriores: ["especialista@deskcomm.test"] },
    ) as { attendees?: Array<{ email: string; responseStatus?: string }> };

    const second = delta(
      withTeamRemoved() as never,
      { ...event, attendees: first.attendees } as unknown as EventoDoGoogle,
      null,
      ["guest"],
      false,
      { convidadosAnteriores: [] },
    ) as { attendees?: Array<{ email: string; responseStatus?: string }> };

    expect(second.attendees).toEqual(first.attendees);
  });

  it("guest PATCH resends event identity keys", () => {
    const patch = delta(
      withTeamRemoved() as never,
      event,
      null,
      ["guest"],
      false,
      { convidadosAnteriores: [] },
    ) as { extendedProperties?: { private?: Record<string, string> } };

    expect(patch.extendedProperties?.private?.deskcomm_org).toBe(ORG);
    expect(patch.extendedProperties?.private?.deskcomm_appointment).toBe(APPOINTMENT);
  });

  const eventPublished = (privateValue: Record<string, string>) =>
    ({
      ...event,
      extendedProperties: {
        private: { deskcomm_org: ORG, deskcomm_appointment: APPOINTMENT, ...privateValue },
      },
    }) as unknown as EventoDoGoogle;

  const withoutTeam = (): AgendamentoParaGoogle =>
    appointment({
      contact_email: null,
      contact_nome: null,
      guest_email: "acompanhante@clinica.test",
    } as Partial<AgendamentoParaGoogle>);

  it("event already published and appointment without team: change the guest without launching", () => {
    const patch = delta(withoutTeam() as never, eventPublished({}), null, ["guest"], false, {
      convidadosAnteriores: [],
    }) as { attendees?: Array<{ email: string }>; extendedProperties?: unknown };

    expect(patch.attendees?.map((p) => p.email)).toContain("acompanhante@clinica.test");

    expect(patch.extendedProperties).toBeUndefined();
  });

  it("event with published list and emptied team: delete the list on Google", () => {
    const patch = delta(
      withoutTeam() as never,
      eventPublished({ deskcomm_guests: SDR }),
      null,
      ["guest"],
      false,
      { convidadosAnteriores: ["sdr@deskcomm.test"] },
    ) as { extendedProperties?: { private?: Record<string, string | null> } };

    expect(patch.extendedProperties?.private?.deskcomm_guests).toBeNull();
    expect(patch.extendedProperties?.private?.deskcomm_org).toBe(ORG);
  });
});
