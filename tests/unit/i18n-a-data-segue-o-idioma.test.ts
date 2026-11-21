import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { localeDeData, tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMAS } from "@/lib/i18n/idiomas";

const RAIZ = join(__dirname, "..", "..");
const AREAS = ["app", "components", "lib", "hooks", "workers"];
const IGNORADAS = new Set(["node_modules"]);

const A_CAMADA_DE_DATA = new Set([
  "lib/i18n/datas.ts",
  "hooks/i18n/useLocaleDeData.ts",
]);

const FORA_DE_INTERFACE: Record<string, string> = {
  "app/api/v1/admin/dashboard/kpis/route.ts":
    "monta o texto do aviso no momento em que ele nasce — é conteúdo gravado, não interface",

  "lib/email/templates/invite.ts": "e-mail: renderizado fora do React; quem recebe convite ainda não tem conta",
  "lib/lgpd/email-delivery.ts": "e-mail de LGPD: mesma fronteira do convite",
  "lib/lgpd/sla-alarm.ts": "alarme por e-mail: mesma fronteira",
  "lib/lgpd/avisos-do-artigo-12.ts":
    "e-mail do art. 12.º: mesma fronteira — a data segue o país do titular (BR/PT), não a interface",

  "lib/lgpd/pdf-renderer.tsx": "documento legal brasileiro: a data acompanha a lei, não a interface",
};

function arquivos(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORADAS.has(e.name) || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) arquivos(p, acc);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) acc.push(p);
  }
  return acc;
}

function varrer(padrao: RegExp): string[] {
  const achados: string[] = [];
  for (const area of AREAS) {
    for (const arq of arquivos(join(RAIZ, area))) {
      const rel = relative(RAIZ, arq).split(sep).join("/");
      if (A_CAMADA_DE_DATA.has(rel) || rel in FORA_DE_INTERFACE) continue;
      const linhas = readFileSync(arq, "utf8").split("\n");
      linhas.forEach((linha, i) => {
        // O comentário explica; quem formata é o código.
        if (/^\s*(\/\/|\*|\/\*)/.test(linha)) return;
        if (padrao.test(linha)) achados.push(`${rel}:${i + 1} → ${linha.trim().slice(0, 90)}`);
      });
    }
  }
  return achados;
}

/** O receptor da chamada é uma DATA? Decide pelo que está à esquerda do ponto. */
function receptorEhData(alvo: ts.Expression, fonte: ts.SourceFile): boolean {
  if (ts.isNewExpression(alvo) && alvo.expression.getText(fonte) === "Date") return true;
  const texto = alvo.getText(fonte);
  return /\bnew Date\b/.test(texto) || /(^|\.)(data|date|dia|quando|[\w]*_at|[\w]*At)$/i.test(texto);
}

function varrerDatasNoAst(): string[] {
  const achados: string[] = [];
  for (const area of AREAS) {
    for (const arq of arquivos(join(RAIZ, area))) {
      const rel = relative(RAIZ, arq).split(sep).join("/");
      if (A_CAMADA_DE_DATA.has(rel) || rel in FORA_DE_INTERFACE) continue;
      const src = readFileSync(arq, "utf8");
      if (!src.includes('"pt-BR"') && !src.includes("'pt-BR'")) continue;
      const fonte = ts.createSourceFile(arq, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visita = (no: ts.Node): void => {
        if (ts.isStringLiteral(no) && no.text === "pt-BR") {
          // Sobe pelo ramo de um ternário: `idioma === "es" ? "es" : "pt-BR"`
          // também fixa o português para todo idioma que não seja o espanhol.
          let pai = no.parent;
          let filho: ts.Node = no;
          while (
            ts.isParenthesizedExpression(pai) ||
            (ts.isConditionalExpression(pai) && pai.condition !== filho)
          ) {
            filho = pai;
            pai = pai.parent;
          }
          let ehData = false;
          if (ts.isNewExpression(pai) && /DateTimeFormat$/.test(pai.expression.getText(fonte))) {
            ehData = true;
          } else if (ts.isCallExpression(pai) && ts.isPropertyAccessExpression(pai.expression)) {
            const metodo = pai.expression.name.text;
            if (metodo === "toLocaleDateString" || metodo === "toLocaleTimeString") ehData = true;
            else if (metodo === "toLocaleString") ehData = receptorEhData(pai.expression.expression, fonte);
          }
          if (ehData) {
            const linha = fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1;
            achados.push(`${rel}:${linha} → ${src.split("\n")[linha - 1]?.trim().slice(0, 90)}`);
          }
        }
        ts.forEachChild(no, visita);
      };
      visita(fonte);
    }
  }
  return achados;
}

describe("a camada de data traduz de verdade", () => {
  it("cada idioma servido tem um Locale de data PRÓPRIO", () => {
    // Um mapa que devolvesse o mesmo objeto para todos passaria em qualquer
    // teste de "existe" — e a data sairia em português para todo mundo.
    const locais = IDIOMAS.map((i) => localeDeData(i));
    expect(new Set(locais).size, "dois idiomas compartilham o mesmo Locale de data").toBe(
      IDIOMAS.length,
    );
  });

  it("a data REALMENTE muda de idioma — não é só um objeto diferente", async () => {
    const { format } = await import("date-fns");
    const dia = new Date("2026-03-05T12:00:00Z");
    const saidas = IDIOMAS.map((i) => format(dia, "EEEE, MMMM d", { locale: localeDeData(i) }));
    expect(new Set(saidas).size, `os idiomas renderizaram a mesma data: ${saidas.join(" | ")}`).toBe(
      IDIOMAS.length,
    );
    // E o português continua o que era — a camada acrescenta idioma, não muda o
    // que quem já usava enxerga.
    expect(saidas[0]).toBe("Thursday, March 5");
  });

  it("a etiqueta BCP-47 é distinta por idioma", () => {
    const tags = IDIOMAS.map((i) => tagDeIdioma(i));
    expect(new Set(tags).size).toBe(IDIOMAS.length);
  });
});

describe("ninguém fixa o idioma da data fora da camada", () => {
  it("nenhuma tela importa o locale do date-fns direto", () => {
    const vazando = varrer(/from ["']date-fns\/locale["']/);
    expect(
      vazando,
      `${vazando.length} arquivo(s) importam o locale do date-fns direto. ` +
        "Use `useLocaleDeData()` no componente, ou receba o `Locale` por parâmetro " +
        "na função auxiliar — é assim que a data segue quem está lendo.",
    ).toEqual([]);
  });

  it('nenhuma DATA é formatada com "pt-BR" fixo', () => {
    const vazando = varrerDatasNoAst();
    expect(
      vazando,
      `${vazando.length} data(s) com o idioma fixo em "pt-BR". Use \`useTagDeIdioma()\`.`,
    ).toEqual([]);
  });
});
