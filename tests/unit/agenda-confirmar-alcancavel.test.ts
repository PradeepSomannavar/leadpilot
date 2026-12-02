import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SOURCE = fs.readFileSync(path.join(ROOT, "app", "app", "agenda", "_client.tsx"), "utf8");


function classesAfter(ancora: number): string {
  if (ancora < 0) return "";
  return /className="([^"]+)"/.exec(SOURCE.slice(ancora, ancora + 400))?.[1] ?? "";
}


const postPanel = SOURCE.indexOf("<PainelDeMarcacao");
const classesOfSheet = classesAfter(SOURCE.lastIndexOf("<SheetContent", postPanel));
const classesOfInvolucro = (() => {
  const i = SOURCE.lastIndexOf("<div", postPanel);
  return i < 0 ? "" : (/className="([^"]+)"/.exec(SOURCE.slice(i, postPanel))?.[1] ?? "");
})();

describe("Confirm from Calendar is available in a low window", () => {
  it("CONTROL: Sheet and panel casing were found", () => {
    expect(postPanel).toBeGreaterThan(0);
    expect(classesOfSheet).toMatch(/max-w-\[1040px\]/);
    expect(classesOfInvolucro.length).toBeGreaterThan(0);
  });

  it("⛔ the Sheet scrolls vertically at EVERY breakpoint — no `*:overflow-hidden`", () => {
    expect(classesOfSheet.split(/\s+/)).toContain("overflow-y-auto");


    expect(classesOfSheet).not.toMatch(/(^|\s)([a-z0-9-]+:)*overflow(-y)?-(hidden|clip|visible)(\s|$)/);
  });

  it("⛔ the panel has the height of the content — it does not divide the height of the Sheet with the form", () => {


    expect(classesOfInvolucro.split(/\s+/)).toContain("shrink-0");
    expect(classesOfInvolucro).not.toMatch(/(^|\s)([a-z0-9-]+:)*(flex-1|min-h-0)(\s|$)/);
  });
});
