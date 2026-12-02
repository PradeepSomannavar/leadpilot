import { describe, expect, it } from "vitest";

import {
  fraseDeExpectativa,
  quemPodeAssumirAgora,
  expectativaDeAtendimento,
} from "@/lib/escalacao/disponibilidade";

describe("the phrase the agent receives when climbing", () => {
  it("with people available, it authorizes saying that someone will continue afterwards", () => {
    const f = fraseDeExpectativa({ disponiveis: 2, total: 4 });
    expect(f).toContain("2 people");
    expect(f).toMatch(/There are 2 people from the team who can take over now — you can tell the customer someone will continue the conversation shortly\./i);
    expect(f).not.toMatch(/NÃO prometa/);
  });

  it("just one person doesn't become '1 person'", () => {
    expect(fraseDeExpectativa({ disponiveis: 1, total: 3 })).toContain("1 person from the team");
  });

  it("team exists but no one online: prohibits promising immediate contact", () => {
    const f = fraseDeExpectativa({ disponiveis: 0, total: 4 });
    expect(f).toMatch(/DON'T promise immediate contact or give a short time frame — say the request was recorded and the team will get back as soon as possible\./i);
    expect(f).toMatch(/DON'T promise immediate contact or give a short time frame — say the request was recorded and the team will get back as soon as possible\./i);


    expect(f).toMatch(/get back as soon as possible/i);
  });

  it("account without anyone configured: the case of the newly installed VPS", () => {
    const f = fraseDeExpectativa({ disponiveis: 0, total: 0 });
    expect(f).toMatch(/this account doesn't have anyone set up to receive conversations yet\./i);
    expect(f).toMatch(/DON'T promise that someone will get in touch — say the request was recorded and the team will reply as soon as possible\./i);
  });

  it("the three situations produce DIFFERENT sentences", () => {
    const phrases = new Set([
      fraseDeExpectativa({ disponiveis: 2, total: 4 }),
      fraseDeExpectativa({ disponiveis: 0, total: 4 }),
      fraseDeExpectativa({ disponiveis: 0, total: 0 }),
    ]);
    expect(phrases.size).toBe(3);
  });
});

describe("who can take over now", () => {
  const NOW = new Date("2026-08-05T15:00:00.000Z");

  function doublePg(rows: Array<Record<string, unknown>>) {
    return { query: () => Promise.resolve({ rows: rows, rowCount: rows.length }) } as never;
  }

  it("It only counts those who are online, have a day off and are an attendant", async () => {
    const q = await quemPodeAssumirAgora(
      doublePg([
        { user_id: "a", role: "agent", capacity: 5, schedule: {}, carga: "2" },
        { user_id: "b", role: "manager", capacity: 3, schedule: {}, carga: "3" },
        { user_id: "c", role: "agent", capacity: null, schedule: null, carga: "0" },
        { user_id: "d", role: "viewer", capacity: 9, schedule: {}, carga: "0" },
      ]),
      "org",
      NOW,
    );
    expect(q).toEqual({ disponiveis: 1, total: 3 });
  });

  it("anyone who has never configured availability is NOT counted as available", async () => {


    const q = await quemPodeAssumirAgora(
      doublePg([{ user_id: "a", role: "agent", capacity: null, schedule: null, carga: "0" }]),
      "org",
      NOW,
    );
    expect(q).toEqual({ disponiveis: 0, total: 1 });
  });

  it("outside the time window does not count, even online and with time off", async () => {

    const q = await quemPodeAssumirAgora(
      doublePg([
        {
          user_id: "a",
          role: "agent",
          capacity: 5,
          schedule: { timezone: "America/Sao_Paulo", windows: [{ dow: 3, start: "18:00", end: "19:00" }] },
          carga: "0",
        },
      ]),
      "org",
      NOW,
    );
    expect(q.disponiveis).toBe(0);
  });

  it("failed reading becomes conservative instruction, never optimistic silence", async () => {
    const r = await expectativaDeAtendimento(
      { query: () => Promise.reject(new Error("banco fora do ar")) } as never,
      "org",
      NOW,
    );
    expect(r.quem).toBeNull();
    expect(r.frase).toMatch(/DON'T promise immediate contact or give a time frame — say the request was recorded\./i);
  });
});
