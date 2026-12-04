import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const SOURCE = join(process.cwd(), "lib", "agent-engine", "queue", "queue.ts");

const ORG = "0be7a70a-2580-4000-8000-000000000260";
const ROWS_MORTAS = 50_000;

function selectOfCapGlobal(): string[] {
  const src = readFileSync(SOURCE, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  return [...src.matchAll(/`([^`]*from\s+job_queue[^`]*)`/g)]
    .map((m) => m[1] ?? "")
    .filter((q) => /count\s*\(/.test(q));
}


function buffersOfTop(plan: string): number {
  const row = plan.split("\n").find((l) => l.includes("Buffers:")) ?? "";
  return [...row.matchAll(/(?:hit|read)=(\d+)/g)].reduce((s, m) => s + Number(m[1]), 0);
}

beforeAll(() => {
  sql(`
    insert into organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'org-cap-do-claim', 'Org Cap do Claim LTDA', 'Org Cap do Claim')
    on conflict (id) do nothing;

    -- O histórico que uma fila real acumula: turnos concluídos que ninguém poda.
    insert into job_queue (organization_id, contact_id, kind, payload, status, run_after)
    select '${ORG}', null, 'watchdog', '{}'::jsonb, 'done', now()
      from generate_series(1, ${ROWS_MORTAS});

    -- E os poucos jobs em voo, que é tudo o que a pergunta do cap quer contar.
    insert into job_queue (organization_id, contact_id, kind, payload, status, run_after)
    select '${ORG}', null, 'watchdog', '{}'::jsonb, 'running', now()
      from generate_series(1, 4);

    analyze job_queue;
  `);
});

describe("global claim cap × queue volume", () => {
  it("the instrument finds the select that claimJobs actually runs", () => {
    const achados = selectOfCapGlobal();
    expect(achados, `nenhum select de contagem sobre job_queue em ${SOURCE}`).toHaveLength(1);
    expect(achados[0]).toMatch(/status\s*=\s*'running'/);
  });

  it("with 50k rows in the queue, global cap uses the index — never Seq Scan", () => {
    const query = selectOfCapGlobal()[0] ?? "";
    const plan = sql(`explain (analyze, buffers) ${query}`);

    expect(plan, "o cap do claim voltou a varrer job_queue inteira a cada rodada").not.toMatch(
      /Seq Scan on job_queue/,
    );
    expect(plan).toMatch(/Index (Only )?Scan using idx_job_queue_running/);
    expect(buffersOfTop(plan), `buffers do nó de topo:\n${plan}`).toBeLessThan(50);
  });

  it("the index arrived at the baseline, with the expected definition and whistleblower", () => {
    const [def = "", comment = ""] = sql(`
      select coalesce(pg_get_indexdef(c.oid), ''),
             coalesce(obj_description(c.oid, 'pg_class'), '')
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'idx_job_queue_running';
    `).split("|");

    expect(def, "idx_job_queue_running não existe no banco vindo do baseline").toContain(
      "ON public.job_queue USING btree (status)",
    );
    expect(def).toContain("WHERE (status = 'running'");
    expect(comment, "o COMMENT delator do índice sumiu").toContain("Cap global do claim");
  });
});
