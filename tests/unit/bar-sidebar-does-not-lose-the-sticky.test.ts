import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(__dirname, "..", "..", "app", "globals.css"), "utf8");


function blockOf(selector: string): string {
  const i = CSS.indexOf(`\n  ${selector} {`);
  expect(i, `não achei a regra \`${selector}\` em globals.css`).toBeGreaterThan(-1);
  const end = CSS.indexOf("\n  }", i);
  return CSS.slice(i, end);
}

describe("horizontal scroll counter network cannot kill sticky", () => {
  for (const selector of ["html", "body"]) {
    describe(`<${selector}>`, () => {
      const block = blockOf(selector);

      it("still stops horizontal scrolling of the page", () => {
        expect(block).toMatch(/overflow-x:\s*(hidden|clip)\s*;/);
      });

      it("declares `clip`, which does not create scroll container", () => {
        expect(block).toMatch(/overflow-x:\s*clip\s*;/);
      });

      it("keeps `hidden` BEFORE, as a reserve for engine without `clip`", () => {
        const postHidden = block.search(/overflow-x:\s*hidden\s*;/);
        const postClip = block.search(/overflow-x:\s*clip\s*;/);
        expect(postHidden).toBeGreaterThan(-1);
        expect(postClip).toBeGreaterThan(postHidden);
      });
    });
  }

  it("the sidebar remains `sticky`, and never `fixed`", () => {


    const sidebar = readFileSync(
      join(__dirname, "..", "..", "components", "shell", "Sidebar.tsx"),
      "utf8",
    );

    expect(sidebar).toContain('"sticky top-[var(--faixas-de-cima,0px)] ');
    expect(sidebar).not.toMatch(/className=\{?[^}]*"fixed /);
  });
});
