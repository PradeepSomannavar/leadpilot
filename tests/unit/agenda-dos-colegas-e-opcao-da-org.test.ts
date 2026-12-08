import { expect, it } from "vitest";

import { rejectChangeToSomeoneElsesCalendar } from "@/app/api/v1/agenda/agendamentos/_handler";
import { isCalendarEditingByTeammatesEnabled } from "@/lib/schemas/settings";

const OTHER = "00000000-0000-4000-8000-0000000000bb";

it("option ON (the default) does not refuse anyone by owner", () => {
  for (const role of ["viewer", "agent", "manager", "admin"]) {
    expect(
      rejectChangeToSomeoneElsesCalendar({ type: "user", id: OTHER, role: role }, true, false),
      `papel ${role} com a opção ligada`,
    ).toBe(false);
  }
  for (const actor of [
    { type: "ai_agent", id: "run-1", role: "agent" },
    { type: "api_token", id: "tok-1" },
    { type: "webhook_source", id: "wh-1" },
  ] as const) {
    expect(rejectChangeToSomeoneElsesCalendar(actor, true, false)).toBe(false);
  }
});

it("option OFF: the Attendant only touches what is his", () => {
  const attendant = { type: "user", id: OTHER, role: "agent" } as const;

  expect(rejectChangeToSomeoneElsesCalendar(attendant, false, false)).toBe(true);

  expect(rejectChangeToSomeoneElsesCalendar(attendant, false, true)).toBe(false);
});

it("option OFF: Manager and Administrator keep messing with everything", () => {
  for (const role of ["manager", "admin"]) {
    const chefe = { type: "user", id: OTHER, role: role } as const;
    expect(rejectChangeToSomeoneElsesCalendar(chefe, false, false), role).toBe(false);
    expect(rejectChangeToSomeoneElsesCalendar(chefe, false, true), role).toBe(false);
  }
});

it("option OFF: an unknown paper does NOT become a free pass", () => {


  expect(rejectChangeToSomeoneElsesCalendar({ type: "user", id: OTHER }, false, false)).toBe(true);
  expect(rejectChangeToSomeoneElsesCalendar({ type: "user", id: OTHER, role: "root" }, false, false)).toBe(
    true,
  );
});

it("option OFF: AI and integration are not cut by owner (declared scope)", () => {
  for (const actor of [
    { type: "ai_agent", id: "run-1", role: "agent" },
    { type: "api_token", id: "tok-1", role: "agent" },
    { type: "webhook_source", id: "wh-1" },
  ] as const) {
    expect(rejectChangeToSomeoneElsesCalendar(actor, false, false)).toBe(false);
  }
});

it("option OFF: commitment without owner remains with whoever is in charge", () => {
  expect(rejectChangeToSomeoneElsesCalendar({ type: "user", id: OTHER, role: "agent" }, false, false)).toBe(
    true,
  );
  expect(
    rejectChangeToSomeoneElsesCalendar({ type: "user", id: OTHER, role: "manager" }, false, false),
  ).toBe(false);
});

it("the screen ruler: only the explicit boolean `false` turns it off", () => {
  expect(isCalendarEditingByTeammatesEnabled({}), "chave ausente = o padrão").toBe(true);
  expect(isCalendarEditingByTeammatesEnabled({ colegas_podem_mexer_na_agenda: true })).toBe(true);
  expect(isCalendarEditingByTeammatesEnabled({ colegas_podem_mexer_na_agenda: false })).toBe(false);


  expect(isCalendarEditingByTeammatesEnabled({ colegas_podem_mexer_na_agenda: "false" })).toBe(true);
  expect(isCalendarEditingByTeammatesEnabled({ colegas_podem_mexer_na_agenda: 0 })).toBe(true);
  expect(isCalendarEditingByTeammatesEnabled(null)).toBe(true);
  expect(isCalendarEditingByTeammatesEnabled([])).toBe(true);
  expect(isCalendarEditingByTeammatesEnabled({ crm: { cliente_pela_agenda: true } })).toBe(true);
});

it("the option does not live in settings.agenda, and it is on purpose", () => {
  expect(isCalendarEditingByTeammatesEnabled({ agenda: { atraso_de_confirmacao: 10 } })).toBe(true);
  expect(
    isCalendarEditingByTeammatesEnabled({
      agenda: { atraso_de_confirmacao: 10 },
      colegas_podem_mexer_na_agenda: false,
    }),
  ).toBe(false);
});
