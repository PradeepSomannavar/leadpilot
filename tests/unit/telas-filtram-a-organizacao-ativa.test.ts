import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { relativoEmBarraNormal } from "./helpers/caminho";

const RAIZ = process.cwd();

/** Tabelas com `organization_id`, lidas do schema que o kit aplica. */
function tabelasDeInquilino(): Set<string> {
  const sql = fs.readFileSync(path.join(RAIZ, "supabase/baseline.sql"), "utf8");
  const out = new Set<string>();
  // O dump escreve `CREATE TABLE IF NOT EXISTS "public"."x" (`; o apêndice
  // idempotente escreve `create table if not exists public.x (`. As duas formas.
  const criacao = /create table\s+(?:if not exists\s+)?(?:"?public"?\.)?"?([a-z_]+)"?\s*\(([\s\S]*?)\n\);/gi;
  for (const m of sql.matchAll(criacao)) {
    if (/"?organization_id"?\s/.test(m[2] ?? "")) out.add(m[1] as string);
  }
  const alteracao =
    /alter table\s+(?:if exists\s+)?(?:"?public"?\.)?"?([a-z_]+)"?\s+add column if not exists\s+"?organization_id"?/gi;
  for (const m of sql.matchAll(alteracao)) out.add(m[1] as string);
  return out;
}

const TENANT = tabelasDeInquilino();

const FILTRO_DE_ORG = /\.(?:eq|in|is|neq|match|contains|filter)\(\s*"organization_id"/;

const JUSTIFICADAS: Record<string, string> = {
  "app/app/ai/skills/page.tsx:skill_versions":
    "Resolve por `.in('id', versionIds)`, e os ids vêm dos DOIS ponteiros logo " +
    "acima — o da org (já filtrado por organization_id) e o de plataforma " +
    "(`.is('organization_id', null)`). O conjunto já nasce escopado; filtrar a " +
    "org aqui esconderia justamente as habilidades do catálogo.",
};

function telasDeServidor(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return telasDeServidor(p);
    return e.isFile() && p.endsWith(".tsx") ? [p] : [];
  });
}

interface Consulta {
  chave: string;
  onde: string;
  tabela: string;
  temFiltro: boolean;
}

function consultas(): Consulta[] {
  const out: Consulta[] = [];
  for (const arquivo of telasDeServidor(path.join(RAIZ, "app/app"))) {
    const fonte = fs.readFileSync(arquivo, "utf8");
    const rel = relativoEmBarraNormal(RAIZ, arquivo);
    for (const m of fonte.matchAll(/\.from\("([a-z_]+)"\)/g)) {
      const tabela = m[1] as string;
      if (!TENANT.has(tabela)) continue;
      const inicio = m.index ?? 0;
      const proximaFrom = fonte.indexOf('.from("', inicio + 1);
      const pontoEVirgula = fonte.indexOf(";", inicio);
      const candidatos = [proximaFrom, pontoEVirgula].filter((n) => n !== -1);
      const fim = candidatos.length > 0 ? Math.min(...candidatos) : fonte.length;
      const cadeia = fonte.slice(inicio, fim);
      out.push({
        chave: `${rel}:${tabela}`,
        onde: `${rel}:${fonte.slice(0, inicio).split("\n").length}`,
        tabela,
        temFiltro: FILTRO_DE_ORG.test(cadeia),
      });
    }
  }
  return out;
}

const TODAS = consultas();

describe("telas de servidor consultam a organização ATIVA", () => {
  it("a varredura enxerga schema e telas (senão ela mede o vazio)", () => {
    // Controle do instrumento. Sem isto, mudar a forma do dump, renomear
    // `app/app/` ou quebrar o extrator deixaria o gate verde por não medir nada.
    expect(TENANT.size).toBeGreaterThanOrEqual(80);
    expect(TENANT.has("calendar_event_types")).toBe(true);
    expect(TENANT.has("contacts")).toBe(true);
    expect(TENANT.has("crm_pipelines")).toBe(true);
    expect(TODAS.length).toBeGreaterThanOrEqual(20);
  });

  it("a sonda mede o FILTRO, não a coluna citada no select", () => {
    // A regressão que esta asserção prende: `.select("id, organization_id")`
    // com filtro nenhum passava pela primeira versão da varredura.
    const soNoSelect = '.from("contacts").select("id, organization_id").eq("id", id)';
    expect(FILTRO_DE_ORG.test(soNoSelect)).toBe(false);
    expect(FILTRO_DE_ORG.test(`${soNoSelect}.eq("organization_id", org)`)).toBe(true);
  });

  it("toda consulta a tabela de inquilino filtra organization_id", () => {
    const faltando = TODAS.filter((c) => !c.temFiltro && !(c.chave in JUSTIFICADAS)).map(
      (c) => `${c.onde} → ${c.tabela}`,
    );

    expect(
      faltando,
      "A RLS é PISO, não ESCOPO: `fn_user_org_ids()` devolve todas as organizações " +
        "do usuário, então quem é membro de duas vê as duas misturadas — foi assim " +
        "que a Agenda mostrou seis tipos onde havia três, e clicar no da outra org " +
        'deu "Tipo de agendamento não encontrado". Resolva a org com ' +
        "`resolveActiveOrg(user)` e aplique `.eq(\"organization_id\", activeOrg.orgId)`. " +
        "Se a consulta REALMENTE não deve ser escopada, declare em JUSTIFICADAS com o motivo.",
    ).toEqual([]);
  });

  it("nenhuma justificativa sobra depois de o código ser consertado", () => {
    // Impede que a lista de exceções vire depósito: entrada que já não casa
    // nenhuma consulta sem filtro tem de sair daqui.
    const orfas = Object.keys(JUSTIFICADAS).filter(
      (k) => !TODAS.some((c) => c.chave === k && !c.temFiltro),
    );
    expect(orfas, "Justificativa sem consulta correspondente — remova.").toEqual([]);
  });
});
