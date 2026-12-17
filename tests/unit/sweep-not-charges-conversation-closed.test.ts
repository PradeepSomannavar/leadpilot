import { describe, expect, it } from "vitest";

import { createSupabaseSilenceSweepDb } from "@/lib/followup/silence-sweep";
import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas";


function fakeSupabase() {
  const calls: { metodo: string; args: unknown[] }[] = [];
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
        }
        return (...args: unknown[]) => {
          calls.push({ metodo: String(prop), args });
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  return { client: { from: () => proxy } as never, chamadas: calls };
}


const deletesTerminais = (calls: { metodo: string; args: unknown[] }[]) =>
  calls.some(
    (c) =>
      c.metodo === "not" &&
      c.args[0] === "status" &&
      c.args[1] === "in" &&
      CONVERSATION_TERMINAL_STATUSES.every((s) => String(c.args[2]).includes(s)),
  );

describe("createSupabaseSilenceSweepDb — the PRODUCTION query", () => {
  it("CONTROL: the stuntman reaches the path (the query is set up)", async () => {
    const { client, chamadas: calls } = fakeSupabase();
    await createSupabaseSilenceSweepDb(client).loadSilentContactIds(
      "org-1",
      new Date("2026-08-30T12:00:00Z").toISOString(),
      [],
    );
    expect(calls.map((c) => c.metodo)).toContain("select");
    expect(calls.length, "o dublê não registrou chamada nenhuma").toBeGreaterThan(2);
  });

  it("deletes CLOSED/ARCHIVED conversation in the BANK — anyone who has closed it is not charged", async () => {
    const { client, chamadas: calls } = fakeSupabase();
    await createSupabaseSilenceSweepDb(client).loadSilentContactIds(
      "org-1",
      new Date("2026-08-30T12:00:00Z").toISOString(),
      [],
    );
    expect(
      deletesTerminais(calls),
      "a consulta de produção não exclui as conversas terminais: o sweep vai inscrever em " +
        "follow-up automático quem um humano fechou de propósito. Achado no PR #420.",
    ).toBe(true);
  });

  it("the filter derives from the shared constant, not from literals", () => {
    expect(CONVERSATION_TERMINAL_STATUSES.length).toBeGreaterThan(0);
    expect([...CONVERSATION_TERMINAL_STATUSES]).toEqual(["closed", "archived"]);
  });
});
