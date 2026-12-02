import { beforeEach, describe, expect, it, vi } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";

interface Call {
  tabela: string;
  metodo: string;
  args: unknown[];
}

function fakeSupabase(contactsFound: Array<{ id: string }>) {
  const calls: Call[] = [];
  const client = {
    from: (table: string) => {
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(t, prop) {
            if (prop === "then") {
              return (ok: (v: unknown) => unknown) =>
                ok({ data: table === "contacts" ? contactsFound : [], error: null });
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

async function searchLocal(search: string, contacts: Array<{ id: string }> = []) {
  const { client, chamadas: calls } = fakeSupabase(contacts);
  await listConversationsHandler(client, ctx, { limit: 50, search } as never);
  return calls;
}


const args = (c: Call[], table: string, metodo: string) =>
  c.filter((x) => x.tabela === table && x.metodo === metodo).flatMap((x) => x.args).join(" | ");

beforeEach(() => vi.clearAllMocks());

describe("inbox search — the contact enters the predicate", () => {
  it("⭐ the customer's name finds the conversation, even without appearing in any message", async () => {
    const c = await searchLocal("Maria", [{ id: "contato-maria" }]);

    const names = args(c, "contacts", "or");
    expect(names, "nenhuma consulta em contacts: a busca segue cega ao nome").toContain(
      "busca_sem_acento",
    );
    expect(
      args(c, "contacts", "eq"),
      "consulta em contacts sem filtro de organização — service role bypassa RLS",
    ).toContain("org-1");
    expect(
      c.some((x) => x.tabela === "contacts" && x.metodo === "limit"),
      "consulta em contacts sem teto: a lista de ids viaja na URL e uma busca por 'a' estoura a requisição",
    ).toBe(true);



    const filter = args(c, "conversations", "or");
    expect(filter, "os ids do contato não chegaram ao predicado da lista").toContain(
      "contato-maria",
    );
    expect(filter, "a busca por conteúdo foi perdida no caminho").toContain(
      "last_message_preview",
    );
  });

  it("⭐ anonymized contact can no longer be found by their old name", async () => {


    const c = await searchLocal("Maria", [{ id: "contato-maria" }]);
    const filters = c.filter((x) => x.tabela === "contacts");
    const text = JSON.stringify(filters);
    expect(text, "a varredura de nome não exclui contato anonimizado").toContain(
      "is_anonymized",
    );
  });

  it("phone with enough digits also searches for the number", async () => {
    const c = await searchLocal("991234567", [{ id: "contato-tel" }]);
    expect(args(c, "contacts", "or")).toContain("phone_number");
  });

  it("short digit term does not turn into phone search", async () => {


    const c = await searchLocal("12", []);
    expect(args(c, "contacts", "or")).not.toContain("phone_number");
  });

  it("without married contact, the search for content continues to work alone", async () => {
    const c = await searchLocal("orçamento", []);
    const conv = c.filter((x) => x.tabela === "conversations");
    const text = JSON.stringify(conv);
    expect(text).toContain("last_message_preview");

    expect(text, "montou um `in` vazio, que o PostgREST recusa").not.toContain("contact_id.in.()");
  });

  it("no search term, contacts are only consulted to exclude personal", async () => {
    const { client, chamadas: calls } = fakeSupabase([]);
    await listConversationsHandler(client, ctx, { limit: 50 } as never);
    const inContacts = calls.filter((x) => x.tabela === "contacts");
    const text = JSON.stringify(inContacts);
    expect(text, "busca por nome/telefone sem termo").not.toContain("display_name");
    expect(text, "busca por telefone sem termo").not.toContain("phone_number");
    expect(
      args(calls, "contacts", "eq"),
      "exclusão sem filtro de organização — service role bypassa RLS",
    ).toContain("org-1");
    expect(args(calls, "contacts", "eq")).toContain("is_personal");
    expect(
      inContacts.some((x) => x.metodo === "limit"),
      "consulta de exclusão sem teto",
    ).toBe(true);
  });
});

describe("the screen promises what the search delivers", () => {
  it("the field no longer says 'Search messages'", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(
      join(process.cwd(), "components/inbox/InboxFilters.tsx"),
      "utf8",
    );

    expect(source).toContain("placeholder=");
    expect(
      /Buscar mensagens/.test(source),
      "o campo promete só mensagens enquanto a busca já cobre nome e telefone",
    ).toBe(false);
  });
});
