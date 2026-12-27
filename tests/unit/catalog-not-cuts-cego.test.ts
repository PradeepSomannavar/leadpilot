import { describe, expect, it, vi } from "vitest";

import { crmSearchProducts } from "@/lib/mcp/tools/comercio";

interface Call {
  metodo: string;
  args: unknown[];
}

function fakeDb(total: number, ceilingServer = 1000, accountOculta = false) {
  const calls: Call[] = [];
  const rows = Array.from({ length: total }, (_, i) => ({
    id: `p${i}`,
    codigo: `COD${String(i).padStart(6, "0")}`,


    nome: i === total - 1 ? "Perfume Importado Raro" : `Item Generico ${i}`,
    descricao: null,
    marca: null,
    categoria: null,
    preco_cents: 1000 + i,
    moeda: "BRL",
    controla_estoque: false,
    quantidade: 0,
  }));

  let ofValue = 0;
  let until = ceilingServer - 1;
  let limit: number | null = null;

  const q: Record<string, unknown> = {};
  const records = (metodo: string) => (...args: unknown[]) => {
    calls.push({ metodo, args });
    if (metodo === "range") {
      ofValue = args[0] as number;
      until = args[1] as number;
    }
    if (metodo === "limit") limit = args[0] as number;
    return q;
  };
  for (const m of ["select", "eq", "order", "range", "limit", "is"]) q[m] = records(m);
  (q as { then: unknown }).then = (ok: (v: unknown) => unknown) => {
    const end = Math.min(until + 1, ofValue + ceilingServer, limit ?? Infinity, total);
    return Promise.resolve(
      ok({ data: rows.slice(ofValue, end), error: null, count: accountOculta ? null : total }),
    );
  };

  return {
    chamadas: calls,
    ctx: {
      supabase: { from: () => q },
      organizationId: "org-1",
    } as never,
  };
}

const search = (db: ReturnType<typeof fakeDb>, term: string) =>
  crmSearchProducts.handler({ termo: term, limite: 5 } as never, db.ctx) as Promise<{
    produtos: unknown[];
    mensagem?: string;
  }>;

describe("catalog query is deterministic", () => {
  it("⭐ asks for ORDER BY — without it, the batch that comes is arbitrary and changes with the plan", async () => {
    const db = fakeDb(50);
    await search(db, "perfume");

    const orders = db.chamadas.filter((c) => c.metodo === "order");
    expect(
      orders.length,
      "a consulta do catálogo não ordena: o Postgres devolve linhas arbitrárias e o corte vira amostragem cega",
    ).toBeGreaterThan(0);
  });

  it("continues isolating by organization and by asset", async () => {


    const db = fakeDb(10);
    await search(db, "perfume");
    const eqs = JSON.stringify(db.chamadas.filter((c) => c.metodo === "eq"));
    expect(eqs).toContain("organization_id");
    expect(eqs).toContain("ativo");
  });
});

describe("catalog larger than the server ceiling", () => {
  it("⭐ find the product that is AFTER the ceiling of a page", async () => {


    const db = fakeDb(2500, 1000);
    const r = await search(db, "perfume importado raro");

    expect(
      r.produtos.length,
      "o produto existe no catálogo e a busca não o alcançou — é o defeito desta issue",
    ).toBeGreaterThan(0);
  });

  it("⭐ when the scan was NOT complete, the response no longer states absence", async () => {
    const db = fakeDb(200_000, 1000);
    const r = await search(db, "coisa que nao existe em lugar nenhum");

    expect(r.produtos).toEqual([]);
    const msg = String(r.mensagem ?? "");
    expect(
      /não há nada com esse nome no catálogo/i.test(msg),
      `afirmou ausência sobre uma amostra: ${msg}`,
    ).toBe(false);

    expect(msg.length, "não achou e não disse por quê").toBeGreaterThan(20);
  });

  it("small catalog continues to state its absence — and should", async () => {
    const db = fakeDb(30, 1000);
    const r = await search(db, "coisa que nao existe em lugar nenhum");

    expect(r.produtos).toEqual([]);
    expect(String(r.mensagem)).toMatch(/there's nothing with that name in the store's catalog\./i);
  });

  it("the scan has a declared ceiling — it does not pull a catalog of 200 thousand lines into memory", async () => {
    const db = fakeDb(200_000, 1000);
    await search(db, "perfume");

    const pages = db.chamadas.filter((c) => c.metodo === "range").length;
    expect(pages, "varreu sem teto: uma busca puxaria o catálogo inteiro").toBeLessThanOrEqual(10);
    expect(pages, "não paginou nada").toBeGreaterThan(0);
  });
});

describe("the missing count cannot become 'scan the entire catalogue'", () => {
  it("store with 3000 items with null count: finds the product that only exists at the end", async () => {
    const db = fakeDb(3000, 1000, true);
    const r = await search(db, "perfume importado raro");
    expect(r.produtos.length, "parou na primeira página e não alcançou o produto").toBeGreaterThan(0);
  });

  it("scan that BREAKS the page ceiling does not state absence, even without count", async () => {
    const db = fakeDb(12000, 1000, true);
    const r = await search(db, "produto que nao existe em lugar nenhum");
    expect(r.produtos).toHaveLength(0);
    expect(
      r.mensagem ?? "",
      "afirmou 'a loja não tem' depois de varrer 10 mil de 12 mil",
    ).not.toMatch(/não há nada com esse nome/i);
  });

  it("⚠️ CONTROL: scan that COMES to an end without count CAN declare absence", async () => {
    const db = fakeDb(2500, 1000, true);
    const r = await search(db, "produto que nao existe em lugar nenhum");
    expect(r.produtos).toHaveLength(0);
    expect(r.mensagem ?? "").toMatch(/there's nothing with that name in the store's catalog\./i);
  });

  it("⭐ without count, the SIZE of the catalog is also not stated — nothing 'has null'", async () => {
    const db = fakeDb(12000, 1000, true);
    const r = await search(db, "produto que nao existe em lugar nenhum");
    const msg = String(r.mensagem ?? "");

    expect(msg, `afirmou um tamanho que ninguém mediu: ${msg}`).not.toMatch(/null/i);

    expect(msg, `não declarou que o tamanho do catálogo é desconhecido: ${msg}`).toMatch(
      /didn't report|I don't know|unknown/i,
    );
  });

  it("⚠️ CONTROL: with count, the measured size continues to be said", async () => {


    const db = fakeDb(200_000, 1000);
    const r = await search(db, "produto que nao existe em lugar nenhum");

    expect(String(r.mensagem ?? "")).toContain("200000");
  });
});

describe("the description does not promise unconditional absence", () => {
  it("⭐ says that an empty list is only absent when the scan has come to an end", () => {
    const desc = crmSearchProducts.description;

    expect(desc, `a descrição contradiz o próprio desfecho: ${desc}`).not.toMatch(
      /lista vazia significa que a loja não tem/i,
    );
    expect(desc, "não avisa o agente sobre a varredura parcial").toMatch(/partial/i);
  });
});
