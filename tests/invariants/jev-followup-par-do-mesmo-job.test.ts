import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { registrarFollowupDoJev, type EscolhaDoJev } from "@/lib/ai/decisao/followup";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

afterAll(async () => {
  await pool.end();
});

async function scenario() {
  const org = randomUUID();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, 'Jev Par', 'Jev Par')`,
    [org, `jev-par-${org}`],
  );
  const { rows: ct } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name, phone_number) values ($1, 'Lead', '+5511900000442') returning id`,
    [org],
  );
  const contact = ct[0]!.id;
  const job = async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into job_queue (organization_id, contact_id, kind, payload) values ($1, $2, 'followup_turn', '{}'::jsonb) returning id`,
      [org, contact],
    );
    return rows[0]!.id;
  };
  return { org, contato: contact, jobDoPasso: await job(), jobDeOutroPasso: await job() };
}

function choice(classValue: string, messageId: string): EscolhaDoJev {
  return {
    estado: "observando",
    classe: classValue,
    probabilidade: 0.8,
    confianca: 0.7,
    modelo: "jev-1.13.0",
    tokensDeEntrada: 200,
    tokensDeSaida: 2,
    latenciaMs: 300,
    messageId,
  };
}

async function rowsLocal(org: string) {
  const { rows } = await pool.query(
    `select job_id, rotulo_jev, rotulo_atual, concordou from jev_observacoes where organization_id = $1 and tarefa = 'followup'`,
    [org],
  );
  return rows;
}

async function costs(org: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from llm_calls where organization_id = $1 and purpose = 'followup_classify' and provider = 'typesafe'`,
    [org],
  );
  return rows[0]!.n;
}

describe("Jev's date in response to follow-up", () => {
  it("another job on the SAME message does not complete the pair without the usual AI — the same job completes", async () => {
    const c = await scenario();
    const message = randomUUID();
    const entry = (jobId: string) => ({ organizationId: c.org, contactId: c.contato, jobId, conversationId: null });


    await registrarFollowupDoJev(pool, entry(c.jobDoPasso), choice("não quer", message), null);
    expect(await rowsLocal(c.org)).toEqual([
      { job_id: c.jobDoPasso, rotulo_jev: "não quer", rotulo_atual: null, concordou: null },
    ]);


    await registrarFollowupDoJev(pool, entry(c.jobDeOutroPasso), choice("respondeu", message), "respondeu");
    expect(await rowsLocal(c.org)).toEqual([
      { job_id: c.jobDoPasso, rotulo_jev: "não quer", rotulo_atual: null, concordou: null },
    ]);

    expect(await costs(c.org)).toBe(2);


    await registrarFollowupDoJev(pool, entry(c.jobDoPasso), choice("quer", message), "quer");
    expect(await rowsLocal(c.org)).toEqual([
      { job_id: c.jobDoPasso, rotulo_jev: "não quer", rotulo_atual: "quer", concordou: false },
    ]);


    await registrarFollowupDoJev(pool, entry(c.jobDoPasso), choice("quer", message), "não quer");
    expect(await rowsLocal(c.org)).toEqual([
      { job_id: c.jobDoPasso, rotulo_jev: "não quer", rotulo_atual: "quer", concordou: false },
    ]);
  });
});
