import { describe, expect, it } from "vitest";

import {
  donoDoFiltro,
  filtrosDaLista,
  filtrosForaDaLista,
  lerFiltrosDaLista,
  paramsDosFiltrosDaLista,
} from "@/lib/kanban/filtros-da-lista";

const ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("filtrosDaLista", () => {
  it("takes Responsible and Status; \"Everyone\" becomes absence", () => {
    expect(filtrosDaLista({ owner: ANA, status: "lost", search: "x" })).toEqual({
      owner: ANA,
      status: "lost",
    });
    expect(filtrosDaLista({ owner: "any", status: "all" })).toEqual({});
  });
});

describe("paramsDosFiltrosDaLista", () => {
  it("FIXED order — is the identity of the filter in the cache key", () => {
    expect(paramsDosFiltrosDaLista({ status: "won", owner: ANA })).toBe(`owner=${ANA}&status=won`);
    expect(paramsDosFiltrosDaLista({})).toBe("");
  });

  it("round trip: what the screen writes is what the route reads", () => {
    for (const f of [
      { owner: ANA },
      { owner: `agent:${AGENT}`, status: "open" as const },
      { owner: "unassigned", status: "lost" as const },
    ]) {
      const read = lerFiltrosDaLista(new URLSearchParams(paramsDosFiltrosDaLista(f)));
      expect(read).toEqual({ ok: true, filtros: f });
    }
  });
});

describe("filtrosForaDaLista", () => {
  it("lists only the ASSETS that the List does not yet apply", () => {
    expect(
      filtrosForaDaLista({
        owner: ANA,
        search: "  ",
        tag: [],
        overdueOnly: true,
        lostReason: "Price",
        lostCategory: "Comercial",
      }),
    ).toEqual(["atrasados", "motivo", "categoria"]);
    expect(filtrosForaDaLista({ search: "pizza", tag: "vip" })).toEqual(["busca", "etiqueta"]);
    expect(filtrosForaDaLista({ owner: ANA, status: "open" })).toEqual([]);
  });
});

describe("donoDoFiltro", () => {
  it("person, agent and no one saw the right column", () => {
    expect(donoDoFiltro(ANA)).toEqual({ coluna: "owner_user_id", id: ANA });
    expect(donoDoFiltro(`agent:${AGENT}`)).toEqual({ coluna: "owner_agent_id", id: AGENT });
    expect(donoDoFiltro("unassigned")).toBe("ninguem");
  });
});

describe("lerFiltrosDaLista", () => {
  it("unknown value is an error, with the field — never \"without filter\"", () => {
    expect(lerFiltrosDaLista(new URLSearchParams("owner=vania"))).toEqual({ ok: false, campo: "owner" });
    expect(lerFiltrosDaLista(new URLSearchParams("owner=agent:"))).toEqual({ ok: false, campo: "owner" });
    expect(lerFiltrosDaLista(new URLSearchParams("status=archived"))).toEqual({ ok: false, campo: "status" });
  });
});
