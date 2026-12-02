import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { localeDeData, tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMAS } from "@/lib/i18n/idiomas";

const ROOT = join(__dirname, "..", "..");
const AREAS = ["app", "components", "lib", "hooks", "workers"];
const IGNORED = new Set(["node_modules"]);

const LAYER_OF_DATA = new Set([
  "lib/i18n/datas.ts",
  "hooks/i18n/useLocaleDeData.ts",
]);

const OUT_OF_INTERFACE: Record<string, string> = {
  "app/api/v1/admin/dashboard/kpis/route.ts":
    "monta o texto do aviso no momento em que ele nasce — é conteúdo gravado, não interface",

  "lib/email/templates/invite.ts": "e-mail: renderizado fora do React; quem recebe convite ainda não tem conta",
  "lib/lgpd/email-delivery.ts": "e-mail de LGPD: mesma fronteira do convite",
  "lib/lgpd/sla-alarm.ts": "alarme por e-mail: mesma fronteira",
  "lib/lgpd/avisos-do-artigo-12.ts":
    "e-mail do art. 12.º: mesma fronteira — a data segue o país do titular (BR/PT), não a interface",

  "lib/lgpd/pdf-renderer.tsx": "documento legal brasileiro: a data acompanha a lei, não a interface",
};

function files(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED.has(e.name) || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, acc);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) acc.push(p);
  }
  return acc;
}

function scan(pattern: RegExp): string[] {
  const achados: string[] = [];
  for (const area of AREAS) {
    for (const arq of files(join(ROOT, area))) {
      const rel = relative(ROOT, arq).split(sep).join("/");
      if (LAYER_OF_DATA.has(rel) || rel in OUT_OF_INTERFACE) continue;
      const rows = readFileSync(arq, "utf8").split("\n");
      rows.forEach((row, i) => {

        if (/^\s*(\/\/|\*|\/\*)/.test(row)) return;
        if (pattern.test(row)) achados.push(`${rel}:${i + 1} → ${row.trim().slice(0, 90)}`);
      });
    }
  }
  return achados;
}


function receptorIsData(target: ts.Expression, source: ts.SourceFile): boolean {
  if (ts.isNewExpression(target) && target.expression.getText(source) === "Date") return true;
  const text = target.getText(source);
  return /\bnew Date\b/.test(text) || /(^|\.)(data|date|dia|quando|[\w]*_at|[\w]*At)$/i.test(text);
}

function scanDatesInAst(): string[] {
  const achados: string[] = [];
  for (const area of AREAS) {
    for (const arq of files(join(ROOT, area))) {
      const rel = relative(ROOT, arq).split(sep).join("/");
      if (LAYER_OF_DATA.has(rel) || rel in OUT_OF_INTERFACE) continue;
      const src = readFileSync(arq, "utf8");
      if (!src.includes('"pt-BR"') && !src.includes("'pt-BR'")) continue;
      const source = ts.createSourceFile(arq, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (inValue: ts.Node): void => {
        if (ts.isStringLiteral(inValue) && inValue.text === "pt-BR") {


          let pai = inValue.parent;
          let child: ts.Node = inValue;
          while (
            ts.isParenthesizedExpression(pai) ||
            (ts.isConditionalExpression(pai) && pai.condition !== child)
          ) {
            child = pai;
            pai = pai.parent;
          }
          let isData = false;
          if (ts.isNewExpression(pai) && /DateTimeFormat$/.test(pai.expression.getText(source))) {
            isData = true;
          } else if (ts.isCallExpression(pai) && ts.isPropertyAccessExpression(pai.expression)) {
            const metodo = pai.expression.name.text;
            if (metodo === "toLocaleDateString" || metodo === "toLocaleTimeString") isData = true;
            else if (metodo === "toLocaleString") isData = receptorIsData(pai.expression.expression, source);
          }
          if (isData) {
            const row = source.getLineAndCharacterOfPosition(inValue.getStart()).line + 1;
            achados.push(`${rel}:${row} → ${src.split("\n")[row - 1]?.trim().slice(0, 90)}`);
          }
        }
        ts.forEachChild(inValue, visit);
      };
      visit(source);
    }
  }
  return achados;
}

describe("the date layer actually translates", () => {
  it("each language served has its OWN date Locale", () => {


    const locais = IDIOMAS.map((i) => localeDeData(i));
    expect(new Set(locais).size, "dois idiomas compartilham o mesmo Locale de data").toBe(
      IDIOMAS.length,
    );
  });

  it("the date REALLY changes languages — it's not just a different object", async () => {
    const { format } = await import("date-fns");
    const day = new Date("2026-03-05T12:00:00Z");
    const exits = IDIOMAS.map((i) => format(day, "EEEE, MMMM d", { locale: localeDeData(i) }));
    expect(new Set(exits).size, `os idiomas renderizaram a mesma data: ${exits.join(" | ")}`).toBe(
      IDIOMAS.length,
    );


    expect(exits[0]).toBe("Thursday, March 5");
  });

  it("the BCP-47 label is distinct by language", () => {
    const tags = IDIOMAS.map((i) => tagDeIdioma(i));
    expect(new Set(tags).size).toBe(IDIOMAS.length);
  });
});

describe("no one fixes the date language outside the layer", () => {
  it("no screen imports the locale of date-fns directly", () => {
    const vazando = scan(/from ["']date-fns\/locale["']/);
    expect(
      vazando,
      `${vazando.length} arquivo(s) importam o locale do date-fns direto. ` +
        "Use `useLocaleDeData()` no componente, ou receba o `Locale` por parâmetro " +
        "na função auxiliar — é assim que a data segue quem está lendo.",
    ).toEqual([]);
  });

  it('no DATE is formatted with fixed "pt-BR"', () => {
    const vazando = scanDatesInAst();
    expect(
      vazando,
      `${vazando.length} data(s) com o idioma fixo em "pt-BR". Use \`useTagDeIdioma()\`.`,
    ).toEqual([]);
  });
});
