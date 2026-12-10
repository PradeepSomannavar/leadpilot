import { describe, expect, it } from "vitest";

import { applyFilters } from "@/lib/kanban/filters";
import type { Lead } from "@/lib/types/leads";

const card = (id: string, extra: Partial<Lead>): Lead =>
  ({ id, title: "Deal", description: null, status: "open", tags: [], ...extra }) as Lead;

const leads = [
  card("andreia", { title: "Compra da Andréia" }),
  card("andreia-sem-acento", { title: "Compra da Andreia" }),
  card("joao", { title: "Retorno do João", description: "pediu orçamento de serviço" }),
  card("conceicao", { title: "Conceição — plano anual" }),
  card("ana-maria", { title: "Ana-Maria D'Avila" }),
  card("outro", { title: "Josefina Souza", contact_phone: "+5511999998888" }),
];

const searchLocal = (search: string) => applyFilters(leads, { search }).map((l) => l.id);

describe("applyFilters — search without accent (#3918)", () => {
  it('"Andreia" finds both records (with and without accent)', () => {
    expect(searchLocal("Andreia").sort()).toEqual(["andreia", "andreia-sem-acento"]);
  });

  it('"Andréia" finds the same set — symmetry', () => {
    expect(searchLocal("Andréia").sort()).toEqual(["andreia", "andreia-sem-acento"]);
  });

  it('"joao" thinks "João" and "JOÃO" thinks "João"', () => {
    expect(searchLocal("joao")).toEqual(["joao"]);
    expect(searchLocal("JOÃO")).toEqual(["joao"]);
  });

  it("You can find it in the description too — not just in the title", () => {
    expect(searchLocal("orcamento")).toEqual(["joao"]);
  });

  it('"Conceicao" thinks "Conceição" and "conceicao" thinks the same thing', () => {
    expect(searchLocal("Conceicao")).toEqual(["conceicao"]);
  });

  it("hyphen and apostrophe remain literal", () => {
    expect(searchLocal("Ana-Maria")).toEqual(["ana-maria"]);
    expect(searchLocal("D'Avila")).toEqual(["ana-maria"]);
  });

  it("does not become 'find everything': unrelated term continues to return empty", () => {
    expect(searchLocal("zebedeu")).toEqual([]);
  });

  it("digit telephone continues to work", () => {
    expect(searchLocal("(11) 99999-8888")).toEqual(["outro"]);
    expect(searchLocal("999998888")).toEqual(["outro"]);
  });

  it("box remains indifferent to term without accent", () => {
    expect(searchLocal("JOSEFINA")).toEqual(["outro"]);
  });
});
