import { describe, expect, it, vi } from "vitest";

import { reservarDestinatario } from "./rodada";

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));


function fakeAdmin(outcome: { data?: unknown[] | null; error?: { message: string } | null }) {
  const b: Record<string, unknown> = {
    update: () => b,
    eq: () => b,
    select: async () => ({ data: outcome.data ?? null, error: outcome.error ?? null }),
  };
  return { from: () => b } as never;
}

const NOW = new Date("2026-09-19T12:00:00.000Z");

describe("recipient reservation", () => {
  it("one affected row means reservation acquired", async () => {
    const r = await reservarDestinatario(fakeAdmin({ data: [{ id: "r1" }] }), "r1", NOW);
    expect(r).toEqual({ reservado: true });
  });

  it("zero rows WITHOUT error means another worker won the race", async () => {
    const r = await reservarDestinatario(fakeAdmin({ data: [] }), "r1", NOW);
    expect(r).toEqual({ reservado: false });
    expect(r.erro).toBeUndefined();
  });

  it("database ERROR is not concurrency: returns the real message", async () => {


    const r = await reservarDestinatario(
      fakeAdmin({
        error: {
          message:
            'insert or update on table "campaign_recipients" violates foreign key constraint "campaign_recipients_message_id_fkey"',
        },
      }),
      "r1",
      NOW,
    );
    expect(r.reservado).toBe(false);
    expect(r.erro).toContain("foreign key constraint");
  });

  it("CONTROL: the two rejection outcomes are distinguishable", async () => {


    const concurrency = await reservarDestinatario(fakeAdmin({ data: [] }), "r1", NOW);
    const failure = await reservarDestinatario(fakeAdmin({ error: { message: "boom" } }), "r1", NOW);
    expect(concurrency.erro).toBeUndefined();
    expect(failure.erro).toBe("boom");
  });
});
