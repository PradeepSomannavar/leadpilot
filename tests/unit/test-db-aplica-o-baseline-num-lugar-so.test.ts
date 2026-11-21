import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const SCRIPT = "scripts/test-db.sh";
const FUNCAO = "aplicar_baseline";
const TABELA_DA_CONTAGEM = "test_db.aplicacoes_do_baseline";

type Linha = { numero: number; texto: string };

/** Linhas de shell do script: sem comentário de linha inteira e sem corpo de heredoc. */
function linhasDeShell(fonte: string): Linha[] {
  const saida: Linha[] = [];
  let delimitador: string | null = null;
  fonte.split("\n").forEach((texto, i) => {
    if (delimitador !== null) {
      if (texto.trim() === delimitador) delimitador = null;
      return;
    }
    if (/^\s*#/.test(texto)) return;
    saida.push({ numero: i + 1, texto });
    const aberto = texto.match(/<<-?\s*['"]?(\w+)['"]?/)?.[1];
    if (aberto !== undefined && !/<<</.test(texto)) delimitador = aberto;
  });
  return saida;
}

const CITA_O_BASELINE = /\$\{?BASELINE\b|baseline\.sql/;

/** Formas que citam o arquivo sem entregá-lo a processo nenhum. */
function semFormasInertes(texto: string): string {
  return texto
    .replace(/\becho\s+"(?:[^"\\]|\\.)*"/g, 'echo ""')
    .replace(/^BASELINE="[^"]*"\s*$/, "")
    .replace(/\[\s+-f\s+"\$BASELINE"\s+\]/g, "")
    .replace(/^MEDIDOS=\(.*\)\s*$/, "");
}

const ALIMENTA_COM_ARQUIVO = /(^|[^<])<\s*[^<(\s]|\|\s*(psql\w*|docker\s+exec)\b/;

function corpoDaFuncao(linhas: string[]): { inicio: number; fim: number } {
  const inicio = linhas.findIndex((l) => new RegExp(`^${FUNCAO}\\(\\)\\s*\\{`).test(l));
  const fim = inicio < 0 ? -1 : linhas.findIndex((l, i) => i > inicio && /^\}\s*$/.test(l));
  return { inicio: inicio + 1, fim: fim + 1 };
}

describe("o test:db aplica o baseline num lugar só, e esse lugar conta as aplicações", () => {
  const fonte = readFileSync(join(RAIZ, SCRIPT), "utf8");
  const shell = linhasDeShell(fonte);
  const corpo = corpoDaFuncao(fonte.split("\n"));
  const dentroDaFuncao = (n: number) => n > corpo.inicio && n < corpo.fim;
  const descreve = (ls: Linha[]) =>
    ls.map((l) => `  ${SCRIPT}:${l.numero}: ${l.texto.trim()}`).join("\n");

  const pelaCitacao = shell.filter((l) => CITA_O_BASELINE.test(semFormasInertes(l.texto)));
  const pelaForma = shell.filter((l) => ALIMENTA_COM_ARQUIVO.test(l.texto));

  it(`existe a função ${FUNCAO}, e é ela que aplica o arquivo`, () => {
    expect(corpo.inicio, `${SCRIPT} não define mais ${FUNCAO}() { … }`).toBeGreaterThan(0);
    expect(corpo.fim, `${SCRIPT}: ${FUNCAO} sem o fecho '}' em coluna zero`).toBeGreaterThan(
      corpo.inicio,
    );
  });

  it("toda linha que cita o baseline e o entrega a um processo está dentro da função, e é uma só", () => {
    const unica = pelaCitacao.length === 1 ? pelaCitacao[0] : undefined;
    expect(
      unica !== undefined && dentroDaFuncao(unica.numero),
      `o baseline tem de ser aplicado num lugar só, dentro de ${FUNCAO} (linhas ${corpo.inicio}-${corpo.fim}), ` +
        `porque é ela que grava a contagem que o invariante lê. Achei ${pelaCitacao.length}:\n${descreve(pelaCitacao)}\n` +
        "Se uma dessas linhas cita o arquivo sem aplicá-lo, declare a forma em semFormasInertes, com o motivo.",
    ).toBe(true);
  });

  it("toda linha que alimenta um processo com arquivo é essa mesma linha", () => {
    expect(
      pelaForma.map((l) => l.numero),
      `só ${FUNCAO} pode alimentar psql com arquivo; outra entrada por '<' ou pipe é uma aplicação ` +
        `que não conta. Achei:\n${descreve(pelaForma)}`,
    ).toEqual(pelaCitacao.map((l) => l.numero));
  });

  it("esse lugar grava a contagem depois de aplicar, e um invariante a lê", () => {
    const aplica = pelaCitacao[0]?.numero ?? corpo.fim;
    const corpoTexto = fonte
      .split("\n")
      .slice(aplica, corpo.fim - 1)
      .join("\n");
    expect(
      corpoTexto,
      `${FUNCAO} deixou de gravar uma linha em ${TABELA_DA_CONTAGEM} DEPOIS de aplicar o arquivo`,
    ).toMatch(new RegExp(`insert into ${TABELA_DA_CONTAGEM.replace(".", "\\.")}\\b`));

    const leitores = readdirSync(join(RAIZ, "tests/invariants"))
      .filter((f) => f.endsWith(".test.ts"))
      .filter((f) =>
        readFileSync(join(RAIZ, "tests/invariants", f), "utf8").includes(TABELA_DA_CONTAGEM),
      );
    expect(
      leitores.length,
      `nenhum invariante lê ${TABELA_DA_CONTAGEM}: a contagem é gravada e ninguém a confere`,
    ).toBeGreaterThan(0);
  });
});
