import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const BASELINE = fs.readFileSync(path.join(RAIZ, "supabase/baseline.sql"), "utf8");
const COLETOR = fs.readFileSync(path.join(RAIZ, "lib/lgpd/export-collector.ts"), "utf8");

/** Corpos de função cujo NOME anuncia limpeza de dado pessoal — redigir OU apagar.
 *  No dump vêm com identificador entre aspas. */
function corposDeLimpeza(): string[] {
  const corpos: string[] = [];
  const abre =
    /create or replace function\s+"?public"?\.\s*"?([a-z_]*(?:redact|redigir|anonimiz|apagar)[a-z_]*)"?/gi;
  for (const m of BASELINE.matchAll(abre)) {
    const inicio = m.index ?? 0;
    // O corpo termina no primeiro `$$;` depois da abertura. Os dumps deste repo
    // usam `$$` e `$pub$`; ambos fecham com `$;`.
    const fim = BASELINE.indexOf("$;", inicio);
    corpos.push(BASELINE.slice(inicio, fim === -1 ? BASELINE.length : fim));
  }
  return corpos;
}

/** Tabelas que a limpeza alcança: `update <t> set` (redige) ou `delete from <t>` (apaga). */
function tabelasDeLimpeza(): string[] {
  const alvos = new Set<string>();
  for (const corpo of corposDeLimpeza()) {
    for (const m of corpo.matchAll(
      /\b(?:update\s+(?:"?public"?\.)?"?([a-z_]+)"?\s+set|delete\s+from\s+(?:"?public"?\.)?"?([a-z_]+)"?)/gi,
    )) {
      const t = m[1] ?? m[2];
      if (t !== undefined) alvos.add(t);
    }
  }
  return [...alvos].sort();
}

function tabelasExportadas(): string[] {
  return [...COLETOR.matchAll(/\.from\("([a-z_]+)"\)/g)]
    .map((m) => m[1])
    .filter((t): t is string => t !== undefined)
    .sort();
}

function colunasZeradasNaAnonimizacao(): string[] {
  const colunas = new Set<string>();
  const abre = /create or replace function\s+"?public"?\.\s*"?([a-z_]*anonimiz[a-z_]*)"?/gi;
  for (const m of BASELINE.matchAll(abre)) {
    const inicio = m.index ?? 0;
    const fim = BASELINE.indexOf("$;", inicio);
    const corpo = BASELINE.slice(inicio, fim === -1 ? BASELINE.length : fim);
    for (const a of corpo.matchAll(/\bnew\.([a-z_]+)\s*:=/gi)) if (a[1]) colunas.add(a[1]);
  }
  return [...colunas].sort();
}

function colunasDoContatoExportadas(): Set<string> {
  const colunas = new Set<string>();
  for (const m of COLETOR.matchAll(/\.from\("contacts"\)\s*\.select\(\s*"([^"]+)"/g)) {
    for (const c of (m[1] ?? "").split(",")) colunas.add(c.trim());
  }
  return colunas;
}

describe("LGPD: o export alcança tudo que a redação alcança", () => {
  it("CONTROLE: as duas varreduras acham tabela (senão o teste passa medindo o vazio)", () => {
    expect(tabelasDeLimpeza().length).toBeGreaterThan(3);
    expect(tabelasExportadas().length).toBeGreaterThan(3);
    expect(tabelasDeLimpeza()).toContain("conversation_drafts");
    expect(tabelasDeLimpeza()).toContain("contact_field_proposals");
  });

  it("CONTROLE: a varredura da redação enxerga a tabela que o trigger 0184 acrescentou", () => {
    expect(tabelasDeLimpeza()).toContain("calendar_appointments");
  });

  it("toda tabela que a anonimização limpa é visitada pelo export", () => {
    const exportadas = new Set(tabelasExportadas());
    const faltando = tabelasDeLimpeza().filter((t) => !exportadas.has(t));
    expect(
      faltando,
      "Estas tabelas são limpas quando o titular pede anonimização (redigidas ou " +
        "APAGADAS) e NÃO são coletadas quando ele pede acesso (Art. 18 II). O que " +
        "se apaga a pedido " +
        "dele é o que se entrega a pedido dele — acrescente o bloco em " +
        "`lib/lgpd/export-collector.ts`, espelhando o de `crm_lead_activities`:\n" +
        faltando.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("toda coluna do contato que a anonimização zera é lida pelo export", () => {
    const zeradas = colunasZeradasNaAnonimizacao();
    // CONTROLE: a sonda enxerga a coluna que motivou o caso (0206) — senão o
    // conjunto vazio deixaria a asserção abaixo verde.
    expect(zeradas).toContain("custom_fields");
    const exportadas = colunasDoContatoExportadas();
    expect(zeradas.filter((c) => !exportadas.has(c))).toEqual([]);
  });
});
