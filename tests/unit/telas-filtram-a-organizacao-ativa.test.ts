import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { relativeWithForwardSlashes } from "./helpers/caminho";

const ROOT = process.cwd();


function tablesOfInquilino(): Set<string> {
  const sql = fs.readFileSync(path.join(ROOT, "supabase/baseline.sql"), "utf8");
  const out = new Set<string>();


  const creation = /create table\s+(?:if not exists\s+)?(?:"?public"?\.)?"?([a-z_]+)"?\s*\(([\s\S]*?)\n\);/gi;
  for (const m of sql.matchAll(creation)) {
    if (/"?organization_id"?\s/.test(m[2] ?? "")) out.add(m[1] as string);
  }
  const change =
    /alter table\s+(?:if exists\s+)?(?:"?public"?\.)?"?([a-z_]+)"?\s+add column if not exists\s+"?organization_id"?/gi;
  for (const m of sql.matchAll(change)) out.add(m[1] as string);
  return out;
}

const TENANT = tablesOfInquilino();

const FILTER_OF_ORG = /\.(?:eq|in|is|neq|match|contains|filter)\(\s*"organization_id"/;

const JUSTIFICADAS: Record<string, string> = {
  "app/app/ai/skills/page.tsx:skill_versions":
    "Resolve por `.in('id', versionIds)`, e os ids vêm dos DOIS ponteiros logo " +
    "acima — o da org (já filtrado por organization_id) e o de plataforma " +
    "(`.is('organization_id', null)`). O conjunto já nasce escopado; filtrar a " +
    "org aqui esconderia justamente as habilidades do catálogo.",
};

function screensOfServer(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return screensOfServer(p);
    return e.isFile() && p.endsWith(".tsx") ? [p] : [];
  });
}

interface Query {
  chave: string;
  onde: string;
  tabela: string;
  temFiltro: boolean;
}

function queries(): Query[] {
  const out: Query[] = [];
  for (const file of screensOfServer(path.join(ROOT, "app/app"))) {
    const source = fs.readFileSync(file, "utf8");
    const rel = relativeWithForwardSlashes(ROOT, file);
    for (const m of source.matchAll(/\.from\("([a-z_]+)"\)/g)) {
      const table = m[1] as string;
      if (!TENANT.has(table)) continue;
      const start = m.index ?? 0;
      const nextFrom = source.indexOf('.from("', start + 1);
      const pointAndComma = source.indexOf(";", start);
      const candidates = [nextFrom, pointAndComma].filter((n) => n !== -1);
      const end = candidates.length > 0 ? Math.min(...candidates) : source.length;
      const chain = source.slice(start, end);
      out.push({
        chave: `${rel}:${table}`,
        onde: `${rel}:${source.slice(0, start).split("\n").length}`,
        tabela: table,
        temFiltro: FILTER_OF_ORG.test(chain),
      });
    }
  }
  return out;
}

const ALL = queries();

describe("server screens query ACTIVE organization", () => {
  it("the scan sees schema and screens (otherwise it measures the void)", () => {


    expect(TENANT.size).toBeGreaterThanOrEqual(80);
    expect(TENANT.has("calendar_event_types")).toBe(true);
    expect(TENANT.has("contacts")).toBe(true);
    expect(TENANT.has("crm_pipelines")).toBe(true);
    expect(ALL.length).toBeGreaterThanOrEqual(20);
  });

  it("the probe measures the FILTER, not the column mentioned in the select", () => {


    const onlyInSelect = '.from("contacts").select("id, organization_id").eq("id", id)';
    expect(FILTER_OF_ORG.test(onlyInSelect)).toBe(false);
    expect(FILTER_OF_ORG.test(`${onlyInSelect}.eq("organization_id", org)`)).toBe(true);
  });

  it("every query the tenant table filters organization_id", () => {
    const missing = ALL.filter((c) => !c.temFiltro && !(c.chave in JUSTIFICADAS)).map(
      (c) => `${c.onde} → ${c.tabela}`,
    );

    expect(
      missing,
      "A RLS é PISO, não ESCOPO: `fn_user_org_ids()` devolve todas as organizações " +
        "do usuário, então quem é membro de duas vê as duas misturadas — foi assim " +
        "que a Agenda mostrou seis tipos onde havia três, e clicar no da outra org " +
        'deu "Tipo de agendamento não encontrado". Resolva a org com ' +
        "`resolveActiveOrg(user)` e aplique `.eq(\"organization_id\", activeOrg.orgId)`. " +
        "Se a consulta REALMENTE não deve ser escopada, declare em JUSTIFICADAS com o motivo.",
    ).toEqual([]);
  });

  it("no justification left after the code is fixed", () => {


    const orfas = Object.keys(JUSTIFICADAS).filter(
      (k) => !ALL.some((c) => c.chave === k && !c.temFiltro),
    );
    expect(orfas, "Justificativa sem consulta correspondente — remova.").toEqual([]);
  });
});
