import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const FONTE = join(process.cwd(), "lib", "agent-engine", "queue", "queue.ts");

const ORG = "0be7a70a-2580-4000-8000-000000000260";
const LINHAS_MORTAS = 50_000;

function selectDoCapGlobal(): string[] {
  const src = readFileSync(FONTE, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  return [...src.matchAll(/`([^`]*from\s+job_queue[^`]*)`/g)]
    .map((m) => m[1] ?? "")
    .filter((q) => /count\s*\(/.test(q));
}

/** Soma `hit=`/`read=` da PRIMEIRA linha `Buffers:` — a do nó de topo. */
function buffersDoTopo(plano: string): number {
  const linha = plano.split("\n").find((l) => l.includes("Buffers:")) ?? "";
  return [...linha.matchAll(/(?:hit|read)=(\d+)/g)].reduce((s, m) => s + Number(m[1]), 0);
}

beforeAll(() => {
  sql(`
    insert into organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'org-cap-do-claim', 'Org Cap do Claim LTDA', 'Org Cap do Claim')
    on conflict (id) do nothing;

    -- O histórico que uma fila real acumula: turnos concluídos que ninguém poda.
    insert into job_queue (organization_id, contact_id, kind, payload, status, run_after)
    select '${ORG}', null, 'watchdog', '{}'::jsonb, 'done', now()
      from generate_series(1, ${LINHAS_MORTAS});

    -- E os poucos jobs em voo, que é tudo o que a pergunta do cap quer contar.
    insert into job_queue (organization_id, contact_id, kind, payload, status, run_after)
    select '${ORG}', null, 'watchdog', '{}'::jsonb, 'running', now()
      from generate_series(1, 4);

    analyze job_queue;
  `);
});

describe("cap global do claim × volume da fila", () => {
  it("o instrumento acha o select que o claimJobs realmente roda", () => {
    const achados = selectDoCapGlobal();
    expect(achados, `nenhum select de contagem sobre job_queue em ${FONTE}`).toHaveLength(1);
    expect(achados[0]).toMatch(/status\s*=\s*'running'/);
  });

  it("com 50 mil linhas na fila, o cap global usa o índice — nunca Seq Scan", () => {
    const consulta = selectDoCapGlobal()[0] ?? "";
    const plano = sql(`explain (analyze, buffers) ${consulta}`);

    expect(plano, "o cap do claim voltou a varrer job_queue inteira a cada rodada").not.toMatch(
      /Seq Scan on job_queue/,
    );
    expect(plano).toMatch(/Index (Only )?Scan using idx_job_queue_running/);
    expect(buffersDoTopo(plano), `buffers do nó de topo:\n${plano}`).toBeLessThan(50);
  });

  it("o índice chegou pelo baseline, com a definição e o delator esperados", () => {
    const [def = "", comentario = ""] = sql(`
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
    expect(comentario, "o COMMENT delator do índice sumiu").toContain("Cap global do claim");
  });
});
