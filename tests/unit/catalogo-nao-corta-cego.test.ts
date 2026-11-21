import { describe, expect, it, vi } from "vitest";

import { crmSearchProducts } from "@/lib/mcp/tools/comercio";

interface Chamada {
  metodo: string;
  args: unknown[];
}

function fakeDb(total: number, tetoDoServidor = 1000, contaOculta = false) {
  const chamadas: Chamada[] = [];
  const linhas = Array.from({ length: total }, (_, i) => ({
    id: `p${i}`,
    codigo: `COD${String(i).padStart(6, "0")}`,
    // Só o ÚLTIMO produto casa a busca. Se a varredura parar antes do fim, ele
    // não é alcançado — que é exatamente o defeito desta issue.
    nome: i === total - 1 ? "Perfume Importado Raro" : `Item Generico ${i}`,
    descricao: null,
    marca: null,
    categoria: null,
    preco_cents: 1000 + i,
    moeda: "BRL",
    controla_estoque: false,
    quantidade: 0,
  }));

  let de = 0;
  let ate = tetoDoServidor - 1;
  let limite: number | null = null;

  const q: Record<string, unknown> = {};
  const registra = (metodo: string) => (...args: unknown[]) => {
    chamadas.push({ metodo, args });
    if (metodo === "range") {
      de = args[0] as number;
      ate = args[1] as number;
    }
    if (metodo === "limit") limite = args[0] as number;
    return q;
  };
  for (const m of ["select", "eq", "order", "range", "limit", "is"]) q[m] = registra(m);
  (q as { then: unknown }).then = (ok: (v: unknown) => unknown) => {
    const fim = Math.min(ate + 1, de + tetoDoServidor, limite ?? Infinity, total);
    return Promise.resolve(
      ok({ data: linhas.slice(de, fim), error: null, count: contaOculta ? null : total }),
    );
  };

  return {
    chamadas,
    ctx: {
      supabase: { from: () => q },
      organizationId: "org-1",
    } as never,
  };
}

const buscar = (db: ReturnType<typeof fakeDb>, termo: string) =>
  crmSearchProducts.handler({ termo, limite: 5 } as never, db.ctx) as Promise<{
    produtos: unknown[];
    mensagem?: string;
  }>;

describe("a consulta do catálogo é determinística", () => {
  it("⭐ pede ORDER BY — sem ele o lote que vem é arbitrário e muda com o plano", async () => {
    const db = fakeDb(50);
    await buscar(db, "perfume");

    const ordens = db.chamadas.filter((c) => c.metodo === "order");
    expect(
      ordens.length,
      "a consulta do catálogo não ordena: o Postgres devolve linhas arbitrárias e o corte vira amostragem cega",
    ).toBeGreaterThan(0);
  });

  it("continua isolando por organização e por ativo", async () => {
    // Guarda contra o conserto quebrar o que já estava certo: service role
    // bypassa RLS, então o filtro de organização é obrigatório.
    const db = fakeDb(10);
    await buscar(db, "perfume");
    const eqs = JSON.stringify(db.chamadas.filter((c) => c.metodo === "eq"));
    expect(eqs).toContain("organization_id");
    expect(eqs).toContain("ativo");
  });
});

