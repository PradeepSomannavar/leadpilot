import { beforeEach, describe, expect, it, vi } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";

interface Chamada {
  tabela: string;
  metodo: string;
  args: unknown[];
}

function fakeSupabase(contatosEncontrados: Array<{ id: string }>) {
  const chamadas: Chamada[] = [];
  const client = {
    from: (tabela: string) => {
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              return (ok: (v: unknown) => unknown) =>
                ok({ data: tabela === "contacts" ? contatosEncontrados : [], error: null });
            }
            return (...args: unknown[]) => {
              chamadas.push({ tabela, metodo: String(prop), args });
              return proxy;
            };
          },
        },
      );
      return proxy;
    },
  };
  return { client: client as never, chamadas };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;

async function buscar(search: string, contatos: Array<{ id: string }> = []) {
  const { client, chamadas } = fakeSupabase(contatos);
  await listConversationsHandler(client, ctx, { limit: 50, search } as never);
  return chamadas;
}

/** Todos os argumentos de string entregues a um método, numa tabela. */
const args = (c: Chamada[], tabela: string, metodo: string) =>
  c.filter((x) => x.tabela === tabela && x.metodo === metodo).flatMap((x) => x.args).join(" | ");

beforeEach(() => vi.clearAllMocks());

describe("busca do inbox — o contato entra no predicado", () => {
  it("⭐ o nome do cliente encontra a conversa, mesmo sem aparecer em mensagem nenhuma", async () => {
    const c = await buscar("Maria", [{ id: "contato-maria" }]);

    const nomes = args(c, "contacts", "or");
    expect(nomes, "nenhuma consulta em contacts: a busca segue cega ao nome").toContain(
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

    // 2ª metade: os ids achados entram no predicado da lista, SEM perder o
    // casamento por conteúdo — quem busca um trecho de mensagem continua achando.
    const filtro = args(c, "conversations", "or");
    expect(filtro, "os ids do contato não chegaram ao predicado da lista").toContain(
      "contato-maria",
    );
    expect(filtro, "a busca por conteúdo foi perdida no caminho").toContain(
      "last_message_preview",
    );
  });

  it("⭐ contato anonimizado não volta a ser encontrável pelo nome antigo", async () => {
    // A anonimização é direito do titular. Se a busca voltasse a achá-lo pelo
    // nome, o conserto criaria um vazamento onde não havia.
    const c = await buscar("Maria", [{ id: "contato-maria" }]);
    const filtros = c.filter((x) => x.tabela === "contacts");
    const texto = JSON.stringify(filtros);
    expect(texto, "a varredura de nome não exclui contato anonimizado").toContain(
      "is_anonymized",
    );
  });

  it("telefone com dígitos suficientes também procura o número", async () => {
    const c = await buscar("991234567", [{ id: "contato-tel" }]);
    expect(args(c, "contacts", "or")).toContain("phone_number");
  });

  it("termo curto de dígitos não vira busca de telefone", async () => {
    // "12" casaria metade da base e devolveria a lista inteira embaralhada —
    // pior que não achar, porque parece que a busca funcionou.
    const c = await buscar("12", []);
    expect(args(c, "contacts", "or")).not.toContain("phone_number");
  });

  it("sem contato casado, a busca por conteúdo continua funcionando sozinha", async () => {
    const c = await buscar("orçamento", []);
    const conv = c.filter((x) => x.tabela === "conversations");
    const texto = JSON.stringify(conv);
    expect(texto).toContain("last_message_preview");
    // Sem ids, um `contact_id.in.()` vazio viraria SQL inválido no PostgREST.
    expect(texto, "montou um `in` vazio, que o PostgREST recusa").not.toContain("contact_id.in.()");
  });

  it("sem termo de busca, contatos só é consultado para excluir pessoais", async () => {
    const { client, chamadas } = fakeSupabase([]);
    await listConversationsHandler(client, ctx, { limit: 50 } as never);
    const emContatos = chamadas.filter((x) => x.tabela === "contacts");
    const texto = JSON.stringify(emContatos);
    expect(texto, "busca por nome/telefone sem termo").not.toContain("display_name");
    expect(texto, "busca por telefone sem termo").not.toContain("phone_number");
    expect(
      args(chamadas, "contacts", "eq"),
      "exclusão sem filtro de organização — service role bypassa RLS",
    ).toContain("org-1");
    expect(args(chamadas, "contacts", "eq")).toContain("is_personal");
    expect(
      emContatos.some((x) => x.metodo === "limit"),
      "consulta de exclusão sem teto",
    ).toBe(true);
  });
});

describe("a tela promete o que a busca entrega", () => {
  it("o campo não diz mais 'Buscar mensagens'", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const fonte = readFileSync(
      join(process.cwd(), "components/inbox/InboxFilters.tsx"),
      "utf8",
    );
    // Controle positivo: a sonda tem de achar o placeholder onde ele está.
    expect(fonte).toContain("placeholder=");
    expect(
      /Buscar mensagens/.test(fonte),
      "o campo promete só mensagens enquanto a busca já cobre nome e telefone",
    ).toBe(false);
  });
});
