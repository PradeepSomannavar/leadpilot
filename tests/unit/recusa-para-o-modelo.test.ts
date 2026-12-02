import { describe, expect, it } from "vitest";

import { recusaDeCapacidadeParaOModelo } from "@/lib/mcp/recusa-para-o-modelo";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";


const VOCABULARY_INTERNAL = ["agent", "manager", "role", "insufficient", "requiresRole"];

describe("denial of capacity — the text that goes into the template", () => {
  it("has at least one Human-only ability to exercise (vacuity guard)", () => {

    expect(TOOL_CATALOG.filter((t) => t.apenasHumano).length).toBeGreaterThan(0);
  });

  it("does not give the model the terms that he repeated wrongly", () => {
    const vazamentos: string[] = [];
    for (const tool of TOOL_CATALOG) {
      const text = recusaDeCapacidadeParaOModelo(tool.name);
      for (const term of VOCABULARY_INTERNAL) {


        const loose = new RegExp(`(?<!")\\b${term}\\b(?!")`, "i");
        if (loose.test(text)) vazamentos.push(`${tool.name}: "${term}"`);
      }
    }
    expect(vazamentos).toEqual([]);
  });

  it("capacity operated per person says it is per person, and offers way", () => {
    const human = TOOL_CATALOG.find((t) => t.apenasHumano)!;
    const text = recusaDeCapacidadeParaOModelo(human.name);
    expect(text).toMatch(/This action \(«start a conversation with a new customer and send a message»\) is carried out by a PERSON on the team with manager access — you don't execute it\./i);

    expect(text).toMatch(/"agent", "manager", "role" or "permission", and offer for someone on the team to do it\./i);

    expect(text).toMatch(/não é falha sua/i);
  });

  it("unattainable capacity by ACCIDENT does not promise that a manager will solve", () => {
    const acidental = recusaDeCapacidadeParaOModelo("crm_capacidade_inexistente");
    expect(acidental).toMatch(/This is a limitation of the system's configuration, not a problem with whoever is talking to you\./i);
    expect(acidental).not.toMatch(/ofereça que alguém do time faça/i);
    expect(acidental).toMatch(/"agent", "manager", "role" or "permission", and point the person to whoever looks after the system\./i);
  });

  it("uses the Portuguese label of the capacity, not the technical identifier", () => {
    const text = recusaDeCapacidadeParaOModelo("crm_create_stage");
    expect(text).toContain("criar etapa no funil");
    expect(text).not.toContain("crm_create_stage");
  });
});
