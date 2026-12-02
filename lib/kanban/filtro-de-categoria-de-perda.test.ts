import { describe, expect, it } from "vitest";

import { applyFilters } from "@/lib/kanban/filters";
import { SEM_CATEGORIA, categoriaDoMotivo } from "@/lib/leads/motivos-de-perda-do-funil";
import type { Lead } from "@/lib/types/leads";

const SETTINGS = {
  lost_reasons: [
    "É fornecedor",
    { label: "Possível fraude", categoria: "Risk" },
    { label: "Sem perfil", categoria: "Mérito" },
  ],

  lost_reason_categories: ["Client", "Risk"],
};

const context = { categoriaDo: (reason: string) => categoriaDoMotivo(reason, SETTINGS) };

const loss = (id: string, lost_reason: string | null) =>
  ({
    id,
    status: "lost",
    lost_reason,
    tags: [],
    stage_id: "e1",
    owner_user_id: null,
    owner_agent_id: null,
    expected_close_date: null,
    created_at: "2026-01-01T00:00:00.000Z",
  }) as unknown as Lead;

const leads = [
  loss("sem-motivo", null),
  loss("fornecedor", "É fornecedor"),
  loss("fraude", "Possível fraude"),
  loss("perfil", "Sem perfil"),
];

const filter = (lostCategory: string) =>
  applyFilters(leads, { lostCategory } as Parameters<typeof applyFilters>[1], context).map(
    (l) => l.id,
  );

describe("loss category filter (#4437)", () => {
  it("pipeline category finds its reasons", () => {
    expect(filter("Risk")).toEqual(["fraude"]);
  });

  it("HIDDEN category still finds existing members", () => {


    expect(filter("Mérito")).toEqual(["perfil"]);
  });

  it("«Sem categoria» finds exactly uncategorized reasons and nothing else", () => {


    expect(filter(SEM_CATEGORIA)).toEqual(["fornecedor"]);
  });

  it("unused category returns empty without falling into uncategorized bucket", () => {
    expect(filter("Client")).toEqual([]);
    expect(filter("Concorrência")).toEqual([]);
  });

  it("whitespace-only reason is absent, not uncategorized: bucket does not invent it", () => {
    expect(
      applyFilters(
        [loss("vazio", "   ")],
        { lostCategory: SEM_CATEGORIA } as Parameters<typeof applyFilters>[1],
        context,
      ).map((l) => l.id),
    ).toEqual([]);
  });

  it("without context nobody matches by DEAL category; empty bucket remains honest", () => {


    expect(
      applyFilters(leads, { lostCategory: "Risk" } as Parameters<typeof applyFilters>[1]).length,
    ).toBe(0);
    expect(
      applyFilters(
        leads,
        { lostCategory: SEM_CATEGORIA } as Parameters<typeof applyFilters>[1],
      ).map((l) => l.id),
    ).toEqual(["fornecedor", "fraude", "perfil"]);
  });
});
