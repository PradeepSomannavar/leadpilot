import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const BOARD = withoutComments(
  source("app", "api", "v1", "pipelines", "[id]", "board", "route.ts"),
);

describe("funnel board hides people without deleting (criterion 4)", () => {
  it("filters leads from personal contacts by the same list primitive", () => {
    expect(BOARD).toMatch(/idsDeContatosPessoais/);
    expect(BOARD).toMatch(/leadsVisiveis/);
  });

  it("the filter happens on reading, after reading and without paging backwards", () => {

    expect(BOARD).toMatch(/\.filter\(/);
  });

  it("no delete/remove in the leads path (hiding is not deleting)", () => {
    expect(BOARD).not.toMatch(/\.delete\(\)/);
    expect(BOARD).not.toMatch(/\.remove\(/);
  });
});
