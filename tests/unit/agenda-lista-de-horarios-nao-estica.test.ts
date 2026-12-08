import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

describe("the list of times scrolls instead of stretching the window", () => {
  const SOURCE = fs.readFileSync(
    path.join(ROOT, "components", "calendar", "PainelDeMarcacao.tsx"),
    "utf8",
  );


  const classes = (() => {
    const i = SOURCE.indexOf('data-testid="lista-de-horarios"');
    if (i < 0) return "";
    const excerpt = SOURCE.slice(i, i + 400);
    return /className=\{?"([^"]+)"/.exec(excerpt)?.[1] ?? "";
  })();

  it("CONTROL: the classes in the list were found", () => {
    expect(classes.length).toBeGreaterThan(10);
  });

  it("⛔ the list has a ROOF — without it, `overflow-y-auto` is an ornament", () => {
    expect(classes).toMatch(/max-h-/);
    expect(classes).toMatch(/overflow-y-auto/);
  });

  it("the ceiling only applies from the column upwards — on cell phones, it’s the dialogue that happens", () => {
    expect(classes).toMatch(/lg:max-h-/);
  });

  it("the ceiling has a part related to the WINDOW — otherwise it will cut back to a low screen", () => {


    expect(classes).toMatch(/\d+vh/);
  });

  it("⛔ and there is part of it in PIXEL — otherwise on a high screen the ceiling is not a ceiling", () => {
    expect(classes).toMatch(/\d+px/);
  });
});
