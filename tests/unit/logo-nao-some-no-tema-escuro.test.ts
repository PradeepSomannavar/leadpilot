import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");


const withoutComment = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "");

function imgDoLogoIsInsideDoChip(source: string, classDoChip: RegExp): boolean {
  const i = source.search(classDoChip);
  if (i < 0) return false;
  const endOfTag = source.indexOf(">", i);
  if (endOfTag < 0) return false;
  if (source[endOfTag - 1] === "/") return false;
  const nextTag = source.slice(endOfTag + 1).match(/<\s*([A-Za-z][A-Za-z0-9]*)/);
  return nextTag?.[1] === "img";
}

describe("the operator logo does not disappear in the dark theme", () => {
  it("the SIDEBAR draws the logo on a light chip when the theme is dark", () => {
    const source = withoutComment(read("components/shell/Sidebar.tsx"));


    expect(source, "sumiu o chip `dark:bg-white` da barra lateral").toMatch(/dark:bg-white/);


    expect(
      imgDoLogoIsInsideDoChip(source, /dark:bg-white/),
      "o `<img>` do logo saiu de dentro do chip `dark:bg-white`",
    ).toBe(true);
  });

  it("the INPUT SCREEN draws the logo on the same chip", () => {


    const source = withoutComment(read("app/(public)/layout.tsx"));

    expect(source, "sumiu o chip `dark:bg-white` da tela de entrada").toMatch(/dark:bg-white/);
    expect(
      imgDoLogoIsInsideDoChip(source, /dark:bg-white/),
      "o `<img>` do logo saiu de dentro do chip `dark:bg-white`",
    ).toBe(true);
  });

  it("the PREVIEW of the brand screen shows the chip in the box of the dark appearance", () => {


    const source = withoutComment(read("components/branding/CampoDeLogo.tsx"));

    expect(
      source,
      "a prévia da aparência escura voltou a mostrar o logo cru — ela deixa de prever o que o app desenha",
    ).toMatch(/Dark appearance["')\s]*\s*&&\s*!escuroEmVigor\s*\?\s*["'`][^"'`]*bg-white/);
  });

  it("CONTROL: the three surfaces remain the three that design the operator's logo", () => {
    const SURFACES = [
      "components/shell/Sidebar.tsx",
      "app/(public)/layout.tsx",
      "components/branding/CampoDeLogo.tsx",
    ];
    for (const file of SURFACES) {
      expect(withoutComment(read(file)), `${file} deixou de desenhar o logo`).toMatch(/<img\b/);
    }
  });
});
