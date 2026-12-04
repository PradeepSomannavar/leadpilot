import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = randomUUID();
const ORG_B = randomUUID();
const USER = randomUUID();
const JOBS = [randomUUID(), randomUUID(), randomUUID()];
const SINCE = "2026-08-01T00:00:00.000Z";
const UNTIL = "2026-08-03T23:59:59.999Z";
const SIGNATURE = "public.fn_uso_de_ia(uuid, timestamptz, timestamptz, uuid, text)";


const CALLS = 1207;
const INBOUNDS = 1100;
const HANDOFFS = 1010;

interface Agregado {
  chamadas: number;
  custo_cents: number;
  input_tokens: number;
  cache_read_tokens: number;
  p50_latency_ms: number;
  p95_latency_ms: number;
  turnos: number;
  custo_dos_turnos_cents: number;
}
interface Use {
  totais: Agregado;
  dias: Array<Agregado & { dia: string }>;
  purposes: Array<Agregado & { purpose: string }>;
  inbounds: Record<string, number>;
  handoffs: Record<string, number>;
}

function lastRow(output: string): string {
  return output.split("\n").filter(Boolean).at(-1) ?? "";
}

function useHow(role: "authenticated" | "dono", org: string, purpose: string | null = null): Use {
  const call = `select public.fn_uso_de_ia('${org}', '${SINCE}', '${UNTIL}', null, ${purpose ? `'${purpose}'` : "null"})::text;`;
  const prefix =
    role === "authenticated"
      ? `set role authenticated; select set_config('request.jwt.claims', '{"sub":"${USER}","role":"authenticated"}', false);`
      : "";
  return JSON.parse(lastRow(sql(`${prefix}\n${call}`))) as Use;
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${USER}', 'uso-ia-a-${USER}@invariant.test');
    insert into organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'uso-ia-a-${ORG}', 'Uso A', 'Uso A'),
      ('${ORG_B}', 'uso-ia-b-${ORG_B}', 'Uso B', 'Uso B');
    insert into user_organizations (user_id, organization_id, role, accepted_at)
      values ('${USER}', '${ORG}', 'manager', now());

    -- 1200 chamadas espalhadas nos 3 dias; o dia 3 é o "mais recente" que o corte apagava.
    insert into llm_calls (organization_id, purpose, provider, model, input_tokens, output_tokens,
                           cache_read_tokens, cost_cents, latency_ms, created_at)
    select '${ORG}', case when g % 4 = 0 then 'intent_router' else 'classify' end, 'anthropic', 'claude-x',
           100 + g % 50, 20, g % 60, (g % 7) * 0.5, 200 + (g * 37) % 5000,
           '${SINCE}'::timestamptz + make_interval(secs => (g - 1) * 215)
      from generate_series(1, 1200) g;

    insert into job_queue (id, organization_id, kind) values
      ('${JOBS[0]}', '${ORG}', 'watchdog'), ('${JOBS[1]}', '${ORG}', 'watchdog'), ('${JOBS[2]}', '${ORG}', 'watchdog');
    insert into llm_calls (organization_id, job_id, purpose, provider, model, cost_cents, latency_ms, created_at)
    select '${ORG}', j.id, 'agent_turn', 'anthropic', 'claude-x', 10, 1500, '2026-08-03T12:00:00Z'
      from (values ('${JOBS[0]}'::uuid), ('${JOBS[1]}'::uuid), ('${JOBS[2]}'::uuid)) j(id), generate_series(1, 2);
    insert into llm_calls (organization_id, job_id, purpose, provider, model, cost_cents, latency_ms, created_at)
      values ('${ORG}', '${JOBS[0]}', 'classify', 'anthropic', 'claude-x', 4, 300, '2026-08-03T12:00:01Z');

    -- B tem dados no MESMO período: o zero que A recebe tem de ser isolamento.
    insert into llm_calls (organization_id, purpose, provider, model, cost_cents, latency_ms, created_at)
    select '${ORG_B}', 'agent_turn', 'anthropic', 'claude-x', 999, 100, '2026-08-02T10:00:00Z'
      from generate_series(1, 5);
  `);

  const session = randomUUID();
  const contact = randomUUID();
  const conversation = randomUUID();
  sql(`
    insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${session}', '${ORG}', 'uso-ia-${session}', '\\x00'::bytea);
    insert into contacts (id, organization_id, display_name) values ('${contact}', '${ORG}', 'Contato');
    insert into conversations (id, organization_id, contact_id, channel_session_id)
      values ('${conversation}', '${ORG}', '${contact}', '${session}');
    insert into messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, created_at)
    select '${ORG}', '${conversation}', '${session}', '${contact}', 'text', 'inbound',
           '${SINCE}'::timestamptz + make_interval(secs => g * 230)
      from generate_series(1, ${INBOUNDS}) g;
    insert into event_log (organization_id, event_type, entity_kind, created_at)
    select '${ORG}', 'ai.handoff_triggered', 'conversation', '${SINCE}'::timestamptz + make_interval(secs => g * 250)
      from generate_series(1, ${HANDOFFS}) g;
  `);
});

afterAll(() => {
  sql(`
    delete from organizations where id in ('${ORG}', '${ORG_B}');
    delete from auth.users where id = '${USER}';
  `);
});

describe("fn_uso_de_ia sums it all — more than 1000 lines per source", () => {
  it("the total matches the direct sum in SQL, call by call", () => {
    const use = useHow("authenticated", ORG);
    const [calls, cost, input, cacheRead, p50, p95] = lastRow(
      sql(`select count(*), sum(cost_cents), sum(input_tokens), sum(cache_read_tokens),
                  percentile_disc(0.5) within group (order by latency_ms),
                  percentile_disc(0.95) within group (order by latency_ms)
             from llm_calls where organization_id = '${ORG}';`),
    ).split("|");

    expect(Number(calls)).toBe(CALLS);
    expect(use.totais.chamadas).toBe(CALLS);
    expect(use.totais.custo_cents).toBe(Number(cost));
    expect(use.totais.input_tokens).toBe(Number(input));
    expect(use.totais.cache_read_tokens).toBe(Number(cacheRead));
    expect(use.totais.p50_latency_ms).toBe(Number(p50));
    expect(use.totais.p95_latency_ms).toBe(Number(p95));
  });

  it("the most recent day is there, and the days add up to the total", () => {
    const use = useHow("authenticated", ORG);
    expect(use.dias.map((d) => d.dia)).toEqual(["2026-08-01", "2026-08-02", "2026-08-03"]);
    expect(use.dias.reduce((s, d) => s + d.chamadas, 0)).toBe(CALLS);
    const recent = lastRow(
      sql(`select count(*) from llm_calls where organization_id = '${ORG}' and created_at >= '2026-08-03T00:00:00Z';`),
    );
    expect(use.dias.at(-1)?.chamadas).toBe(Number(recent));
  });

  it("inbounds and tickets for one person don't cut 1000", () => {
    const use = useHow("authenticated", ORG);
    expect(Object.values(use.inbounds).reduce((s, n) => s + n, 0)).toBe(INBOUNDS);
    expect(Object.values(use.handoffs).reduce((s, n) => s + n, 0)).toBe(HANDOFFS);
  });

  it("turn = distinct job with agent_turn, and the cost includes other job calls", () => {
    const use = useHow("authenticated", ORG);
    expect(use.totais.turnos).toBe(3);
    expect(use.totais.custo_dos_turnos_cents).toBe(6 * 10 + 4);
    const byPurpose = Object.fromEntries(use.purposes.map((p) => [p.purpose, p.chamadas]));
    expect(byPurpose.agent_turn).toBe(6);
  });

  it("the filter by purpose is still valid", () => {
    const use = useHow("authenticated", ORG, "agent_turn");
    expect(use.totais.chamadas).toBe(6);
    expect(use.purposes.map((p) => p.purpose)).toEqual(["agent_turn"]);
  });
});

describe("fn_uso_de_ia does not cross organization", () => {
  it("the person from A who asks B receives zero — and B has data", () => {
    const ofOut = useHow("authenticated", ORG_B);
    expect(ofOut.totais.chamadas).toBe(0);
    expect(ofOut.totais.custo_cents).toBe(0);
    expect(ofOut.dias).toEqual([]);

    const control = useHow("dono", ORG_B);
    expect(control.totais.chamadas).toBe(5);
  });

  it("anon does not execute; authenticated executes", () => {
    const [anon, authenticated] = lastRow(
      sql(`select has_function_privilege('anon', '${SIGNATURE}', 'execute'),
                  has_function_privilege('authenticated', '${SIGNATURE}', 'execute');`),
    ).split("|");
    expect(anon).toBe("f");
    expect(authenticated).toBe("t");
  });
});

describe("fn_uso_de_ia counts the follow-up as a shift", () => {
  const ORG_C = randomUUID();
  const RESPONSE = randomUUID();
  const FOLLOWUP = randomUUID();
  const FOLLOWUP_THAT_FAILED = randomUUID();

  beforeAll(() => {
    sql(`
      insert into organizations (id, slug, legal_name, display_name)
        values ('${ORG_C}', 'uso-ia-c-${ORG_C}', 'Uso C', 'Uso C');
      insert into job_queue (id, organization_id, kind) values
        ('${RESPONSE}', '${ORG_C}', 'watchdog'), ('${FOLLOWUP}', '${ORG_C}', 'watchdog'),
        ('${FOLLOWUP_THAT_FAILED}', '${ORG_C}', 'watchdog');
      insert into llm_calls (organization_id, job_id, purpose, provider, model, cost_cents, latency_ms, status, created_at) values
        ('${ORG_C}', '${RESPONSE}', 'agent_turn', 'anthropic', 'claude-x', 10, 1500, 'ok', '2026-08-02T12:00:00Z'),
        ('${ORG_C}', '${FOLLOWUP}', 'followup_turn', 'openrouter', 'modelo-barato', 12, 1500, 'ok', '2026-08-02T13:00:00Z'),
        ('${ORG_C}', '${FOLLOWUP}', 'classify', 'anthropic', 'claude-x', 3, 300, 'ok', '2026-08-02T13:00:01Z'),
        ('${ORG_C}', '${FOLLOWUP_THAT_FAILED}', 'followup_turn', 'openrouter', 'modelo-barato', null, 900, 'erro', '2026-08-02T14:00:00Z');
    `);
  });

  afterAll(() => {
    sql(`delete from organizations where id = '${ORG_C}';`);
  });

  it("the job with followup_turn ok is a shift, and its cost (the entire job) is average", () => {
    const use = useHow("dono", ORG_C);
    expect(use.totais.turnos).toBe(2);
    expect(use.totais.custo_dos_turnos_cents).toBe(10 + 12 + 3);
  });

  it("the cost per point remains separate: followup_turn has its own line", () => {
    const use = useHow("dono", ORG_C);
    const byPurpose = Object.fromEntries(use.purposes.map((p) => [p.purpose, p.chamadas]));
    expect(byPurpose).toEqual({ agent_turn: 1, classify: 1, followup_turn: 2 });
  });
});
