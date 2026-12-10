import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));

import { decideWaitlistOffer } from "@/lib/calendar/waitlist";
import { joinWaitlist, readWindows } from "@/lib/calendar/waitlist-offer-supabase";

describe("registration windows fail closed", () => {
  it("empty list is any time", () => {
    expect(readWindows([])).toEqual([]);
  });

  it("valid window passes", () => {
    const window = { dow: 2, start: "09:00", end: "12:00" };
    expect(readWindows([window])).toEqual([window]);
  });

  it.each([
    ["chaves erradas", [{ dia: 2, de: "09:00", ate: "12:00" }]],
    ["uma boa e uma ruim", [{ dow: 2, start: "09:00", end: "12:00" }, { dow: 9, start: "x", end: "y" }]],
    ["hora que não é hora", [{ dow: 2, start: "25:00", end: "26:00" }]],
    ["início depois do fim", [{ dow: 2, start: "12:00", end: "09:00" }]],
    ["não é lista", { dow: 2 }],
  ])("%s does not change at any time", (caseValue, bruto) => {
    expect(readWindows(bruto)).toBeNull();
  });

  it("positive control: empty list goes home on a Sunday morning, so `null` matters", () => {
    const start = new Date("2026-11-08T05:00:00.000Z");
    const decision = decideWaitlistOffer(
      {
        appointmentId: "v",
        startsAt: start,
        endsAt: new Date(start.getTime() + 3_600_000),
        ownerUserId: null,
        timeZone: "America/Sao_Paulo",
      },
      { eventTypeId: "t", nome: "T", duracaoMinutos: 60, avisoMinimoMinutos: 0 },
      {
        id: "i",
        contactId: "c",
        eventTypeId: "t",
        ownerUserId: null,
        janelas: readWindows([]) ?? [],
        antecedenciaMinimaHoras: 0,
        validoAte: null,
        urgencia: 0,
        createdAt: new Date(0),
      },
      new Date("2026-11-07T05:00:00.000Z"),
    );
    expect(decision).toEqual({ cabe: true });
  });
});

describe("ask for fitting", () => {
  const order = {
    organizationId: "org-1",
    contactId: "contato-a",
    eventTypeId: "limpeza",
    consentimentoEm: new Date("2026-11-06T10:00:00.000Z"),
    consentimentoOrigem: "tela" as const,
    createdByKind: "user" as const,
  };


  function dubl() {
    const rows: Array<Record<string, unknown>> = [];
    const reading = {
      eq: () => reading,
      in: () => reading,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    };
    return {
      linhas: rows,
      from: () => ({
        insert: (row: Record<string, unknown>) => ({
          select: () => ({
            maybeSingle: async () => {
              if (rows.length > 0) return { data: null, error: { code: "23505", message: "duplicada" } };
              rows.push({ ...row, id: "espera-1" });
              return { data: rows[0], error: null };
            },
          }),
        }),
        select: () => reading,
      }),
    };
  }

  it("records consent with registration", async () => {
    const db = dubl();
    const r = await joinWaitlist(db as never, order);
    expect(r).toMatchObject({ inscrito: true, jaEstava: false });
    expect(db.linhas[0]).toMatchObject({
      consentimento_em: "2026-11-06T10:00:00.000Z",
      consentimento_origem: "tela",
    });
  });

  it("requesting again returns the SAME registration, without duplicating the person", async () => {
    const db = dubl();
    await joinWaitlist(db as never, order);
    const second = await joinWaitlist(db as never, order);
    expect(second).toEqual({ inscrito: true, esperaId: "espera-1", jaEstava: true });
    expect(db.linhas).toHaveLength(1);
  });
});