describe("catálogo maior que o teto do servidor", () => {
  it("⭐ acha o produto que está DEPOIS do teto de uma página", async () => {
    // 2500 produtos, servidor cortando em 1000: sem paginação o produto que
    // casa (o último) nunca é alcançado, e o agente diz "não temos".
    const db = fakeDb(2500, 1000);
    const r = await buscar(db, "perfume importado raro");

    expect(
      r.produtos.length,
      "o produto existe no catálogo e a busca não o alcançou — é o defeito desta issue",
    ).toBeGreaterThan(0);
  });

  it("⭐ quando a varredura NÃO foi completa, a resposta deixa de afirmar ausência", async () => {
    const db = fakeDb(200_000, 1000);
    const r = await buscar(db, "coisa que nao existe em lugar nenhum");

    expect(r.produtos).toEqual([]);
    const msg = String(r.mensagem ?? "");
    expect(
      /não há nada com esse nome no catálogo/i.test(msg),
      `afirmou ausência sobre uma amostra: ${msg}`,
    ).toBe(false);
    // E precisa DIZER o que houve, senão o agente inventa a explicação.
    expect(msg.length, "não achou e não disse por quê").toBeGreaterThan(20);
  });

  it("catálogo pequeno segue afirmando ausência — e deve", async () => {
    const db = fakeDb(30, 1000);
    const r = await buscar(db, "coisa que nao existe em lugar nenhum");

    expect(r.produtos).toEqual([]);
    expect(String(r.mensagem)).toMatch(/there's nothing with that name in the store's catalog\./i);
  });

  it("a varredura tem teto declarado — não puxa catálogo de 200 mil linhas para a memória", async () => {
    const db = fakeDb(200_000, 1000);
    await buscar(db, "perfume");

    const paginas = db.chamadas.filter((c) => c.metodo === "range").length;
    expect(paginas, "varreu sem teto: uma busca puxaria o catálogo inteiro").toBeLessThanOrEqual(10);
    expect(paginas, "não paginou nada").toBeGreaterThan(0);
  });
});

describe("o count ausente não pode virar 'varri o catálogo inteiro'", () => {
  it("loja de 3000 itens com count nulo: acha o produto que só existe no fim", async () => {
    const db = fakeDb(3000, 1000, true);
    const r = await buscar(db, "perfume importado raro");
    expect(r.produtos.length, "parou na primeira página e não alcançou o produto").toBeGreaterThan(0);
  });

  it("varredura que ESTOURA o teto de páginas não afirma ausência, mesmo sem count", async () => {
    const db = fakeDb(12000, 1000, true);
    const r = await buscar(db, "produto que nao existe em lugar nenhum");
    expect(r.produtos).toHaveLength(0);
    expect(
      r.mensagem ?? "",
      "afirmou 'a loja não tem' depois de varrer 10 mil de 12 mil",
    ).not.toMatch(/não há nada com esse nome/i);
  });

  it("⚠️ CONTROLE: varredura que CHEGA ao fim sem count PODE afirmar ausência", async () => {
    const db = fakeDb(2500, 1000, true);
    const r = await buscar(db, "produto que nao existe em lugar nenhum");
    expect(r.produtos).toHaveLength(0);
    expect(r.mensagem ?? "").toMatch(/there's nothing with that name in the store's catalog\./i);
  });

  it("⭐ sem count, o TAMANHO do catálogo também não é afirmado — nada de 'tem null'", async () => {
    const db = fakeDb(12000, 1000, true);
    const r = await buscar(db, "produto que nao existe em lugar nenhum");
    const msg = String(r.mensagem ?? "");

    expect(msg, `afirmou um tamanho que ninguém mediu: ${msg}`).not.toMatch(/null/i);
    // E, na dúvida, DECLARA a dúvida — ficar em silêncio não é o conserto.
    expect(msg, `não declarou que o tamanho do catálogo é desconhecido: ${msg}`).toMatch(
      /didn't report|I don't know|unknown/i,
    );
  });

  it("⚠️ CONTROLE: com count, o tamanho medido continua sendo dito", async () => {
    // Guarda contra um "conserto" que apagasse o número sempre: com `count`, o
    // "10 mil de 200 mil" é justamente o que explica o corte a quem lê.
    const db = fakeDb(200_000, 1000);
    const r = await buscar(db, "produto que nao existe em lugar nenhum");

    expect(String(r.mensagem ?? "")).toContain("200000");
  });
});

describe("a descrição não promete ausência incondicional", () => {
  it("⭐ diz que lista vazia só é ausência quando a varredura chegou ao fim", () => {
    const desc = crmSearchProducts.description;

    expect(desc, `a descrição contradiz o próprio desfecho: ${desc}`).not.toMatch(
      /lista vazia significa que a loja não tem/i,
    );
    expect(desc, "não avisa o agente sobre a varredura parcial").toMatch(/partial/i);
  });
});
