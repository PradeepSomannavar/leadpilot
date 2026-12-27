import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, lastLine, seedGov, sql } from "./gov-helpers";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

const AGENT = "eeeeeeee-1111-4000-8000-000000000001";
const SOURCE_1 = "eeeeeeee-2222-4000-8000-000000000001";
const SOURCE_2 = "eeeeeeee-2222-4000-8000-000000000002";


const INDICES_OF_TEMPLATE_OLD = [
  {
    nome: "ai_kbv_version_unique",
    ddl: `alter table only public.ai_knowledge_versions
            add constraint ai_kbv_version_unique unique (agent_id, version_number);`,
  },
  {
    nome: "ai_kbv_one_active_per_agent",
    ddl: `create unique index ai_kbv_one_active_per_agent
            on public.ai_knowledge_versions using btree (agent_id) where is_active;`,
  },
  {
    nome: "ai_knowledge_sources_unique_per_agent",
    ddl: `create unique index ai_knowledge_sources_unique_per_agent
            on public.ai_knowledge_sources using btree (agent_id, source_type) where is_active;`,
  },
];

function countOfAcervo(): string {
  return lastLine(
    sql(`select (select count(*) from public.ai_knowledge_sources where agent_id = '${AGENT}')
             || '|' || (select count(*) from public.ai_knowledge_versions where agent_id = '${AGENT}');`),
  );
}

beforeAll(() => {
  seedGov();


  sql(`
    insert into public.ai_agents (id, organization_id, name, system_prompt, kind, is_default)
      values ('${AGENT}', '${GOV_ORG}', 'Acervo reaplicado', 'p', 'mcp_agent', false)
      on conflict do nothing;

    insert into public.ai_knowledge_sources
      (id, organization_id, agent_id, source_type, name, status, is_active)
      values ('${SOURCE_1}', '${GOV_ORG}', '${AGENT}', 'documento', 'Catálogo de produtos', 'ready', true),
             ('${SOURCE_2}', '${GOV_ORG}', '${AGENT}', 'documento', 'Política de trocas', 'ready', true)
      on conflict do nothing;

    insert into public.ai_knowledge_versions
      (organization_id, agent_id, knowledge_source_id, version_number, status, is_active)
      values ('${GOV_ORG}', '${AGENT}', '${SOURCE_1}', 1, 'ready', false),
             ('${GOV_ORG}', '${AGENT}', '${SOURCE_1}', 2, 'ready', true),
             ('${GOV_ORG}', '${AGENT}', '${SOURCE_2}', 1, 'ready', false),
             ('${GOV_ORG}', '${AGENT}', '${SOURCE_2}', 2, 'ready', true);
  `);
}, 60_000);

function construirTemplateOld(): string {
  const attempts = INDICES_OF_TEMPLATE_OLD.map(
    ({ nome: name, ddl }) => `
      begin
        ${ddl}
        insert into pg_temp.desfecho values ('${name}', 'construiu');
      exception when others then
        insert into pg_temp.desfecho values ('${name}', sqlerrm);
      end;`,
  ).join("\n");
  const output = sql(`begin;
    create temporary table desfecho (nome text, resultado text) on commit drop;
    do $$ begin ${attempts} end $$;
    select string_agg(nome || '=' || resultado, ' | ' order by nome) from pg_temp.desfecho;
    rollback;`);
  return lastLine(output.replace(/\nROLLBACK$/, ""));
}

describe("baseline re-applied to model collection by material", () => {
  it(
    "the fixture is exactly what the old model indexes refuse",
    () => {
      const outcomes = construirTemplateOld();
      for (const { nome: name } of INDICES_OF_TEMPLATE_OLD) {
        expect(outcomes, `${name} construiu sobre a fixture — ela não reproduz o acervo de produção`).toContain(
          `${name}=could not create unique index "${name}"`,
        );
      }
    },
    120_000,
  );

  it(
    "re-applying the entire baseline, as update.sh does, does not produce any errors",
    () => {
      const before = countOfAcervo();
      expect(before, "fixture incompleta").toBe("2|4");

      const r = spawnSync(
        "docker",
        [
          "exec",
          "-i",
          "-e",
          "PGOPTIONS=-c client_min_messages=warning",
          process.env.TEST_DB_CONTAINER!,
          "psql",
          "-U",
          "postgres",
          "-d",
          "postgres",
          "-q",
          "-f",
          "-",
        ],
        { input: BASELINE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      );
      expect(r.error, "não consegui rodar o psql no contêiner").toBeUndefined();
      expect(r.status, `o psql não chegou ao fim do arquivo:\n${r.stderr.slice(-2000)}`).toBe(0);

      const errors = r.stderr.split("\n").filter((l) => /\b(ERROR|FATAL)\b/.test(l));
      expect(errors, "re-aplicar sobre dado real errou — é o que o update.sh mostraria ao dono").toEqual([]);


      expect(countOfAcervo(), "re-aplicar o baseline mexeu no acervo").toBe(before);
      const names = INDICES_OF_TEMPLATE_OLD.map((i) => `'${i.nome}'`).join(",");
      expect(lastLine(sql(`select count(*) from pg_class where relname in (${names});`))).toBe("0");
      expect(
        lastLine(
          sql(`select string_agg(indexname, ',' order by indexname) from pg_indexes
                where schemaname = 'public' and indexname in ('ai_kbv_uma_ativa_por_fonte', 'ai_kbv_version_por_fonte');`),
        ),
        "o modelo por material perdeu a própria unicidade",
      ).toBe("ai_kbv_uma_ativa_por_fonte,ai_kbv_version_por_fonte");
    },
    300_000,
  );
});
