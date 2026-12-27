import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCRIPT = "scripts/test-db.sh";
const FUNCTION = "aplicar_baseline";
const TABLE_OF_COUNT = "test_db.aplicacoes_do_baseline";

type Row = { numero: number; texto: string };


function rowsOfShell(source: string): Row[] {
  const output: Row[] = [];
  let delimitador: string | null = null;
  source.split("\n").forEach((text, i) => {
    if (delimitador !== null) {
      if (text.trim() === delimitador) delimitador = null;
      return;
    }
    if (/^\s*#/.test(text)) return;
    output.push({ numero: i + 1, texto: text });
    const open = text.match(/<<-?\s*['"]?(\w+)['"]?/)?.[1];
    if (open !== undefined && !/<<</.test(text)) delimitador = open;
  });
  return output;
}

const QUOTE_BASELINE = /\$\{?BASELINE\b|baseline\.sql/;


function withoutFormsInertes(text: string): string {
  return text
    .replace(/\becho\s+"(?:[^"\\]|\\.)*"/g, 'echo ""')
    .replace(/^BASELINE="[^"]*"\s*$/, "")
    .replace(/\[\s+-f\s+"\$BASELINE"\s+\]/g, "")
    .replace(/^MEDIDOS=\(.*\)\s*$/, "");
}

const FEEDS_WITH_FILE = /(^|[^<])<\s*[^<(\s]|\|\s*(psql\w*|docker\s+exec)\b/;

function bodyOfFunction(rows: string[]): { inicio: number; fim: number } {
  const start = rows.findIndex((l) => new RegExp(`^${FUNCTION}\\(\\)\\s*\\{`).test(l));
  const end = start < 0 ? -1 : rows.findIndex((l, i) => i > start && /^\}\s*$/.test(l));
  return { inicio: start + 1, fim: end + 1 };
}

describe("test:db applies the baseline in one place, and that place counts the applications", () => {
  const source = readFileSync(join(ROOT, SCRIPT), "utf8");
  const shell = rowsOfShell(source);
  const body = bodyOfFunction(source.split("\n"));
  const insideOfFunction = (n: number) => n > body.inicio && n < body.fim;
  const describes = (ls: Row[]) =>
    ls.map((l) => `  ${SCRIPT}:${l.numero}: ${l.texto.trim()}`).join("\n");

  const byCitation = shell.filter((l) => QUOTE_BASELINE.test(withoutFormsInertes(l.texto)));
  const byShape = shell.filter((l) => FEEDS_WITH_FILE.test(l.texto));

  it(`there is the ${FUNCTION} function, and it is what applies the file`, () => {
    expect(body.inicio, `${SCRIPT} não define mais ${FUNCTION}() { … }`).toBeGreaterThan(0);
    expect(body.fim, `${SCRIPT}: ${FUNCTION} sem o fecho '}' em coluna zero`).toBeGreaterThan(
      body.inicio,
    );
  });

  it("every line that mentions the baseline and delivers it to a process is within the function, and is a single", () => {
    const single = byCitation.length === 1 ? byCitation[0] : undefined;
    expect(
      single !== undefined && insideOfFunction(single.numero),
      `o baseline tem de ser aplicado num lugar só, dentro de ${FUNCTION} (linhas ${body.inicio}-${body.fim}), ` +
        `porque é ela que grava a contagem que o invariante lê. Achei ${byCitation.length}:\n${describes(byCitation)}\n` +
        "Se uma dessas linhas cita o arquivo sem aplicá-lo, declare a forma em semFormasInertes, com o motivo.",
    ).toBe(true);
  });

  it("every line that feeds a process with a file is this same line", () => {
    expect(
      byShape.map((l) => l.numero),
      `só ${FUNCTION} pode alimentar psql com arquivo; outra entrada por '<' ou pipe é uma aplicação ` +
        `que não conta. Achei:\n${describes(byShape)}`,
    ).toEqual(byCitation.map((l) => l.numero));
  });

  it("this place writes the count after applying, and an invariant reads it", () => {
    const applies = byCitation[0]?.numero ?? body.fim;
    const bodyText = source
      .split("\n")
      .slice(applies, body.fim - 1)
      .join("\n");
    expect(
      bodyText,
      `${FUNCTION} deixou de gravar uma linha em ${TABLE_OF_COUNT} DEPOIS de aplicar o arquivo`,
    ).toMatch(new RegExp(`insert into ${TABLE_OF_COUNT.replace(".", "\\.")}\\b`));

    const leitores = readdirSync(join(ROOT, "tests/invariants"))
      .filter((f) => f.endsWith(".test.ts"))
      .filter((f) =>
        readFileSync(join(ROOT, "tests/invariants", f), "utf8").includes(TABLE_OF_COUNT),
      );
    expect(
      leitores.length,
      `nenhum invariante lê ${TABLE_OF_COUNT}: a contagem é gravada e ninguém a confere`,
    ).toBeGreaterThan(0);
  });
});
