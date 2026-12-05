import { describe, expect, it } from "vitest";

import {
  filterOwner,
  listFilters,
  offListFilters,
  readListFilters,
  listFilterParams,
} from "@/lib/kanban/filtros-da-lista";

const ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("filtrosDaLista", () => {
  it("takes Responsible and Status; \"Everyone\" becomes absence", () => {
    expect(listFilters({ owner: ANA, status: "lost", search: "x" })).toEqual({
      owner: ANA,
      status: "lost",
    });
    expect(listFilters({ owner: "any", status: "all" })).toEqual({});
  });
});

describe("paramsDosFiltrosDaLista", () => {
  it("FIXED order — is the identity of the filter in the cache key", () => {
    expect(listFilterParams({ status: "won", owner: ANA })).toBe(`owner=${ANA}&status=won`);
    expect(listFilterParams({})).toBe("");
  });

  it("round trip: what the screen writes is what the route reads", () => {
    for (const f of [
      { owner: ANA },
      { owner: `agent:${AGENT}`, status: "open" as const },
      { owner: "unassigned", status: "lost" as const },
    ]) {
      const read = readListFilters(new URLSearchParams(listFilterParams(f)));
      expect(read).toEqual({ ok: true, filtros: f });
    }
  });
});

describe("filtrosForaDaLista", () => {
  it("lists only the ASSETS that the List does not yet apply", () => {
    expect(
      offListFilters({
        owner: ANA,
        search: "  ",
        tag: [],
        overdueOnly: true,
        lostReason: "Price",
        lostCategory: "Comercial",
      }),
    ).toEqual(["atrasados", "motivo", "categoria"]);
    expect(offListFilters({ search: "pizza", tag: "vip" })).toEqual(["busca", "etiqueta"]);
    expect(offListFilters({ owner: ANA, status: "open" })).toEqual([]);
  });
});

describe("donoDoFiltro", () => {
  it("person, agent and no one saw the right column", () => {
    expect(filterOwner(ANA)).toEqual({ coluna: "owner_user_id", id: ANA });
    expect(filterOwner(`agent:${AGENT}`)).toEqual({ coluna: "owner_agent_id", id: AGENT });
    expect(filterOwner("unassigned")).toBe("ninguem");
  });
});

describe("lerFiltrosDaLista", () => {
  it("unknown value is an error, with the field — never \"without filter\"", () => {
    expect(readListFilters(new URLSearchParams("owner=vania"))).toEqual({ ok: false, campo: "owner" });
    expect(readListFilters(new URLSearchParams("owner=agent:"))).toEqual({ ok: false, campo: "owner" });
    expect(readListFilters(new URLSearchParams("status=archived"))).toEqual({ ok: false, campo: "status" });
  });
});
