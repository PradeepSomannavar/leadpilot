import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = randomUUID();
const USER = randomUUID();
const AGENT = randomUUID();

const JOBS = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const SINCE = "2026-08-01T00:00:00.000Z";
const UNTIL = "2026-08-03T23:59:59.999Z";

interface Totals {
  chamadas: number;
  turnos: number;
  custo_dos_turnos_cents: number;
}

function lastRow(output: string): string {
  return output.split("\n").filter(Boolean).at(-1) ?? "";
}

function totals(purpose: string | null = null, agent: string | null = null): Totals {
  const literal = (v: string | null) => (v ? `'${v}'` : "null");
  const output = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${USER}","role":"authenticated"}', false);
    select public.fn_uso_de_ia('${ORG}', '${SINCE}', '${UNTIL}', ${literal(agent)}, ${literal(purpose)})::text;
  `);
  return (JSON.parse(lastRow(output)) as { totais: Totals }).totais;
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${USER}', 'uso-turno-${USER}@invariant.test');
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'uso-turno-${ORG}', 'Uso Turno', 'Uso Turno');
    insert into user_organizations (user_id, organization_id, role, accepted_at)
      values ('${USER}', '${ORG}', 'manager', now());
    insert into ai_agents (id, organization_id, name, system_prompt)
      values ('${AGENT}', '${ORG}', 'uso-turno-${AGENT}', 'x');

    insert into job_queue (id, organization_id, kind)
    select j.id, '${ORG}', 'watchdog' from unnest(array['${JOBS.join("','")}']::uuid[]) j(id);

    -- 2 agent_turn ok por job nos jobs 0-2; só as do job 0 levam o agente.
    insert into llm_calls (organization_id, job_id, agent_id, purpose, provider, model, cost_cents, latency_ms, created_at)
    select '${ORG}', j.id, j.agente, 'agent_turn', 'anthropic', 'claude-x', 10, 1500, '2026-08-03T12:00:00Z'
      from (values ('${JOBS[0]}'::uuid, '${AGENT}'::uuid), ('${JOBS[1]}'::uuid, null), ('${JOBS[2]}'::uuid, null)) j(id, agente),
           generate_series(1, 2);
    -- Como o checkpoint do inbound-turn: mesmo job, sem agent_id.
    insert into llm_calls (organization_id, job_id, purpose, provider, model, cost_cents, latency_ms, created_at)
      values ('${ORG}', '${JOBS[0]}', 'classify', 'anthropic', 'claude-x', 4, 300, '2026-08-03T12:00:01Z');
    -- Como o registrarFalha do run-model-call: agent_turn com status 'erro' e custo null.
    insert into llm_calls (organization_id, job_id, purpose, provider, model, cost_cents, latency_ms, status, created_at)
      values ('${ORG}', '${JOBS[3]}', 'agent_turn', 'anthropic', 'claude-x', null, 900, 'erro', '2026-08-03T12:00:02Z');
  `);
});

afterAll(() => {
  sql(`
    delete from organizations where id = '${ORG}';
    delete from auth.users where id = '${USER}';
  `);
});

describe("fn_uso_de_ia: what is a turn", () => {
  it("the job that only has agent_turn with an error is not a turn, but the call counts", () => {
    const t = totals();
    expect(t.chamadas).toBe(8);

    expect(t.turnos).toBe(3);
    expect(t.custo_dos_turnos_cents).toBe(6 * 10 + 4);
  });

  it("Filtering for another type of use does not delete shifts or their cost", () => {
    const t = totals("classify");
    expect(t.chamadas).toBe(1);
    expect(t.turnos).toBe(3);
    expect(t.custo_dos_turnos_cents).toBe(6 * 10 + 4);
  });

  it("the agent filter chooses the jobs, and the cost of the job remains in full", () => {
    const t = totals(null, AGENT);
    expect(t.chamadas).toBe(2);
    expect(t.turnos).toBe(1);

    expect(t.custo_dos_turnos_cents).toBe(2 * 10 + 4);
  });
});
