import { describe, expect, it } from "vitest";

import { ehCerca, selecionarCercas } from "../../vitest.cercas";

const REPROVARAM_IN_END_OF_SUITE = [
  "tests/unit/apendice-do-baseline-nao-diverge-da-cadeia.test.ts",
  "tests/unit/documentacao-aponta-para-o-que-existe.test.ts",
  "tests/unit/varredura-anon-e-o-ultimo-bloco.test.ts",


  "tests/unit/fragmentos-de-release.test.ts",
];

describe("pnpm fences — who enters", () => {
  const selected = selecionarCercas(process.cwd());

  it("the guards who failed at the end of the long suite are in the selection", () => {
    expect(REPROVARAM_IN_END_OF_SUITE.filter((f) => !selected.includes(f))).toEqual([]);
  });

  it("no suite from another runner enters", () => {
    expect(
      selected.filter((f) => /^tests\/(e2e|invariants|journeys)\//.test(f)),
    ).toEqual([]);
  });



  it("file that imports product code is NOT about", () => {
    expect(ehCerca(`import { x } from "@/lib/x";\nimport { it } from "vitest";`)).toBe(false);
    expect(ehCerca(`import { y } from "./y";`)).toBe(false);
    expect(ehCerca(`const m = await import("@/lib/m");`)).toBe(false);
    expect(ehCerca(`import { render } from "@testing-library/react";`)).toBe(false);
  });

  it("test whose string uses browser global is NOT about", () => {
    expect(selected).not.toContain("lib/clipboard.test.ts");
  });

  it("import written in comment does not count as import", () => {
    expect(
      ehCerca(`// por \`import { x } from "@/lib/x"\`\nimport { it } from "vitest";`),
    ).toBe(true);
  });

  it("file that only reads the repository is about", () => {
    expect(
      ehCerca(
        `import { readFileSync } from "node:fs";\nimport path from "node:path";\nimport { it } from "vitest";`,
      ),
    ).toBe(true);
  });
});
