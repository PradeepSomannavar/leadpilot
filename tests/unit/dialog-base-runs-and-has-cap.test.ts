import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BASE = path.resolve(__dirname, "../../components/ui/dialog.tsx");
const cn = path.resolve(__dirname, "../../lib/utils.ts");

describe("DialogContent base has high ceiling (#2044)", () => {
  const source = fs.readFileSync(BASE, "utf8");

  it("className BASE limits the height to the window (max-h of 100dvh − 2rem)", () => {
    expect(source).toMatch(/max-h-\[calc\(100dvh-2rem\)\]/);
  });

  it("lets the content scroll inside when it doesn't fit (overflow-y-auto)", () => {
    expect(source).toMatch(/overflow-y-auto/);
  });


  const literals = [...source.matchAll(/"([^"\n]*)"/g)].map((m) => m[1] ?? "");


  const SIGNATURE_OF_BASE = ["fixed", "left-[50%]", "top-[50%]", "z-50", "grid"];
  const base = literals.find((literal) => {
    const classes = new Set(literal.split(/\s+/));
    return SIGNATURE_OF_BASE.every((c) => classes.has(c));
  });

  it("the ceiling is in the shared base, and not in a loose dialogue", () => {


    expect(base, `nenhuma string reúne ${SIGNATURE_OF_BASE.join(" + ")}`).toBeTruthy();
    const classes = new Set((base ?? "").split(/\s+/));
    expect(classes).toContain("max-h-[calc(100dvh-2rem)]");
    expect(classes).toContain("overflow-y-auto");
  });

  it("keeps the close button (X) on the base component", () => {
    expect(source).toMatch(/DialogPrimitive\.Close/);
    const close = literals.find((literal) => {
      const classes = new Set(literal.split(/\s+/));
      return classes.has("absolute") && classes.has("right-4") && classes.has("top-4");
    });
    expect(close, "o X do diálogo base perdeu a âncora no canto").toBeTruthy();
  });
});

describe("DialogTitle base breaks long identifier", () => {
  const source = fs.readFileSync(BASE, "utf8");
  const literals = [...source.matchAll(/"([^"\n]*)"/g)].map((m) => m[1] ?? "");
  const titulo = literals.find((literal) => {
    const classes = new Set(literal.split(/\s+/));
    return classes.has("text-lg") && classes.has("font-semibold");
  });

  it("the title's BASE className uses overflow-wrap:anywhere", () => {
    expect(titulo, "nenhuma string reúne text-lg + font-semibold").toBeTruthy();
    expect(new Set((titulo ?? "").split(/\s+/))).toContain("[overflow-wrap:anywhere]");
  });
});

describe("the override per dialog is still valid (twMerge)", () => {
  it("`cn` merges with tailwind-merge — caller class prevails", () => {
    const codeCn = fs.readFileSync(cn, "utf8");
    expect(codeCn).toMatch(/twMerge/);
  });

  it("the repo even has dialogs with max-h itself (live overrides)", () => {


    const components = path.resolve(__dirname, "../../components");
    const output: string = execSync(
      `grep -rlE "max-h-\\[8[5-9]dvh\\]|max-h-\\[9[0-9]dvh\\]" ${components} --include="*.tsx" || true`,
      { encoding: "utf8" },
    );
    expect(output.trim()).not.toBe("");
    expect(output.trim().split("\n").length).toBeGreaterThanOrEqual(1);
  });
});

describe("modal animation respects different anchors", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");

  function bodyKeyframe(name: string): string {
    const i = css.indexOf(`@keyframes ${name}`);
    expect(i, `keyframe ${name} sumiu`).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf("}\n", css.indexOf("}", css.indexOf("to {", i))) + 1);
  }

  for (const name of ["ds-modal-entra", "ds-modal-sai"]) {
    it(`${name} reads the displacement of the variable, not the embedded number`, () => {
      const body = bodyKeyframe(name);
      expect(
        body,
        `${name} precisa ler --ds-modal-y: sem isso ele sobrescreve o ancoramento de quem abre fora do centro`,
      ).toMatch(/var\(--ds-modal-y/);
      expect(body).toMatch(/var\(--ds-modal-x/);

      expect(
        /translate:\s*-50%\s+-50%/.test(body),
        `${name} voltou a cravar "-50% -50%" — isso vence o translate de quem ancora diferente`,
      ).toBe(false);
    });
  }

  it("variable pattern keeps common dialog centered", () => {


    expect(bodyKeyframe("ds-modal-entra")).toMatch(/var\(--ds-modal-y,\s*-50%\)/);
  });
});

