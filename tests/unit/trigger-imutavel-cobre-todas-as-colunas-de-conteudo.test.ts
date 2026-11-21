import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

/** Colunas de ESTADO da tabela — é o que a trava NÃO protege. */
const COLUNAS_DE_ESTADO = new Set([
  "id",
  "status",
  "published_at",
  "superseded_at",
  "created_at",
  "created_by",
  "provisioning_origin",
]);

function colunasDaTabela(sql: string): Set<string> {
  const colunas = new Set<string>();

  // Bloco `create table ... ai_agent_versions ( ... );`
  const bloco = /CREATE TABLE IF NOT EXISTS "public"\."ai_agent_versions" \((.*?)\)\s*;/s.exec(sql);
  if (bloco === null) throw new Error("create table de ai_agent_versions não encontrado");
  for (const match of (bloco[1] as string).matchAll(/^\s+"(\w+)"\s+"?\w+/gm)) {
    colunas.add(match[1] as string);
  }

  for (const m of sql.matchAll(/alter table\s+(\w+(?:\.\w+)?)\s*([\s\S]*?);/g)) {
    const tabela = (m[1] as string).split(".").pop() as string;
    if (tabela !== "ai_agent_versions") continue;
    for (const add of (m[2] as string).matchAll(/add column if not exists (\w+)/g)) {
      colunas.add(add[1] as string);
    }
  }

  return colunas;
}

/** As colunas de CONTEÚDO = todas menos as de estado. */
function colunasDeConteudo(sql: string): string[] {
  return [...colunasDaTabela(sql)].filter((c) => !COLUNAS_DE_ESTADO.has(c)).sort();
}

function colunasProtegidasPelaTrigger(sql: string): string[] {
  const definicoes = [
    ...sql.matchAll(/create or replace function fn_ai_agent_version_content_immutable[\s\S]*?as \$fn\$(.*?)\$fn\$;/gs),
  ];
  if (definicoes.length === 0) {
    throw new Error("fn_ai_agent_version_content_immutable não definida no baseline");
  }
  const ultima = definicoes[definicoes.length - 1]?.[0] as string;
  return [...ultima.matchAll(/new\.(\w+)\s+is distinct from old\.\1/g)]
    .map((m) => m[1] as string)
    .sort();
}

describe("trigger de imutabilidade × colunas de conteúdo de ai_agent_versions", () => {
  const sql = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

  it("o instrumento acha o que precisa (guarda de vacuidade)", () => {
    const conteudo = colunasDeConteudo(sql);
    expect(conteudo.length).toBeGreaterThan(20);
    expect(conteudo).toContain("proposal_ai_draft_enabled");
    expect(conteudo).toContain("inbound_debounce_ms");
    // Skills por agente (9107): a coluna nova tem de entrar no conjunto lido do schema.
    expect(conteudo).toContain("skill_names");
  });

  it("nova coluna de conteúdo sem a trigger cai (controle de DELETE)", () => {
    const conteudo = colunasDeConteudo(sql);
    const protegidas = new Set(colunasProtegidasPelaTrigger(sql));
    const fora = conteudo.filter((c) => !protegidas.has(c));
    expect(fora, "colunas de conteúdo ausentes da trigger").toEqual([]);
  });

  it("as duas colunas do relato são protegidas pela ÚLTIMA definição", () => {
    const protegidas = colunasProtegidasPelaTrigger(sql);
    expect(protegidas).toContain("proposal_ai_draft_enabled");
    expect(protegidas).toContain("inbound_debounce_ms");
  });

  it("a trigger não protege coluna de estado (cerca não se alarga em vão)", () => {
    const protegidas = new Set(colunasProtegidasPelaTrigger(sql));
    const estadoProtegido = [...protegidas].filter((c) => COLUNAS_DE_ESTADO.has(c));
    expect(estadoProtegido, "coluna de estado entrou na trigger").toEqual([]);
  });
});