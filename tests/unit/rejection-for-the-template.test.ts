import { describe, expect, it } from "vitest";

import { capabilityRejectionForModel } from "@/lib/mcp/rejection-for-the-template";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";


const VOCABULARY_INTERNAL = ["agent", "manager", "role", "insufficient", "requiresRole"];

describe("denial of capacity — the text that goes into the template", () => {
  it("has at least one Human-only ability to exercise (vacuity guard)", () => {

    expect(TOOL_CATALOG.filter((t) => t.apenasHumano).length).toBeGreaterThan(0);
  });

  it("does not give the model the terms that he repeated wrongly", () => {
    const vazamentos: string[] = [];
    for (const tool of TOOL_CATALOG) {
      const text = capabilityRejectionForModel(tool.name);
      for (const term of VOCABULARY_INTERNAL) {


        const loose = new RegExp(`(?<!")\\b${term}\\b(?!")`, "i");
        if (loose.test(text)) vazamentos.push(`${tool.name}: "${term}"`);
      }
    }
    expect(vazamentos).toEqual([]);
  });

  it("capacity operated per person says it is per person, and offers way", () => {
    const human = TOOL_CATALOG.find((t) => t.apenasHumano)!;
    const text = capabilityRejectionForModel(human.name);
    expect(text).toMatch(/This action \(«start a conversation with a new customer and send a message»\) is carried out by a PERSON on the team with management access — you don't execute it\./i);

    expect(text).toMatch(/"agent", "manager", "role" or "permission", and offer for someone on the team to do it\./i);

    expect(text).toMatch(/it's not your fault or a lack of permission/i);
  });

  it("unattainable capacity by ACCIDENT does not promise that a manager will solve", () => {
    const acidental = capabilityRejectionForModel("crm_capacidade_inexistente");
    expect(acidental).toMatch(/This is a limitation of the system's configuration, not a problem with whoever is talking to you\./i);
    expect(acidental).not.toMatch(/offer for someone on the team to do it/i);
    expect(acidental).toMatch(/"agent", "manager", "role" or "permission", and point the person to whoever looks after the system\./i);
  });

  it("uses the English label of the capability, not the technical identifier", () => {
    const text = capabilityRejectionForModel("crm_create_stage");
    expect(text).toContain("create a sales funnel step");
    expect(text).not.toContain("crm_create_stage");
  });
});
