import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");

/** A superfície onde a `Agendamento` pode ser renderizada. */
const AREAS = ["components/agenda", "app/app/agenda", "app/app/settings/tenant/agenda"];

const USA_O_TIPO = /\bAgendamento\b/;

const CAMPOS_DO_OPERADOR = ["titulo", "tipo", "quemSeraAtendido", "local"];

function nomeDaChamada(no: ts.CallExpression): string {
  const alvo = no.expression;
  if (ts.isIdentifier(alvo)) return alvo.text;
  if (ts.isPropertyAccessExpression(alvo)) return alvo.name.text;
  return "";
}

interface Sitio {
  local: string;
  trecho: string;
}

function varrer(fontes: { rel: string; texto: string }[]): { sitios: Sitio[]; chamadas: number } {
  const sitios: Sitio[] = [];
  let chamadas = 0;

  for (const { rel, texto } of fontes) {
    const fonte = ts.createSourceFile(rel, texto, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visita = (no: ts.Node): void => {
      if (ts.isCallExpression(no) && ["t", "traduzir"].includes(nomeDaChamada(no))) {
        chamadas += 1;
        const arg = no.arguments[0];
        if (arg && !ts.isStringLiteral(arg) && !ts.isNoSubstitutionTemplateLiteral(arg)) {
          // Só o acesso a PROPRIEDADE conta: `t(tipoDoNo(x))` resolve
          // vocabulário nosso e não pode ser acusado.
          const lidos: string[] = [];
          const olha = (n: ts.Node): void => {
            if (ts.isPropertyAccessExpression(n) && CAMPOS_DO_OPERADOR.includes(n.name.text)) {
              lidos.push(n.name.text);
            }
            ts.forEachChild(n, olha);
          };
          olha(arg);
          if (lidos.length > 0) {
            const linha = fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1;
            sitios.push({
              local: `${rel}:${linha}`,
              trecho: no.getText(fonte).replace(/\s+/g, " ").slice(0, 100),
            });
          }
        }
      }
      ts.forEachChild(no, visita);
    };
    visita(fonte);
  }
  return { sitios, chamadas };
}

function fontesDaAgenda(): { rel: string; texto: string }[] {
  const saida = execFileSync("git", ["ls-files", ...AREAS], {
    cwd: RAIZ,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  return saida
    .split("\n")
    .filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p))
    .map((rel) => ({ rel, texto: readFileSync(join(RAIZ, rel.split("/").join(sep)), "utf8") }))
    .filter(({ texto }) => USA_O_TIPO.test(texto));
}

describe("a Agenda mostra o nome que o operador cadastrou", () => {
  const fontes = fontesDaAgenda();
  const { sitios, chamadas } = varrer(fontes);

  it("nenhum campo de texto do operador passa por t()", () => {
    expect(
      sitios.map((s) => `${s.local} → ${s.trecho}`),
      `${sitios.length} sítio(s) traduzem dado do operador: "Retorno" vira ` +
        '"Seguimiento" e a pessoa não acha na agenda dela o nome que cadastrou',
    ).toEqual([]);
  });

  it("a varredura enxergou a superfície da Agenda (não é sonda cega)", () => {
    expect(fontes.length, "nenhum arquivo da Agenda foi lido").toBeGreaterThan(4);
    expect(chamadas, "nenhuma chamada a t() foi visitada").toBeGreaterThan(50);
  });

  it("a varredura acusa o defeito quando ele existe (controle positivo)", () => {
    const comDefeito = `
      const a = <span>{t(agendamento.titulo)}</span>;
      const b = <span>{a.tipo ? t(a.tipo) : t("Agendamento")}</span>;
      const c = <span>{t("Agendamento")}</span>;
      const d = <span>{t(tipoDoNo(no.kind))}</span>;
    `;
    const achado = varrer([{ rel: "sintetico.tsx", texto: comDefeito }]);
    expect(achado.sitios.map((s) => s.local)).toEqual(["sintetico.tsx:2", "sintetico.tsx:3"]);
  });

  it("a Agenda continua traduzida — o par do «não faça X»", () => {
    const literais = fontes.reduce(
      (soma, { texto }) => soma + (texto.match(/(?<![\w$.])t\(\s*["'`]/g) ?? []).length,
      0,
    );
    expect(literais, "a Agenda perdeu as chamadas t() dos rótulos dela").toBeGreaterThan(30);
  });
});
