import { describe, expect, it } from "vitest";

import { opcoesDeMencao, type MembroDeMencao } from "@/components/inbox/composer/MentionMenu";


const t = (text: string) => text;

const TEAM: MembroDeMencao[] = [
  { user_id: "u-andreia", full_name: "Andréia Souza" },
  { user_id: "u-joao", full_name: "Joao Pereira" },
  { user_id: "u-leticia", full_name: "Letícia Lima" },
  { user_id: "u-sem-nome", full_name: null },
];

const ids = (query: string) => opcoesDeMencao(TEAM, query, t).map((o) => o.membro.user_id);

describe("#4071 — the mention house without an accent, on both sides", () => {
  it("⭐ 'andreia' thinks 'Andréia Souza' — and the label comes out WITH an accent", () => {
    const achados = opcoesDeMencao(TEAM, "andreia", t);

    expect(achados.map((o) => o.membro.user_id)).toEqual(["u-andreia"]);
    expect(achados[0]!.rotulo).toBe("Andréia Souza");
  });

  it("⭐ 'Andréia' finds the registered member WITHOUT an accent ('Joao')", () => {
    const achados = opcoesDeMencao(TEAM, "joão", t);

    expect(achados.map((o) => o.membro.user_id)).toEqual(["u-joao"]);
    expect(achados[0]!.rotulo).toBe("Joao Pereira");
  });

  it("box and accent added: 'ANDREIA' and 'ANDREIA' find the same member", () => {
    expect(ids("ANDREIA")).toEqual(["u-andreia"]);
    expect(ids("Andreia")).toEqual(["u-andreia"]);
    expect(ids("ANDREIA")).toEqual(ids("andreia"));
  });

  it("the same list responds the same to the four spellings of the same name", () => {
    const spellings = ["andreia", "Andréia", "ANDREIA", "ANDRÉIA"];
    for (const grafia of spellings) {
      expect(ids(grafia), `"${grafia}" não achou a Andréia`).toEqual(["u-andreia"]);
    }
  });

  it("accent in any position of the name: 'leticia' finds 'Letícia'", () => {
    expect(ids("leticia")).toEqual(["u-leticia"]);
  });

  it("EMPTY query returns the entire team, in order of arrival", () => {


    expect(ids("")).toEqual(["u-andreia", "u-joao", "u-leticia", "u-sem-nome"]);
    expect(ids("   ")).toEqual(["u-andreia", "u-joao", "u-leticia", "u-sem-nome"]);
  });

  it("term that doesn't match continues to return EMPTY — it didn't become 'show all'", () => {
    expect(ids("zzz")).toEqual([]);
    expect(ids("andreiazzz")).toEqual([]);
  });

  it("the ORDER is that of the list that arrived, not that of the correct", () => {


    expect(ids("ia")).toEqual(["u-andreia", "u-leticia"]);
  });

  it("nameless member still cannot be found by piece of id", () => {
    expect(ids("u-sem-nome")).toEqual([]);
    expect(ids("sem-nome")).toEqual([]);

    expect(ids("").at(-1)).toBe("u-sem-nome");
  });
});
