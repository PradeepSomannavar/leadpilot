import { describe, expect, it } from "vitest";

import { blocosDeAgendaResidentes } from "@/lib/agent-engine/agent/inbound-turn";

const LIST = "crm_list_event_types";
const FIND = "crm_find_free_slots";
const BOOK = "crm_book_appointment";

describe("blocos de agenda residentes", () => {
  it("⭐ o agente do relato (listar + horários + marcar) recebe a CADEIA, nomeando os dois passos", () => {
    const blocos = blocosDeAgendaResidentes([LIST, FIND, BOOK]);
    const cadeia = blocos.find((b) => b.includes(LIST));
    expect(cadeia, "nenhum bloco nomeia crm_list_event_types — a cadeia não é ensinada").toBeDefined();
    // O passo do meio é o que o modelo precisa enxergar: o slug vem da lista e
    // vai para a consulta, no MESMO turno.
    expect(cadeia).toContain(FIND);
    expect(cadeia).toContain("slug");
    expect(cadeia).toContain("If the lead asked for a time and you don't have the type's `slug` yet (or don't know which type they mean), call `crm_list_event_types` IN THIS turn, pick the type based on what the lead described and call `crm_find_free_slots` with that `slug` IN THE SAME TURN, before replying.");
  });

  it("quem só consulta (listar + horários, sem marcar) também recebe a cadeia", () => {
    const blocos = blocosDeAgendaResidentes([LIST, FIND]);
    expect(blocos).toHaveLength(2);
    expect(blocos.some((b) => b.includes(LIST))).toBe(true);
  });

  it("sem `crm_list_event_types` não há cadeia — o primeiro passo não existe para ele", () => {
    for (const ids of [[FIND], [FIND, BOOK], [BOOK]]) {
      const blocos = blocosDeAgendaResidentes(ids);
      expect(blocos.some((b) => b.includes(LIST)), `ids=${ids.join(",")}`).toBe(false);
    }
  });

  it("com a lista mas SEM quem consome o slug, a cadeia também não entra", () => {
    expect(blocosDeAgendaResidentes([LIST])).toEqual([]);
    expect(blocosDeAgendaResidentes([LIST, BOOK]).some((b) => b.includes(LIST))).toBe(false);
  });

  it("agente sem agenda nenhuma não recebe bloco de agenda", () => {
    expect(blocosDeAgendaResidentes(["crm_list_pipelines", "search_knowledge"])).toEqual([]);
    expect(blocosDeAgendaResidentes([])).toEqual([]);
  });

  it("o bloco da cadeia só nomeia ferramentas que o agente tem", () => {
    const cadeia = blocosDeAgendaResidentes([LIST, FIND, BOOK]).find((b) => b.includes(LIST));
    if (cadeia === undefined) throw new Error("inalcançável");
    const nomeadas = [...cadeia.matchAll(/crm_[a-z_]+/g)].map((m) => m[0]);
    expect(new Set(nomeadas)).toEqual(new Set([LIST, FIND]));
  });

  it("nenhum bloco devolvido é vazio (guarda de vacuidade)", () => {
    for (const ids of [[LIST, FIND, BOOK], [LIST, FIND], [FIND], [BOOK]]) {
      for (const bloco of blocosDeAgendaResidentes(ids)) {
        expect(bloco.trim().length, `ids=${ids.join(",")}`).toBeGreaterThan(0);
      }
    }
  });
});
