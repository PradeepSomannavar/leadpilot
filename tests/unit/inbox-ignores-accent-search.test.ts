import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";

interface Call {
  tabela: string;
  metodo: string;
  args: unknown[];
}


function fakeSupabase(contacts: Array<{ id: string }>) {
  const calls: Call[] = [];
  const client = {
    from: (table: string) => {
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(t, prop) {
            if (prop === "then") {
              return (ok: (v: unknown) => unknown) =>
                ok({ data: table === "contacts" ? contacts : [], error: null });
            }
            return (...args: unknown[]) => {
              calls.push({ tabela: table, metodo: String(prop), args });
              return proxy;
            };
          },
        },
      );
      return proxy;
    },
  };
  return { client: client as never, chamadas: calls };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;


async function filterOfContacts(search: string, contacts: Array<{ id: string }> = []) {
  const { client, chamadas: calls } = fakeSupabase(contacts);
  await listConversationsHandler(client, ctx, { limit: 50, search } as never);
  return calls
    .filter((c) => c.tabela === "contacts" && c.metodo === "or")
    .flatMap((c) => c.args.map(String))
    .join(" | ");
}

async function allCalls(search: string) {
  const { client, chamadas: calls } = fakeSupabase([{ id: "contato-x" }]);
  await listConversationsHandler(client, ctx, { limit: 50, search } as never);
  return calls;
}

describe("inbox search — the name matches without an accent", () => {
  it("⭐ 'andreia' searches the normalized column, not the accented name", async () => {
    const filter = await filterOfContacts("andreia", [{ id: "contato-andreia" }]);

    expect(
      filter,
      "a busca ainda mira a coluna acentuada: `ILÍKE` dobra caixa, não acento, " +
        "então 'andreia' nunca acha 'Andréia'",
    ).toContain("busca_sem_acento");
    expect(filter, "o termo não chegou ao filtro").toContain("andreia");
    expect(
      filter,
      "sobrou o filtro nas colunas cruas — os dois lados precisam ser normalizados",
    ).not.toContain("display_name.ilike");
  });

  it("⭐ 'Andréia' and 'andreia' produce the SAME filter", async () => {
    const withAccent = await filterOfContacts("Andréia");
    const withoutAccent = await filterOfContacts("andreia");

    expect(withAccent, "o termo acentuado não foi normalizado").toBe(withoutAccent);
  });

  it("the pairs in the story all fall in the same place", async () => {


    const pairs: Array<[digitado: string, noBanco: string]> = [
      ["Andreia", "Andréia"],
      ["Leticia", "Letícia"],
      ["Joao", "João"],
      ["Conceicao", "Conceição"],
      ["Julia", "Júlia"],
    ];

    for (const [typed, inDatabase] of pairs) {
      const a = await filterOfContacts(typed);
      const b = await filterOfContacts(inDatabase);
      expect(a, `"${typed}" e "${inDatabase}" não caem no mesmo filtro`).toBe(b);
      expect(a, `o filtro de "${typed}" não chegou à coluna normalizada`).toContain(
        "busca_sem_acento",
      );
    }
  });

  it("⛔ the `%` typed remains LITERAL — it does not become an open search", async () => {
    const filter = await filterOfContacts("%");

    expect(filter, "o `%` deixou de ser escapado: a busca passaria a casar tudo").toContain(
      String.raw`\%`,
    );
    expect(filter, "sobrou um `%` cru no filtro").not.toMatch(/\.\*[^\\%]*%\*/);
  });

  it("the phone continues to be searched for digits", async () => {


    const calls = await allCalls("991234567");
    const text = JSON.stringify(calls.filter((c) => c.tabela === "contacts"));
    expect(text).toContain("phone_number");
  });
});
