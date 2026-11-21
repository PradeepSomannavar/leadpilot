import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR_MIGRACOES = join(process.cwd(), "supabase", "migrations");
const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const NOME = "fn_lgpd_redigir_secoes_de_modulo";
const MARCA = `create or replace function public.${NOME}()`;

/** A definição que o Postgres deixa de pé: a ÚLTIMA do texto (`create or replace`). */
function ultimaDefinicao(texto: string): string {
  const inicio = texto.lastIndexOf(MARCA);
  if (inicio < 0) return "";
  const fim = texto.indexOf("create or replace function", inicio + MARCA.length);
  return texto.slice(inicio, fim < 0 ? texto.length : fim);
}

const arquivos = readdirSync(DIR_MIGRACOES)
  .filter((f) => f.endsWith(".sql"))
  .sort();

function ler(nome: string): string {
  return readFileSync(join(DIR_MIGRACOES, nome), "utf8");
}

/** Toda migration, em ordem, que redefine a função — a última é a que vale. */
const queRedefinem = arquivos.filter((f) => ler(f).includes(MARCA));

const ultimaNaCadeia =
  queRedefinem.length > 0 ? ultimaDefinicao(ler(queRedefinem[queRedefinem.length - 1]!)) : "";
const ultimaNoBaseline = ultimaDefinicao(BASELINE);

/** A cláusula CORRETA: o rótulo só entra onde já havia valor. */
const PRESERVA_NULO = "case when %1$I is null then null else %2$L end', c, v_rotulo";
/** A cláusula DEFeituosa: rótulo em toda linha alcançada, nula inclusive. */
const INVENTA_DADO = "format('%I = %L', c, v_rotulo)";

describe("o rótulo da seção de LGPD preserva o nulo (issue #2656)", () => {
  it("a sonda está viva — a função existe nas duas origens e a cadeia tem histórico", () => {
    expect(queRedefinem.length, "nenhuma migration redefine a função — o parser mudou?").toBeGreaterThan(1);
    expect(ultimaNoBaseline, "a última definição da função sumiu do baseline").not.toBe("");
    expect(ultimaNaCadeia, "nenhuma migration redefine a função").not.toBe("");
    // As duas migrations que hoje a definem continuam lá: apagá-las seria reescrever história.
    expect(queRedefinem.some((f) => f.includes("_0485_"))).toBe(true);
    expect(queRedefinem.some((f) => f.includes("_0619_"))).toBe(true);
  });

  it("NA CADEIA: a última definição monta o set preservando o nulo, e não grava rótulo às cegas", () => {
    expect(ultimaNaCadeia, "a última definição da cadeia não preserva o nulo do colunas_rotulo").toContain(
      PRESERVA_NULO,
    );
    expect(ultimaNaCadeia, "a última definição da cadeia ainda grava o rótulo sobre a coluna nula").not.toContain(
      INVENTA_DADO,
    );
  });

  it("NO BASELINE: a última definição monta o set preservando o nulo, e não grava rótulo às cegas", () => {
    expect(ultimaNoBaseline, "a última definição do baseline não preserva o nulo do colunas_rotulo").toContain(
      PRESERVA_NULO,
    );
    expect(ultimaNoBaseline, "a última definição do baseline ainda grava o rótulo sobre a coluna nula").not.toContain(
      INVENTA_DADO,
    );
  });

  it("o conserto é FORWARD-FIX: sai em migration posterior às já aplicadas", () => {
    const ultima = queRedefinem[queRedefinem.length - 1]!;
    expect(ultima, "o conserto reescreveu uma migration já aplicada em vez de abrir uma nova").not.toMatch(
      /_(0485|0619)_/,
    );
    expect(ultimaNaCadeia, "a migration do conserto não carrega a cláusula nova").toContain(PRESERVA_NULO);
  });

  it("a 0619 continua com o corpo antigo — a história não foi reescrita", () => {
    const aplicada = queRedefinem.find((f) => f.includes("_0619_"));
    expect(aplicada, "a migration 0619 sumiu da árvore").toBeTruthy();
    expect(ler(aplicada!), "a 0619 foi editada — migration aplicada é intocável").toContain(INVENTA_DADO);
  });

  it("o rótulo continua sendo o único valor possível para a coluna PREENCHIDA", () => {
    const NOVO_ROTOR = "public.fn_lgpd_rotulo_anonimizado(new.id)";
    for (const origem of [ultimaNaCadeia, ultimaNoBaseline]) {
      expect(origem).toContain(NOVO_ROTOR);
      expect(origem).toContain("'^Cliente Anonimizado #[0-9a-f]{8}$'");
      expect(
        origem,
        "a última definição voltou a derivar o rótulo do id — o defeito do #2342",
      ).not.toContain("substring(new.id::text from 1 for 8)");
    }
    // A 0485 e a 0619 seguem com a fórmula antiga: a história não foi reescrita.
    const antiga = queRedefinem.find((f) => f.includes("_0619_"));
    expect(ler(antiga!), "a 0619 deixou de ter a fórmula de antes").toContain(
      "substring(new.id::text from 1 for 8)",
    );
  });
});
