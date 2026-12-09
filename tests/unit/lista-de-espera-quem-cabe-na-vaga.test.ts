import { describe, expect, it } from "vitest";

import type { ScheduleWindow } from "@/lib/schemas/routing";

import {
  fitsWindow,
  decideWaitlistOffer,
  chooseCandidate,
  sortQueue,
  waitlistConfigSchema,
  offerDeadline,
  offerText,
  type WaitlistEntry,
  type WaitlistService,
  type OpenSlot,
} from "@/lib/calendar/lista-de-espera";

const TIMEZONE = "America/Sao_Paulo";

const TUESDAY_9_H = new Date("2026-11-03T12:00:00.000Z");
const NOW = new Date("2026-11-03T09:00:00.000Z");

function slot(over: Partial<OpenSlot> = {}): OpenSlot {
  return {
    appointmentId: "vaga-1",
    startsAt: TUESDAY_9_H,
    endsAt: new Date(TUESDAY_9_H.getTime() + 60 * 60_000),
    ownerUserId: "doutora-ana",
    timeZone: TIMEZONE,
    ...over,
  };
}

function service(over: Partial<WaitlistService> = {}): WaitlistService {
  return {
    eventTypeId: "servico-limpeza",
    nome: "Limpeza",
    duracaoMinutos: 60,
    avisoMinimoMinutos: 0,
    ...over,
  };
}

function registration(over: Partial<WaitlistEntry> = {}): WaitlistEntry {
  return {
    id: "espera-1",
    contactId: "contato-1",
    eventTypeId: "servico-limpeza",
    ownerUserId: null,
    janelas: [],
    antecedenciaMinimaHoras: 0,
    validoAte: null,
    urgencia: 0,
    createdAt: new Date("2026-11-01T10:00:00.000Z"),
    ...over,
  };
}

const TUESDAY_OF_MORNING: ScheduleWindow = { dow: 2, start: "09:00", end: "12:00" };

describe("What does the vacancy entail?", () => {
  it("refuses service longer than the hole — 90 minutes on a 60-meter hole", () => {
    const decision = decideWaitlistOffer(slot(), service({ duracaoMinutos: 90 }), registration(), NOW);
    expect(decision).toEqual({ cabe: false, motivo: "servico_nao_cabe" });
  });

  it("accepts service that ends EXACTLY at the end of the vacancy", () => {
    const decision = decideWaitlistOffer(slot(), service({ duracaoMinutos: 60 }), registration(), NOW);
    expect(decision).toEqual({ cabe: true });
  });

  it("2-hour slot accepts two different 1-hour slots — the duration is of the service, not the vacancy", () => {
    const slotOfTwoHours = slot({ endsAt: new Date(TUESDAY_9_H.getTime() + 120 * 60_000) });
    expect(decideWaitlistOffer(slotOfTwoHours, service({ duracaoMinutos: 60 }), registration(), NOW)).toEqual({
      cabe: true,
    });
  });
});

describe("o profissional", () => {
  it("refusal when the person asked for another professional", () => {
    const decision = decideWaitlistOffer(
      slot(),
      service(),
      registration({ ownerUserId: "doutor-bruno" }),
      NOW,
    );
    expect(decision).toEqual({ cabe: false, motivo: "profissional_diferente" });
  });

  it("accepted when the person asked for that professional", () => {
    expect(
      decideWaitlistOffer(slot(), service(), registration({ ownerUserId: "doutora-ana" }), NOW),
    ).toEqual({ cabe: true });
  });

  it("'any professional' accepts the vacancy of whoever opened it", () => {
    expect(decideWaitlistOffer(slot(), service(), registration({ ownerUserId: null }), NOW)).toEqual({
      cabe: true,
    });
  });
});

