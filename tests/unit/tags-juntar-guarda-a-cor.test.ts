import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const MIGRATION =
  "supabase/migrations/20261018120002_0677_renomear_que_junta_guarda_a_cor_e_avisa.sql";

/** A ÚLTIMA definição da função — é a que o Postgres deixa de pé. */
function ultimaDefinicao(texto: string, fn: string): string {
  const marca = `create or replace function public.${fn}(`;
  let achado = -1;
  for (let i = texto.indexOf(marca); i !== -1; i = texto.indexOf(marca, i + 1)) achado = i;
  if (achado === -1) return "";
  const abertura = /\$([a-z_]*)\$/i.exec(texto.slice(achado, achado + 600));
  if (!abertura) return "";
  const delimitador = abertura[0];
  const fimReal = texto.indexOf(delimitador, achado + abertura.index + delimitador.length);
  if (fimReal === -1) return "";
  return texto
    .slice(achado, fimReal + delimitador.length)
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
}

/** O desempate exato que a correção introduz — metadado, antes da ordem. */
const DESEMPATE =
  /order by lower\(x\.chave\),\s*\(\(x\.valor ->> 'cor'\) is not null or \(x\.valor ->> 'descricao'\) is not null\) desc,\s*x\.ord/;

describe("renomear que junta: o desempate e o aviso estão nos DOIS artefatos", () => {
  const migration = readFileSync(join(RAIZ, MIGRATION), "utf8");
  const baseline = readFileSync(join(RAIZ, "supabase/baseline.sql"), "utf8");

  it("a migration existe e se descreve no próprio arquivo (não no MANIFEST)", () => {
    expect(migration).toMatch(/^-- manifest: .+/m);
  });

  it("a migration redefine a função na assinatura de CINCO argumentos e reafirma os privilégios", () => {
    expect(migration).toMatch(
      /create or replace function public\.fn_vocabulario_de_tags_operar\(\s*p_org uuid,/,
    );
    // Sem as duas linhas, o EXECUTE que o Postgres dá a PUBLIC na criação fica
    // de pé — alcançável pela anon key, que vai para o browser.
    expect(migration).toMatch(
      /revoke execute on function public\.fn_vocabulario_de_tags_operar\(uuid, text, text, text, text\) from public, anon;/,
    );
    expect(migration).toMatch(
      /grant\s+execute on function public\.fn_vocabulario_de_tags_operar\(uuid, text, text, text, text\) to authenticated, service_role;/,
    );
    // Nenhum grant devolve anon.
    expect(migration).not.toMatch(
      /grant\s+execute\s+on\s+function[\s\S]{0,120}?\bto\b[^;]*\banon\b/,
    );
  });

  it("⭐ a ÚLTIMA definição da migration desempata pelo metadado, antes da ordem", () => {
    const corpo = ultimaDefinicao(migration, "fn_vocabulario_de_tags_operar");
    // Sem o corpo extraído, as asserções abaixo passariam por vacuidade.
    expect(corpo.length).toBeGreaterThan(1000);
    expect(corpo).toMatch(DESEMPATE);
    // E o desempate velho, SOZINHO, não pode sobrar: é ele que fazia a cor
    // sumir conforme a posição da entrada na lista.
    expect(corpo).not.toMatch(/order by lower\(x\.chave\), x\.ord/);
    // O marcador de junção entra no retorno da MESMA função.
    expect(corpo).toMatch(/'juntou', v_juntou/);
  });

  it("⭐ o apêndice do baseline carrega a MESMA correção — é o que o self-host aplica", () => {
    const corpo = ultimaDefinicao(baseline, "fn_vocabulario_de_tags_operar");
    expect(corpo.length).toBeGreaterThan(1000);
    expect(corpo).toMatch(DESEMPATE);
    expect(corpo).not.toMatch(/order by lower\(x\.chave\), x\.ord/);
    expect(corpo).toMatch(/'juntou', v_juntou/);
  });

  it("⭐ a última definição mantém a anulação POR CHAVE da 0673 — excluir uma não apaga as outras", () => {
    for (const texto of [migration, baseline]) {
      const corpo = ultimaDefinicao(texto, "fn_vocabulario_de_tags_operar");
      expect(corpo.length).toBeGreaterThan(1000);
      expect(corpo).not.toMatch(/when v_remover then null/);
      expect(corpo.match(/when v_remover and lower\(btrim\(/g)?.length).toBe(3);
    }
    // E no baseline o bloco desta vem DEPOIS do da 0673, que é a ordem da cadeia.
    expect(baseline.indexOf("-- ---- renomear que junta:")).toBeGreaterThan(
      baseline.indexOf("(migration 0673, issue #2895) ----"),
    );
    expect(baseline.indexOf("(migration 0673, issue #2895) ----")).toBeGreaterThan(-1);
  });

  it("o apêndice entra ANTES da VARREDURA anon — depois dela a cura não o alcança", () => {
    const apendice = migration.indexOf("-- ---- renomear que junta:");
    const varredura = baseline.search(/^-- ---- VARREDURA anon:/m);
    expect(apendice).toBeGreaterThan(-1);
    expect(varredura).toBeGreaterThan(-1);
    expect(baseline.indexOf("-- ---- renomear que junta:")).toBeLessThan(varredura);
  });
});
