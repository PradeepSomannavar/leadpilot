import { describe, expect, it } from "vitest";

import { blocosDeAgendaResidentes } from "@/lib/agent-engine/agent/inbound-turn";

const LIST = "crm_list_event_types";
const FIND = "crm_find_free_slots";
const BOOK = "crm_book_appointment";

describe("Resident agenda blocks", () => {
  it("⭐ the reporting agent (list + times + schedule) receives the CHAIN, naming the two steps", () => {
    const blocks = blocosDeAgendaResidentes([LIST, FIND, BOOK]);
    const chain = blocks.find((b) => b.includes(LIST));
    expect(chain, "nenhum bloco nomeia crm_list_event_types — a cadeia não é ensinada").toBeDefined();


    expect(chain).toContain(FIND);
    expect(chain).toContain("slug");
    expect(chain).toContain("If the lead asked for a time and you don't have the type's `slug` yet (or don't know which type they mean), call `crm_list_event_types` IN THIS turn, pick the type based on what the lead described and call `crm_find_free_slots` with that `slug` IN THE SAME TURN, before replying.");
  });

  it("those who only consult (list + times, without booking) also receive the chain", () => {
    const blocks = blocosDeAgendaResidentes([LIST, FIND]);
    expect(blocks).toHaveLength(2);
    expect(blocks.some((b) => b.includes(LIST))).toBe(true);
  });

  it("without `crm_list_event_types` there is no chain — the first step does not exist for him", () => {
    for (const ids of [[FIND], [FIND, BOOK], [BOOK]]) {
      const blocks = blocosDeAgendaResidentes(ids);
      expect(blocks.some((b) => b.includes(LIST)), `ids=${ids.join(",")}`).toBe(false);
    }
  });

  it("with the list but WITHOUT whoever consumes the slug, the chain also does not enter", () => {
    expect(blocosDeAgendaResidentes([LIST])).toEqual([]);
    expect(blocosDeAgendaResidentes([LIST, BOOK]).some((b) => b.includes(LIST))).toBe(false);
  });

  it("agent without any agenda does not receive an agenda block", () => {
    expect(blocosDeAgendaResidentes(["crm_list_pipelines", "search_knowledge"])).toEqual([]);
    expect(blocosDeAgendaResidentes([])).toEqual([]);
  });

  it("the chain block only names tools that the agent has", () => {
    const chain = blocosDeAgendaResidentes([LIST, FIND, BOOK]).find((b) => b.includes(LIST));
    if (chain === undefined) throw new Error("inalcançável");
    const nomeadas = [...chain.matchAll(/crm_[a-z_]+/g)].map((m) => m[0]);
    expect(new Set(nomeadas)).toEqual(new Set([LIST, FIND]));
  });

  it("no returned block is empty (empty guard)", () => {
    for (const ids of [[LIST, FIND, BOOK], [LIST, FIND], [FIND], [BOOK]]) {
      for (const block of blocosDeAgendaResidentes(ids)) {
        expect(block.trim().length, `ids=${ids.join(",")}`).toBeGreaterThan(0);
      }
    }
  });
});
