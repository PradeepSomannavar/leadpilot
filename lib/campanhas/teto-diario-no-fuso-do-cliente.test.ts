import { describe, expect, it } from "vitest";

import { dayStartInTz } from "@/lib/agent-engine/pacing/engine";

import { estadoDeEnvio } from "./estado-de-envio";

describe("daily limit counts in the customer's timezone", () => {
  const TIMEZONE = "America/Sao_Paulo";

  it("21:30 in São Paulo is still the SAME day although UTC has rolled over", () => {

    const twentyOneThirty = new Date("2026-09-19T00:30:00.000Z");

    const correct = dayStartInTz(twentyOneThirty, TIMEZONE);
    const wrong = new Date(twentyOneThirty);
    wrong.setUTCHours(0, 0, 0, 0);


    expect(wrong.toISOString()).toBe("2026-09-19T00:00:00.000Z");

    expect(correct.toISOString()).toBe("2026-09-18T03:00:00.000Z");
    expect(correct.getTime()).toBeLessThan(wrong.getTime());
  });

  it("a 10:00 send still counts at 21:30 on the same day", () => {
    const tenOfMorning = new Date("2026-09-18T13:00:00.000Z");
    const twentyOneThirty = new Date("2026-09-19T00:30:00.000Z");

    const startCorrect = dayStartInTz(twentyOneThirty, TIMEZONE);
    const startWrong = new Date(twentyOneThirty);
    startWrong.setUTCHours(0, 0, 0, 0);


    expect(tenOfMorning.getTime()).toBeGreaterThanOrEqual(startCorrect.getTime());

    expect(tenOfMorning.getTime()).toBeLessThan(startWrong.getTime());
  });

  it("distant negative timezone America/Los_Angeles has the same risk", () => {
    const twentyOneThirty = new Date("2026-09-19T04:30:00.000Z");
    const correct = dayStartInTz(twentyOneThirty, "America/Los_Angeles");
    const wrong = new Date(twentyOneThirty);
    wrong.setUTCHours(0, 0, 0, 0);
    expect(correct.getTime()).toBeLessThan(wrong.getTime());
  });
});

describe("estadoDeEnvio counts days in the supplied timezone", () => {

  function adminWithSends(sendsAt: string[]) {
    return {
      from: () => {
        let cutoff = "";
        const sinceCutoff = () => sendsAt.filter((s) => s >= cutoff);
        const query: Record<string, unknown> = {
          select: () => query,
          eq: () => query,
          gte: (_column: string, value: string) => ((cutoff = value), query),
          order: () => query,
          limit: async () => ({ data: sinceCutoff().map((sent_at) => ({ sent_at })), error: null }),
          then: (ok: (v: unknown) => unknown) => Promise.resolve({ count: sinceCutoff().length, error: null }).then(ok),
        };
        return query;
      },
    } as never;
  }

  const TEN_AM_IN_SP = "2026-09-18T13:00:00.000Z";

  it("at 21:30 in São Paulo, the 10:00 send still counts toward today's limit", async () => {
    const state = await estadoDeEnvio(
      adminWithSends([TEN_AM_IN_SP]),
      "c1",
      new Date("2026-09-19T00:30:00.000Z"),
      "America/Sao_Paulo",
    );
    expect(state.enviadasHoje).toBe(1);
  });

  it("next local day resets the limit without trapping the campaign", async () => {
    const state = await estadoDeEnvio(
      adminWithSends([TEN_AM_IN_SP]),
      "c1",
      new Date("2026-09-19T13:00:00.000Z"),
      "America/Sao_Paulo",
    );
    expect(state.enviadasHoje).toBe(0);
  });
});
