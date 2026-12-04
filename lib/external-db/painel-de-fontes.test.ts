import { describe, expect, it } from "vitest";

import { MAX_COLUNAS_POR_FONTE, MAX_DESCRICAO, MAX_FONTES, type Fonte } from "./fontes";
import {
  alternarColuna,
  alternarTabela,
  colunasIniciais,
  contarLiberadas,
  definirDescricao,
  desmarcarVisiveis,
  estaMarcada,
  filtrarCatalogo,
  fontesNaoEncontradas,
  listaValida,
  marcarVisiveis,
  rascunhoMudou,
  tabelaSemColunaDoCliente,
  usarColunasMarcadas,
  usarTodasAsColunas,
  type TabelaDoCatalogo,
} from "./painel-de-fontes";

function tab(name: string, columns: string[], extra: Partial<TabelaDoCatalogo> = {}): TabelaDoCatalogo {
  return { schema: "public", nome: name, tipo: "tabela", colunas: columns.map((c) => ({ nome: c })), ...extra };
}

const REQUESTS = tab("pedidos", ["id", "telefone", "total"]);
const USERS = tab("wp_users", ["id", "user_pass"]);
const VISION = tab("v_pedidos", ["id", "total"], { tipo: "view" });

function source(t: TabelaDoCatalogo, extra: Partial<Fonte> = {}): Fonte {
  return { schema: t.schema, tabela: t.nome, colunas: t.colunas.map((c) => c.nome), descricao: "", ...extra };
}

describe("alternarTabela", () => {
  it("selects every column with empty description; repeating deselects", () => {
    const marked = alternarTabela([], REQUESTS, null);
    expect(marked).toEqual([{ schema: "public", tabela: "pedidos", colunas: ["id", "telefone", "total"], descricao: "" }]);
    expect(estaMarcada(marked, "public", "pedidos")).toBe(true);
    expect(alternarTabela(marked, REQUESTS, null)).toEqual([]);
  });

  it("does not mutate input lists", () => {
    const original: Fonte[] = [source(REQUESTS)];
    const copy = JSON.parse(JSON.stringify(original)) as Fonte[];
    alternarTabela(original, USERS, null);
    alternarTabela(original, REQUESTS, null);
    expect(original).toEqual(copy);
  });

  it("source cap excludes the 201st source", () => {
    const full = Array.from({ length: MAX_FONTES }, (_, i) => source(tab(`t${i}`, ["id"])));
    const after = alternarTabela(full, USERS, null);
    expect(after).toHaveLength(MAX_FONTES);
    expect(estaMarcada(after, "public", "wp_users")).toBe(false);
  });

  it("rejects tables without columns", () => {
    expect(alternarTabela([], tab("vazia", []), null)).toEqual([]);
  });
});

describe("colunasIniciais", () => {
  it("caps at 200 columns while always retaining customer column", () => {
    const names = Array.from({ length: 250 }, (_, i) => `c${i}`);
    const large = tab("grande", names);
    const without = colunasIniciais(large, null);
    expect(without).toHaveLength(MAX_COLUNAS_POR_FONTE);
    expect(without).not.toContain("c249");
    const withValue = colunasIniciais(large, "c249");
    expect(withValue).toHaveLength(MAX_COLUNAS_POR_FONTE);
    expect(withValue).toContain("c249");
  });
});

describe("alternarColuna", () => {
  it("deselects and reselects in catalog order", () => {
    const l0 = [source(REQUESTS)];
    const l1 = alternarColuna(l0, REQUESTS, "telefone", null);
    expect(l1[0]!.colunas).toEqual(["id", "total"]);
    const l2 = alternarColuna(l1, REQUESTS, "telefone", null);
    expect(l2[0]!.colunas).toEqual(["id", "telefone", "total"]);
  });

  it("customer column CANNOT be deselected", () => {
    const l0 = [source(REQUESTS)];
    const l1 = alternarColuna(l0, REQUESTS, "telefone", "telefone");
    expect(l1[0]!.colunas).toEqual(["id", "telefone", "total"]);
  });

  it("final column CANNOT be deselected", () => {
    const l0 = [source(REQUESTS, { colunas: ["id"] })];
    expect(alternarColuna(l0, REQUESTS, "id", null)[0]!.colunas).toEqual(["id"]);
  });

  it("ignores uncataloged columns", () => {
    const l0 = [source(REQUESTS, { colunas: ["id"] })];
    expect(alternarColuna(l0, REQUESTS, "fantasma", null)[0]!.colunas).toEqual(["id"]);
  });

  it("deselecting from null/all creates an explicit list", () => {
    const l0 = [source(REQUESTS, { colunas: null })];
    expect(alternarColuna(l0, REQUESTS, "total", null)[0]!.colunas).toEqual(["id", "telefone"]);
  });

  it("unselected tables remain unchanged", () => {
    expect(alternarColuna([], REQUESTS, "id", null)).toEqual([]);
  });
});

