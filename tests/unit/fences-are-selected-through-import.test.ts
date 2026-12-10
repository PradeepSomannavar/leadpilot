import { describe, expect, it } from "vitest";

import { isGuard, selectGuards } from "../../vitest.fences";

const REPROVARAM_IN_END_OF_SUITE = [
  "tests/unit/apendice-of-baseline-not-diverge-of-chain.test.ts",
  "tests/unit/documentation-points-to-for-the-that-exists.test.ts",
  "tests/unit/sweep-anon-and-the-latest-block.test.ts",


  "tests/unit/fragmentos-de-release.test.ts",
];

describe("pnpm fences — who enters", () => {
  const selected = selectGuards(process.cwd());

  it("the guards who failed at the end of the long suite are in the selection", () => {
    expect(REPROVARAM_IN_END_OF_SUITE.filter((f) => !selected.includes(f))).toEqual([]);
  });

  it("no suite from another runner enters", () => {
    expect(
      selected.filter((f) => /^tests\/(e2e|invariants|journeys)\//.test(f)),
    ).toEqual([]);
  });



  it("file that imports product code is NOT about", () => {
    expect(isGuard(`import { x } from "@/lib/x";\nimport { it } from "vitest";`)).toBe(false);
    expect(isGuard(`import { y } from "./y";`)).toBe(false);
    expect(isGuard(`const m = await import("@/lib/m");`)).toBe(false);
    expect(isGuard(`import { render } from "@testing-library/react";`)).toBe(false);
  });

  it("test whose string uses browser global is NOT about", () => {
    expect(selected).not.toContain("lib/clipboard.test.ts");
  });

  it("import written in comment does not count as import", () => {
    expect(
      isGuard(`// por \`import { x } from "@/lib/x"\`\nimport { it } from "vitest";`),
    ).toBe(true);
  });

  it("file that only reads the repository is about", () => {
    expect(
      isGuard(
        `import { readFileSync } from "node:fs";\nimport path from "node:path";\nimport { it } from "vitest";`,
      ),
    ).toBe(true);
  });
});
