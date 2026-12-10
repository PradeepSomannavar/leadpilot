import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, seedGov, sql } from "./gov-helpers";


function blockOfBaseline(): string {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const found = baseline.match(/do \$\$\ndeclare\n  v_alteradas integer;[\s\S]*?end \$\$;/);
  if (!found) {
    throw new Error("bloco da 0644 não achado em supabase/baseline.sql (extração quebrada)");
  }
  return found[0];
}


const ORG_B = "0644bbbb-0000-4000-8000-000000000001";
const id = (n: number) => `0644aaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P_1 = id(1);
const P_2 = id(2);
const POTHER = id(3);

function version(vid: string, org: string | null, name: string, when: string, fk: string | null): string {
  return `insert into public.skill_versions
      (id, organization_id, name, description, body, matcher, created_at, forked_from_version_id)
    values ('${vid}', ${org ? `'${org}'` : "null"}, '${name}', 'd', 'corpo', '{"any_keywords":["x"]}',
            '${when}', ${fk ? `'${fk}'` : "null"});`;
}


const SEMENTE = `
  insert into public.organizations (id, slug, legal_name, display_name)
    values ('${ORG_B}', 'org-b-0644', 'Org B 0644', 'Org B 0644') on conflict do nothing;
  ${version(P_1, null, "pb-0644", "2026-08-01T10:00:00Z", null)}
  ${version(P_2, null, "pb-0644", "2026-09-20T10:00:00Z", null)}
  ${version(POTHER, null, "outro-0644", "2026-08-01T10:00:00Z", null)}
  -- edição dentro da janela: instalada do catálogo, editada em 25/09
  ${version(id(10), GOV_ORG, "pb-0644", "2026-08-05T10:00:00Z", P_1)}
  ${version(id(11), GOV_ORG, "pb-0644", "2026-09-25T10:00:00Z", null)}
  -- cópia sem linhagem de catálogo, dentro da janela
  ${version(id(20), GOV_ORG, "manual-0644", "2026-09-24T10:00:00Z", null)}
  -- outra organização, mesmo nome, sem linhagem própria
  ${version(id(30), ORG_B, "pb-0644", "2026-09-25T10:00:00Z", null)}
  -- .zip reimportado depois do #1960
  ${version(id(40), ORG_B, "outro-0644", "2026-08-06T10:00:00Z", POTHER)}
  ${version(id(41), ORG_B, "outro-0644", "2026-10-05T10:00:00Z", null)}
  -- reinstalação: a origem mais recente é a P2
  ${version(id(50), ORG_B, "re-0644", "2026-08-07T10:00:00Z", P_1)}
  ${version(id(51), ORG_B, "re-0644", "2026-09-24T10:00:00Z", P_2)}
  ${version(id(52), ORG_B, "re-0644", "2026-09-28T10:00:00Z", null)}
  -- .zip reimportado em 01/09, antes de o editor (#1484) existir
  ${version(id(70), ORG_B, "zip-0644", "2026-08-05T10:00:00Z", P_1)}
  ${version(id(71), ORG_B, "zip-0644", "2026-09-01T10:00:00Z", null)}
`;

const NAMESPACE = `id::text like '0644aaaa-%'`;
const SNAPSHOT = `(select string_agg(id::text || ':' || coalesce(forked_from_version_id::text, '-'), ',' order by id)
                    from public.skill_versions where ${NAMESPACE})`;
const CONTENT = `(select md5(string_agg(description || body || matcher::text || manifest::text, '|' order by id))
                     from public.skill_versions where ${NAMESPACE})`;


let measured: Map<string, string>;

beforeAll(() => {
  seedGov();
  const block = blockOfBaseline();
  const output = sql(`
    begin;
    ${SEMENTE}
    select 'linhas_antes=' || count(*) from public.skill_versions where ${NAMESPACE};
    select 'conteudo_antes=' || ${CONTENT};
    ${block}
    select 'v' || substr(id::text, 25)::int || '=' || coalesce(forked_from_version_id::text, 'NULO')
      from public.skill_versions where ${NAMESPACE} and organization_id is not null;
    select 'linhas_depois=' || count(*) from public.skill_versions where ${NAMESPACE};
    select 'conteudo_depois=' || ${CONTENT};
    select 'trava=' || tgenabled::text from pg_trigger
     where tgname = 'trg_skill_versions_immutable' and tgrelid = 'public.skill_versions'::regclass;
    select 'retrato_1=' || ${SNAPSHOT};
    ${block}
    select 'retrato_2=' || ${SNAPSHOT};
    do $t$
    begin
      update public.skill_versions set body = 'adulterado' where id = '${id(11)}';
      perform set_config('tri.update', 'ACEITO', true);
    exception when others then
      perform set_config('tri.update', sqlerrm, true);
    end $t$;
    select 'update=' || current_setting('tri.update');
    rollback;
  `);
  measured = new Map(
    output
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^[a-z0-9_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)] as [string, string]),
  );
});

function forked(n: number): string | undefined {
  return measured.get(`v${n}`);
}

describe("the 0644 backfill executed over a seeded history", () => {
  it("copy editing within the window gains the installation link", () => {
    expect(forked(11)).toBe(P_1);
    expect(forked(10)).toBe(P_1);
  });

  it("another organization with the same name does NOT inherit another's lineage", () => {
    expect(forked(30)).toBe("NULO");
  });

  it("reinstallation: inherits the most recent origin of the lineage", () => {
    expect(forked(52)).toBe(P_2);
  });

  it("both ends of the window: .zip before the editor and .zip after #1960 are null", () => {
    expect(forked(71)).toBe("NULO");
    expect(forked(41)).toBe("NULO");
  });

  it("copy without catalog lineage becomes null", () => {
    expect(forked(20)).toBe("NULO");
  });

  it("reapplying (update.sh) doesn't change anything", () => {
    expect(measured.get("retrato_1")).toBeTruthy();
    expect(measured.get("retrato_2")).toBe(measured.get("retrato_1"));
  });

  it("the lock comes back on and refuses to UPDATE content", () => {
    expect(measured.get("trava")).toBe("The");
    expect(measured.get("update")).toMatch(/skill_versions é imutável/);
  });

  it("content and line count do not change", () => {
    expect(measured.get("linhas_antes")).toBe("14");
    expect(measured.get("linhas_depois")).toBe("14");
    expect(measured.get("conteudo_antes")).toBeTruthy();
    expect(measured.get("conteudo_depois")).toBe(measured.get("conteudo_antes"));
  });
});