describe("the windows that the person offered", () => {
  it("empty list is 'any time', not 'none'", () => {
    const ofMadrugada = slot({
      startsAt: new Date("2026-11-04T06:00:00.000Z"),
      endsAt: new Date("2026-11-04T07:00:00.000Z"),
    });
    expect(decideWaitlistOffer(ofMadrugada, service(), registration({ janelas: [] }), NOW)).toEqual({
      cabe: true,
    });
  });

  it("accepted within the right day window", () => {
    const registrationWithWindow = registration({ janelas: [TUESDAY_OF_MORNING] });
    expect(decideWaitlistOffer(slot(), service(), registrationWithWindow, NOW)).toEqual({ cabe: true });
  });

  it("refusal on another day of the week", () => {
    const wednesday: ScheduleWindow = { dow: 3, start: "09:00", end: "12:00" };
    expect(decideWaitlistOffer(slot(), service(), registration({ janelas: [wednesday] }), NOW)).toEqual({
      cabe: false,
      motivo: "fora_da_janela",
    });
  });

  it("refuses 11:30 on a 60 min service when the window ends at noon", () => {


    const onzeAndMeia = slot({
      startsAt: new Date("2026-11-03T14:30:00.000Z"),
      endsAt: new Date("2026-11-03T15:30:00.000Z"),
    });
    expect(decideWaitlistOffer(onzeAndMeia, service(), registration({ janelas: [TUESDAY_OF_MORNING] }), NOW)).toEqual({
      cabe: false,
      motivo: "fora_da_janela",
    });

    const ten = slot({
      startsAt: new Date("2026-11-03T13:00:00.000Z"),
      endsAt: new Date("2026-11-03T14:00:00.000Z"),
    });
    expect(decideWaitlistOffer(ten, service(), registration({ janelas: [TUESDAY_OF_MORNING] }), NOW)).toEqual({
      cabe: true,
    });
  });

  it("window with text that it is not time does not become a rule: it is discarded", () => {
    const quebrada = [{ dow: 2, start: "manhã", end: "12:00" }] as unknown as ScheduleWindow[];
    expect(fitsWindow(quebrada, TUESDAY_9_H, 60, TIMEZONE)).toBe(false);


    expect(decideWaitlistOffer(slot(), service(), registration({ janelas: quebrada }), NOW)).toEqual({
      cabe: false,
      motivo: "fora_da_janela",
    });
  });
});

describe("in advance", () => {
  it("refusal when the person asked for 48 hours and the vacancy is in 3 hours", () => {
    const decision = decideWaitlistOffer(slot(), service(), registration({ antecedenciaMinimaHoras: 48 }), NOW);
    expect(decision).toEqual({ cabe: false, motivo: "antecedencia_insuficiente" });
  });

  it("advance service is also valid — anyone who needs 2 hours will not be called in 1 hour", () => {
    const slotFromHereOneHour = slot({
      startsAt: new Date(NOW.getTime() + 60 * 60_000),
      endsAt: new Date(NOW.getTime() + 120 * 60_000),
    });
    const decision = decideWaitlistOffer(
      slotFromHereOneHour,
      service({ avisoMinimoMinutos: 120 }),
      registration(),
      NOW,
    );
    expect(decision).toEqual({ cabe: false, motivo: "antecedencia_insuficiente" });
  });

  it("the two advances add up to GREATER: 48 hours of the person's time exceeds the 2 hours of the service", () => {
    const slotFromHere3H = slot({
      startsAt: new Date(NOW.getTime() + 3 * 60 * 60_000),
      endsAt: new Date(NOW.getTime() + 4 * 60 * 60_000),
    });
    expect(
      decideWaitlistOffer(
        slotFromHere3H,
        service({ avisoMinimoMinutos: 120 }),
        registration({ antecedenciaMinimaHoras: 48 }),
        NOW,
      ),
    ).toEqual({ cabe: false, motivo: "antecedencia_insuficiente" });

    expect(
      decideWaitlistOffer(
        slotFromHere3H,
        service({ avisoMinimoMinutos: 120 }),
        registration({ antecedenciaMinimaHoras: 2 }),
        NOW,
      ),
    ).toEqual({ cabe: true });
  });
});

describe("term and validity", () => {
  it("expired registration is not called", () => {
    const decision = decideWaitlistOffer(
      slot(),
      service(),
      registration({ validoAte: new Date("2026-11-02T00:00:00.000Z") }),
      NOW,
    );
    expect(decision).toEqual({ cabe: false, motivo: "inscricao_vencida" });
  });

  it("vacancy that has already started is not offered", () => {
    const decision = decideWaitlistOffer(slot({ startsAt: new Date("2026-11-03T08:00:00.000Z") }), service(), registration(), NOW);
    expect(decision).toEqual({ cabe: false, motivo: "vaga_no_passado" });
  });
});

