import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { translate } from "@/lib/i18n/dicionario";

const TITLES = [
  { arquivo: "lib/ai/handoff/orchestrator.ts", titulo: "Automatic support stopped — take over the conversation" },
  { arquivo: "lib/agent-engine/agent/human-handoff.ts", titulo: "Human handoff requested — take over the conversation" },
];

describe("title of the ticket notice at the Central", () => {
  for (const { arquivo: file, titulo } of TITLES) {
    it(`${file}: records the title from the dictionary, in the organization's language`, () => {
      const source = readFileSync(file, "utf8");
      const escapado = titulo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(source).toMatch(new RegExp(`translate\\(\\s*['"]${escapado}['"]`));
    });

  }
});
