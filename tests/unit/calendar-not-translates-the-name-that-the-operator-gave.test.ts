import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");


const AREAS = ["components/calendar", "app/app/agenda", "app/app/settings/tenant/agenda"];

const USES_TYPE = /\bAppointment\b/;

const FIELDS_OF_OPERADOR = ["titulo", "tipo", "quemSeraAtendido", "local"];

function nameOfCall(inValue: ts.CallExpression): string {
  const target = inValue.expression;
  if (ts.isIdentifier(target)) return target.text;
  if (ts.isPropertyAccessExpression(target)) return target.name.text;
  return "";
}

interface Sitio {
  local: string;
  trecho: string;
}

function scan(sources: { rel: string; texto: string }[]): { sitios: Sitio[]; chamadas: number } {
  const sitios: Sitio[] = [];
  let calls = 0;

  for (const { rel, texto: text } of sources) {
    const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (inValue: ts.Node): void => {
      if (ts.isCallExpression(inValue) && ["t", "translate", "translateText"].includes(nameOfCall(inValue))) {
        calls += 1;
        const arg = inValue.arguments[0];
        if (arg && !ts.isStringLiteral(arg) && !ts.isNoSubstitutionTemplateLiteral(arg)) {


          const read: string[] = [];
          const looks = (n: ts.Node): void => {
            if (ts.isPropertyAccessExpression(n) && FIELDS_OF_OPERADOR.includes(n.name.text)) {
              read.push(n.name.text);
            }
            ts.forEachChild(n, looks);
          };
          looks(arg);
          if (read.length > 0) {
            const row = source.getLineAndCharacterOfPosition(inValue.getStart()).line + 1;
            sitios.push({
              local: `${rel}:${row}`,
              trecho: inValue.getText(source).replace(/\s+/g, " ").slice(0, 100),
            });
          }
        }
      }
      ts.forEachChild(inValue, visit);
    };
    visit(source);
  }
  return { sitios, chamadas: calls };
}

function sourcesOfCalendar(): { rel: string; texto: string }[] {
  const output = execFileSync("git", ["ls-files", ...AREAS], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  return output
    .split("\n")
    .filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p))
    .map((rel) => ({ rel, texto: readFileSync(join(ROOT, rel.split("/").join(sep)), "utf8") }))
    .filter(({ texto: text }) => USES_TYPE.test(text));
}

describe("the Agenda shows the name that the operator registered", () => {
  const sources = sourcesOfCalendar();
  const { sitios, chamadas: calls } = scan(sources);

  it("no operator text field passes through t()", () => {
    expect(
      sitios.map((s) => `${s.local} → ${s.trecho}`),
      `${sitios.length} sítio(s) traduzem dado do operador: "Retorno" vira ` +
        '"Seguimiento" e a pessoa não acha na agenda dela o nome que cadastrou',
    ).toEqual([]);
  });

  it("the scan saw the surface of the Agenda (it is not a blind probe)", () => {
    expect(sources.length, "nenhum arquivo da Agenda foi lido").toBeGreaterThan(4);
    expect(calls, "nenhuma chamada a t() foi visitada").toBeGreaterThan(50);
  });

  it("the scan detects the defect when it exists (positive control)", () => {
    const withDefect = `
      const a = <span>{t(agendamento.titulo)}</span>;
      const b = <span>{a.tipo ? t(a.tipo) : t("Agendamento")}</span>;
      const c = <span>{t("Agendamento")}</span>;
      const d = <span>{t(tipoDoNo(no.kind))}</span>;
    `;
    const find = scan([{ rel: "sintetico.tsx", texto: withDefect }]);
    expect(find.sitios.map((s) => s.local)).toEqual(["sintetico.tsx:2", "sintetico.tsx:3"]);
  });

  it("the Agenda continues to be translated — the “don’t do X” pair", () => {
    const literals = sources.reduce(
      (sum, { texto: text }) => sum + (text.match(/(?<![\w$.])t\(\s*["'`]/g) ?? []).length,
      0,
    );
    expect(literals, "a Agenda perdeu as chamadas t() dos rótulos dela").toBeGreaterThan(30);
  });
});
