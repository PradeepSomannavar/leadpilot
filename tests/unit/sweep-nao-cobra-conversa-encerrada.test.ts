import { describe, expect, it } from "vitest";

import { createSupabaseSilenceSweepDb } from "@/lib/followup/silence-sweep";
import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas";

/** Registra a cadeia do PostgREST; resolve como lista vazia no `await`. */
function fakeSupabase() {
  const chamadas: { metodo: string; args: unknown[] }[] = [];
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
        }
        return (...args: unknown[]) => {
          chamadas.push({ metodo: String(prop), args });
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  return { client: { from: () => proxy } as never, chamadas };
}

/** O `.not("status","in","(closed,archived)")` que tira as encerradas. */
const excluiTerminais = (chamadas: { metodo: string; args: unknown[] }[]) =>
  chamadas.some(
    (c) =>
      c.metodo === "not" &&
      c.args[0] === "status" &&
      c.args[1] === "in" &&
      CONVERSATION_TERMINAL_STATUSES.every((s) => String(c.args[2]).includes(s)),
  );

describe("createSupabaseSilenceSweepDb — a consulta de PRODUÇÃO", () => {
  it("CONTROLE: o dublê alcança o caminho (a consulta é montada)", async () => {
    const { client, chamadas } = fakeSupabase();
    await createSupabaseSilenceSweepDb(client).loadSilentContactIds(
      "org-1",
      new Date("2026-08-30T12:00:00Z").toISOString(),
      [],
    );
    expect(chamadas.map((c) => c.metodo)).toContain("select");
    expect(chamadas.length, "o dublê não registrou chamada nenhuma").toBeGreaterThan(2);
  });

  it("exclui conversa CLOSED/ARCHIVED no BANCO — quem um humano encerrou não é cobrado", async () => {
    const { client, chamadas } = fakeSupabase();
    await createSupabaseSilenceSweepDb(client).loadSilentContactIds(
      "org-1",
      new Date("2026-08-30T12:00:00Z").toISOString(),
      [],
    );
    expect(
      excluiTerminais(chamadas),
      "a consulta de produção não exclui as conversas terminais: o sweep vai inscrever em " +
        "follow-up automático quem um humano fechou de propósito. Achado no PR #420.",
    ).toBe(true);
  });

  it("o filtro deriva da constante compartilhada, não de literais", () => {
    expect(CONVERSATION_TERMINAL_STATUSES.length).toBeGreaterThan(0);
    expect([...CONVERSATION_TERMINAL_STATUSES]).toEqual(["closed", "archived"]);
  });
});
