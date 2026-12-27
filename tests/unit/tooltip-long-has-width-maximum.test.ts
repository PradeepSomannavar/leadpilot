import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const FOLDERS = ["app", "components"];
const LIMIT = 80;
const TOOLTIP_UI = "components/ui/tooltip.tsx";

function files(dir: string): string[] {
  const output: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) output.push(...files(path));
    else if (/\.tsx$/.test(name)) output.push(path);
  }
  return output;
}


function blocks(source: string): Array<{ abertura: string; corpo: string }> {
  const achados: Array<{ abertura: string; corpo: string }> = [];
  const re = /<TooltipContent([^>]*)>([\s\S]*?)<\/TooltipContent>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) achados.push({ abertura: m[1]!, corpo: m[2]! });
  return achados;
}

function textLiteral(body: string): string {
  const ofT = [...body.matchAll(/\bt\(\s*["'`]([^"'`]+)["'`]/g)].map((x) => x[1]!).join(" ");
  const out = body.replace(/\{[\s\S]*?\}/g, " ").replace(/\s+/g, " ").trim();
  return `${ofT} ${out}`.trim();
}

function classBase(): string {
  const source = readFileSync(join(ROOT, TOOLTIP_UI), "utf-8").replace(/\/\/[^\n]*/g, " ");
  const block = source.match(/className=\{cn\(([\s\S]*?)\)\}/);
  if (!block) throw new Error(`não achei o className={cn(…)} em ${TOOLTIP_UI}`);
  return [...block[1]!.matchAll(/"([^"]*)"/g)].map((m) => m[1]!).join(" ");
}

const TOOLTIPS = files(join(ROOT, "app"))
  .concat(...FOLDERS.slice(1).map((p) => files(join(ROOT, p))))
  .flatMap((path) =>
    blocks(readFileSync(path, "utf-8")).map((b) => ({
      arquivo: path.slice(ROOT.length + 1),
      ...b,
      texto: textLiteral(b.corpo),
    })),
  );

describe("tooltip with long sentence declares maximum width", () => {
  it("scan finds tooltips (liveliness control)", () => {


    expect(TOOLTIPS.length).toBeGreaterThanOrEqual(3);
  });

  it(`every tooltip with more than ${LIMIT} characters of literal text has max-w`, () => {
    const withoutWidth = TOOLTIPS.filter(
      (x) => x.texto.length > LIMIT && !/\bmax-w-/.test(x.abertura),
    ).map((x) => `${x.arquivo}: ${x.texto.length} caracteres`);
    expect(withoutWidth).toEqual([]);
  });

  it("the TooltipContent base class has maximum width (this is what covers the text outside the code)", () => {
    const base = classBase();


    expect(base).toMatch(/\bmax-w-/);


    expect(base).toMatch(/\bbreak-words\b/);
  });
});
