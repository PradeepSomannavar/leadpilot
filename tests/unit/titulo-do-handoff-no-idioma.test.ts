import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { traduzir } from "@/lib/i18n/dicionario";

const TITULOS = [
  { arquivo: "lib/ai/handoff/orchestrator.ts", titulo: "Automatic support stopped — take over the conversation" },
  { arquivo: "lib/agent-engine/agent/human-handoff.ts", titulo: "Human handoff requested — take over the conversation" },
];

describe("título do aviso de passagem na Central", () => {
  for (const { arquivo, titulo } of TITULOS) {
    it(`${arquivo}: grava o título pelo dicionário, no idioma da organização`, () => {
      const fonte = readFileSync(arquivo, "utf8");
      const escapado = titulo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(fonte).toMatch(new RegExp(`traduzir\\(\\s*['"]${escapado}['"]`));
    });

  }
});
