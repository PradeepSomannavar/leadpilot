import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync("app/app/ai/followups/[id]/_components/FlowCanvas.tsx", "utf8");

describe("builder panels above bottom bar", () => {
  it("the two leaves rise to the height that the footer occupies", () => {
    for (const testid of ["node-config-sheet", "edge-config-sheet"]) {
      const end = SOURCE.indexOf(`data-testid="${testid}"`);
      expect(end, testid).toBeGreaterThan(-1);
      const aside = SOURCE.slice(SOURCE.lastIndexOf("<aside", end), end);
      expect(aside, testid).toContain("fixed inset-x-0 bottom-[var(--rodape-ocupado,0px)]");
      expect(aside, testid).not.toMatch(/\bbottom-0\b/);
    }
  });
});
