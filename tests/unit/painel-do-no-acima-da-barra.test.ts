import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const FONTE = readFileSync("app/app/ai/followups/[id]/_components/FlowCanvas.tsx", "utf8");

describe("painéis do construtor acima da barra inferior", () => {
  it("as duas folhas sobem a altura que o rodapé ocupa", () => {
    for (const testid of ["node-config-sheet", "edge-config-sheet"]) {
      const fim = FONTE.indexOf(`data-testid="${testid}"`);
      expect(fim, testid).toBeGreaterThan(-1);
      const aside = FONTE.slice(FONTE.lastIndexOf("<aside", fim), fim);
      expect(aside, testid).toContain("fixed inset-x-0 bottom-[var(--rodape-ocupado,0px)]");
      expect(aside, testid).not.toMatch(/\bbottom-0\b/);
    }
  });
});
