import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const PANEL = "components/inbox/CRMSidePanel.tsx";
const LAYOUT = "components/inbox/InboxLayout.tsx";
const FOLDER_INBOX = "components/inbox";


const BREAKS_FORCADA = /(?:\bwrap-anywhere\b|\bbreak-words\b|\bbreak-all\b)/;

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), "utf8");
}

function tsxOf(dir: string): string[] {
  const output: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) output.push(...tsxOf(path));
    else if (/\.tsx$/.test(name)) output.push(path);
  }
  return output;
}


function classNames(): Array<{ arquivo: string; linha: number; classe: string }> {
  const output: Array<{ arquivo: string; linha: number; classe: string }> = [];
  for (const file of tsxOf(FOLDER_INBOX)) {
    const text = readFileSync(file, "utf8");
    const re = /className=\{?\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      output.push({
        arquivo: file.replace(`${process.cwd()}/`, ""),
        linha: text.slice(0, m.index).split("\n").length,
        classe: m[2]!,
      });
    }
  }
  return output;
}

describe("inbox — long text does not push column (#1802)", () => {
  it("rule 1: every whitespace-pre-wrap in the inbox has a forced wrap next to it", () => {
    const withoutBreaks = classNames()
      .filter((c) => c.classe.includes("whitespace-pre-wrap"))
      .filter((c) => !BREAKS_FORCADA.test(c.classe));



    expect(
      withoutBreaks,
      `classe(s) com whitespace-pre-wrap SEM quebra forçada:\n${withoutBreaks
        .map((c) => `  ${c.arquivo}:${c.linha}  ${c.classe}`)
        .join("\n")}`,
    ).toEqual([]);
  });

  it("Rule 2: the fact that the Contact Memory breaks at any point, and does not return break-words", () => {
    const source = read(PANEL);
    const row = source.split("\n").find((l) => l.includes("f.headline"));
    expect(row, `não achei o bloco de fatos em ${PANEL}`).toBeDefined();

    const summary = row!.match(/<summary[^>]*>/)?.[0] ?? "";
    expect(summary, `o <summary> do fato precisa de wrap-anywhere: ${summary}`).toContain(
      "wrap-anywhere",
    );

    const paragraph = row!.match(/<p[^>]*>/)?.[0] ?? "";
    expect(paragraph, `o <p> do fato precisa de wrap-anywhere: ${paragraph}`).toContain(
      "wrap-anywhere",
    );


    expect(paragraph).not.toContain("break-words");
  });

  it("Rule 3: Columns that can leak into the page have min-w-0", () => {
    const source = read(LAYOUT);


    expect(source).toMatch(/h-full min-h-0 min-w-0 flex-col md:flex/);

    const column = source.split("\n").find((l) => l.includes("xl:block"));
    expect(column, "não achei a coluna do CRM no layout").toBeDefined();
    expect(column, "a coluna do CRM (a última do grid) precisa de min-w-0").toContain("min-w-0");
    expect(column).toContain("hidden");
  });
});