describe("usarTodasAsColunas / usarColunasMarcadas", () => {
  it("null requires explicit choice; usarTodasAsColunas stores null and usarColunasMarcadas restores lists", () => {
    const l0 = [source(REQUESTS, { colunas: ["id"] })];
    const l1 = usarTodasAsColunas(l0, "public", "pedidos");
    expect(l1[0]!.colunas).toBeNull();
    const l2 = usarColunasMarcadas(l1, REQUESTS, "telefone");
    expect(l2[0]!.colunas).toEqual(["id", "telefone", "total"]);
  });

  it("usarColunasMarcadas leaves explicit sources unchanged", () => {
    const l0 = [source(REQUESTS, { colunas: ["id"] })];
    expect(usarColunasMarcadas(l0, REQUESTS, null)[0]!.colunas).toEqual(["id"]);
  });
});

describe("definirDescricao", () => {
  it("caps changes and modifies only the intended source", () => {
    const l0 = [source(REQUESTS), source(USERS)];
    const l1 = definirDescricao(l0, "public", "pedidos", "x".repeat(MAX_DESCRICAO + 50));
    expect(l1[0]!.descricao).toHaveLength(MAX_DESCRICAO);
    expect(l1[1]!.descricao).toBe("");
  });
});

describe("marcarVisiveis / desmarcarVisiveis", () => {
  it("selects missing sources, counts exclusions and deselects visible sources only", () => {
    const l0 = [source(REQUESTS)];
    const r = marcarVisiveis(l0, [REQUESTS, VISION, tab("vazia", [])], null);
    expect(r.lista.map((f) => f.tabela)).toEqual(["pedidos", "v_pedidos"]);
    expect(r.cortadas).toBe(1);
    const afterLocal = desmarcarVisiveis([...r.lista, source(USERS)], [REQUESTS, VISION]);
    expect(afterLocal.map((f) => f.tabela)).toEqual(["wp_users"]);
  });
});

describe("filtrarCatalogo", () => {
  const all = [REQUESTS, USERS, VISION];
  it("case-insensitive schema.name substring search with views-only filter", () => {
    expect(filtrarCatalogo(all, { busca: "  WP_", soViews: false }).map((t) => t.nome)).toEqual(["wp_users"]);
    expect(filtrarCatalogo(all, { busca: "public.ped", soViews: false }).map((t) => t.nome)).toEqual(["pedidos"]);
    expect(filtrarCatalogo(all, { busca: "", soViews: true }).map((t) => t.nome)).toEqual(["v_pedidos"]);
    expect(filtrarCatalogo(all, { busca: "", soViews: false })).toHaveLength(3);
  });
});

describe("fontesNaoEncontradas / contarLiberadas", () => {
  it("missing catalog sources remain listed but unallowed", () => {
    const list = [source(REQUESTS), { schema: "public", tabela: "apagada", colunas: ["id"], descricao: "" }];
    expect(fontesNaoEncontradas(list, [REQUESTS, USERS]).map((f) => f.tabela)).toEqual(["apagada"]);
    expect(contarLiberadas(list, [REQUESTS, USERS])).toEqual({ liberadas: 1, total: 2 });
  });
});

describe("rascunhoMudou", () => {
  const saved = { modo: "list" as const, fontes: [source(REQUESTS, { descricao: "a" })] };
  it("reordered object keys do not count as changes", () => {
    const otherOrder: Fonte = { descricao: "a", colunas: ["id", "telefone", "total"], tabela: "pedidos", schema: "public" };
    expect(rascunhoMudou(saved, { modo: "list", fontes: [otherOrder] })).toBe(false);
  });
  it("mode, description, columns or source order changes count", () => {
    expect(rascunhoMudou(saved, { modo: "all", fontes: saved.fontes })).toBe(true);
    expect(rascunhoMudou(saved, { modo: "list", fontes: [source(REQUESTS, { descricao: "b" })] })).toBe(true);
    expect(rascunhoMudou(saved, { modo: "list", fontes: [source(REQUESTS, { descricao: "a", colunas: null })] })).toBe(true);
    const two = { modo: "list" as const, fontes: [source(REQUESTS), source(USERS)] };
    expect(rascunhoMudou(two, { modo: "list", fontes: [source(USERS), source(REQUESTS)] })).toBe(true);
  });
});

describe("listaValida", () => {
  it("accepts valid lists; rejects long descriptions, duplicates and empty columns", () => {
    expect(listaValida([source(REQUESTS)])).toBe(true);
    expect(listaValida([source(REQUESTS, { descricao: "x".repeat(MAX_DESCRICAO + 1) })])).toBe(false);
    expect(listaValida([source(REQUESTS), source(REQUESTS)])).toBe(false);
    expect(listaValida([source(REQUESTS, { colunas: [] })])).toBe(false);
  });
});

describe("tabelaSemColunaDoCliente", () => {
  it("warns only when connection customer column is missing from table", () => {
    expect(tabelaSemColunaDoCliente(USERS, "telefone")).toBe(true);
    expect(tabelaSemColunaDoCliente(REQUESTS, "telefone")).toBe(false);
    expect(tabelaSemColunaDoCliente(USERS, null)).toBe(false);
  });
});