describe("the order of the queue", () => {
  it("urgency is first come first served", () => {
    const old = registration({ id: "a", urgencia: 0, createdAt: new Date("2026-10-01T10:00:00.000Z") });
    const urgent = registration({ id: "b", urgencia: 5, createdAt: new Date("2026-11-01T10:00:00.000Z") });
    expect(sortQueue([old, urgent]).map((i) => i.id)).toEqual(["b", "a"]);
  });

  it("in the emergency draw, whoever arrived first", () => {
    const first = registration({ id: "a", createdAt: new Date("2026-10-01T10:00:00.000Z") });
    const second = registration({ id: "b", createdAt: new Date("2026-10-02T10:00:00.000Z") });
    expect(sortQueue([second, first]).map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("total tie is broken by id — the order cannot alternate between rounds", () => {
    const x = registration({ id: "b" });
    const y = registration({ id: "a" });
    expect(sortQueue([x, y]).map((i) => i.id)).toEqual(["a", "b"]);
    expect(sortQueue([y, x]).map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("choose the first one that FITS, not the first in line", () => {
    const notFits = registration({ id: "a", eventTypeId: "servico-longa" });
    const fits = registration({ id: "b", eventTypeId: "servico-limpeza" });
    const chosen = chooseCandidate(
      slot(),
      [notFits, fits],
      (id) => (id === "servico-longa" ? service({ eventTypeId: id, duracaoMinutos: 90 }) : service({ eventTypeId: id })),
      NOW,
    );
    expect(chosen?.inscricao.id).toBe("b");
  });

  it("service that no longer exists does not enter the account", () => {
    const chosen = chooseCandidate(
      slot(),
      [registration({ id: "a", eventTypeId: "apagado" })],
      () => null,
      NOW,
    );
    expect(chosen).toBeNull();
  });
});

describe("the offer deadline comes from the organization", () => {
  const config = {
    ativa: true,
    prazo_maximo_minutos: 120,
    margem_antes_minutos: 15,
    prazo_minimo_minutos: 15,
  };

  it("for a distant vacancy, the chosen ceiling is valid", () => {
    const slotFromHere3Days = slot({
      startsAt: new Date(NOW.getTime() + 72 * 60 * 60_000),
      endsAt: new Date(NOW.getTime() + 73 * 60 * 60_000),
    });
    expect(offerDeadline(slotFromHere3Days, NOW, config)?.getTime()).toBe(NOW.getTime() + 120 * 60_000);
    expect(offerDeadline(slotFromHere3Days, NOW, { ...config, prazo_maximo_minutos: 30 })?.getTime()).toBe(
      NOW.getTime() + 30 * 60_000,
    );
  });

  it("for an upcoming vacancy, the deadline closes on the margin before it", () => {
    const slotFromHereOneHourAndMeia = slot({
      startsAt: new Date(NOW.getTime() + 90 * 60_000),
      endsAt: new Date(NOW.getTime() + 150 * 60_000),
    });
    expect(offerDeadline(slotFromHereOneHourAndMeia, NOW, config)?.getTime()).toBe(NOW.getTime() + 75 * 60_000);
  });

  it("Without the minimum deadline, the vacancy will not be offered", () => {
    const slotFromHere20Min = slot({
      startsAt: new Date(NOW.getTime() + 20 * 60_000),
      endsAt: new Date(NOW.getTime() + 80 * 60_000),
    });
    expect(offerDeadline(slotFromHere20Min, NOW, config)).toBeNull();
  });
});

describe("deadlines have no standard value", () => {
  it("incomplete configuration is refused", () => {
    expect(waitlistConfigSchema.safeParse({ ativa: true }).success).toBe(false);
    expect(waitlistConfigSchema.safeParse(undefined).success).toBe(false);
    expect(
      waitlistConfigSchema.safeParse({
        ativa: true,
        prazo_maximo_minutos: 60,
        margem_antes_minutos: 0,
      }).success,
    ).toBe(false);
  });

  it("the minimum term is no more than the maximum", () => {
    expect(
      waitlistConfigSchema.safeParse({
        ativa: true,
        prazo_maximo_minutos: 30,
        margem_antes_minutos: 0,
        prazo_minimo_minutos: 31,
      }).success,
    ).toBe(false);
  });
});

describe("the text of the offer", () => {
  it("tells the day, time, service, duration and UNTIL WHEN to respond", () => {
    const expiresIn = new Date("2026-11-03T11:45:00.000Z");
    const text = offerText(slot(), service(), expiresIn);
    expect(text).toContain("Tuesday 03/11 às 09:00");
    expect(text).toContain("Limpeza");
    expect(text).toContain("60 min");
    expect(text).toContain("08:45");
    expect(text.toLowerCase()).toContain("reply yes");
  });
});
