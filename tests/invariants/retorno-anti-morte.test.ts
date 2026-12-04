import { execFileSync } from "node:child_process";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applyScheduleFollowup } from "@/lib/agent-engine/agent/schedule-followup";
import { cancelaRetorno, listaRetornos, situacaoDoRetorno } from "@/lib/followup/retorno";
import { criaRetornoDbPg } from "@/lib/followup/retorno-pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const containerName: string = container;
const port = process.env.TEST_DB_PORT ?? "54329";

function psql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "0102aaaa-1111-4111-8111-000000000001";
const ORG_B = "0102bbbb-1111-4111-8111-000000000002";
const PIPELINE = "0102aaaa-2222-4222-8222-000000000001";
const STAGE = "0102aaaa-3333-4333-8333-000000000001";
const CONTACT = "0102aaaa-4444-4444-8444-000000000001";
const LEAD = "0102aaaa-5555-4555-8555-000000000001";
const AGENT = "0102aaaa-6666-4666-8666-000000000001";

const NOW = new Date("2026-08-04T12:00:00Z");
const WINDOW = { minAheadMs: 300_000, maxAheadMs: 15_552_000_000, staggerWindowMs: 0 };
const FROMHERE_TWO_DAYS = "2026-08-06T13:00:00.000Z";

let pool: pg.Pool;

beforeAll(async () => {
  psql(`
    insert into organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'org-0102-a', 'Org 0102 A', 'Org 0102 A'),
      ('${ORG_B}', 'org-0102-b', 'Org 0102 B', 'Org 0102 B')
    on conflict (id) do nothing;

    insert into ai_agents (id, organization_id, name, system_prompt)
    values ('${AGENT}', '${ORG}', 'Agente 0102', 'prompt') on conflict (id) do nothing;

    -- Sem is_default: o índice único parcial de funil padrão por organização
    -- transforma um re-seed em erro, e este arquivo não precisa do padrão — há um
    -- funil só, e o roteamento contato→negócio não fica ambíguo.
    insert into crm_pipelines (id, organization_id, name, slug)
    values ('${PIPELINE}', '${ORG}', 'Funil 0102', 'funil-0102') on conflict (id) do nothing;

    insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
    values ('${STAGE}', '${ORG}', '${PIPELINE}', 'Em negociação', 'em-negociacao', 1000)
    on conflict (id) do nothing;

    insert into contacts (id, organization_id, name)
    values ('${CONTACT}', '${ORG}', 'Cliente 0102') on conflict (id) do nothing;

    insert into crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status)
    values ('${LEAD}', '${ORG}', '${PIPELINE}', '${STAGE}', '${CONTACT}', 'Negócio 0102', 'open')
    on conflict (id) do nothing;

    delete from cron_jobs where organization_id in ('${ORG}', '${ORG_B}');
    delete from crm_lead_activities where lead_id = '${LEAD}';
  `);

  pool = new pg.Pool({
    connectionString: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`,
    max: 2,
  });
});

afterAll(async () => {
  await pool?.end();
});


function calendarHowEngine(promisedTo: string) {
  return applyScheduleFollowup(
    pool,
    { clock: () => NOW, knobs: WINDOW },

    { tenantId: ORG, leadId: CONTACT, agentId: AGENT },
    {
      reason: "reconfirmar a consulta de quarta",
      promised_at: promisedTo,
      promise: "confirmo com você na quarta de manhã",
      context_snapshot: null,
    },
  );
}

describe("schedule the return — the next step exists and is visible", () => {
  it("creates the return in the bank through the production path", async () => {
    const r = await calendarHowEngine(FROMHERE_TWO_DAYS);
    expect(r.ok).toBe(true);

    const row = psql(`
      select job_kind || '|' || enabled::text || '|' || coalesce(cancelled_at::text, 'sem-cancelamento')
        from cron_jobs where organization_id = '${ORG}' and contact_id = '${CONTACT}';
    `);
    expect(row).toBe("followup_turn|true|sem-cancelamento");
  });

  it("issues activity that the bank ACCEPTS, anchored in the contact's business", () => {
    const row = psql(`
      select type || '|' || lead_id::text || '|' || actor_kind || '|' || coalesce(actor_agent_id::text, 'sem-agente')
        from crm_lead_activities
       where organization_id = '${ORG}' and type = 'followup_scheduled';
    `);


    expect(row).toBe(`followup_scheduled|${LEAD}|system|${AGENT}`);
  });

  it("the second appointment is refused — and the bank continues with ONE return", async () => {
    const r = await calendarHowEngine("2026-08-07T13:00:00.000Z");
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.error.code).toBe("already_pending");

    expect(
      psql(`select count(*) from cron_jobs where organization_id='${ORG}' and contact_id='${CONTACT}';`),
    ).toBe("1");
  });
});

describe("cancel the return — the human decides and the agent finds out", () => {
  it("mark cancelled_at, and the situation is no longer confused with triggered", async () => {
    const db = criaRetornoDbPg(pool);
    const alive = await db.buscaRetornoVivo(ORG, CONTACT);
    expect(alive).not.toBeNull();

    const r = await cancelaRetorno(
      db,
      { agora: new Date("2026-08-05T09:00:00Z") },
      { orgId: ORG, retornoId: alive!.id },
      { motivo: "desmarcado por uma pessoa da equipe" },
    );
    expect(r.ok).toBe(true);

    const [enabled, cancelledAt, motivo] = psql(`
      select enabled::text || '|' || coalesce(cancelled_at::text,'') || '|' || coalesce(cancel_reason,'')
        from cron_jobs where id = '${alive!.id}';
    `).split("|");

    expect(enabled).toBe("false");
    expect(cancelledAt).not.toBe("");
    expect(motivo).toBe("desmarcado por uma pessoa da equipe");
    expect(situacaoDoRetorno({ enabled: false, cancelled_at: cancelledAt! })).toBe("cancelado");
  });

  it("agent, when listing, sees 'cancelled' with reason — not 'fired'", async () => {
    const returns = await listaRetornos(criaRetornoDbPg(pool), {
      orgId: ORG,
      contactId: CONTACT,
    });
    expect(returns).toHaveLength(1);
    expect(returns[0]!.situacao).toBe("cancelado");
    expect(returns[0]!.motivoDoCancelamento).toBe("desmarcado por uma pessoa da equipe");
  });

  it("canceling again does not rewrite the outcome", async () => {
    const db = criaRetornoDbPg(pool);
    const rows = JSON.parse(
      psql(`select json_agg(json_build_object('id', id)) from cron_jobs where organization_id='${ORG}';`),
    ) as Array<{ id: string }>;
    const id = rows[0]!.id;

    const r = await cancelaRetorno(
      db,
      { agora: new Date("2026-08-05T10:00:00Z") },
      { orgId: ORG, retornoId: id },
      { motivo: "tentando de novo" },
    );
    expect(r.ok).toBe(false);
    expect(
      psql(`select cancel_reason from cron_jobs where id = '${id}';`),
    ).toBe("desmarcado por uma pessoa da equipe");
  });
});

describe("the organization is in the query, not just the caller", () => {
  it("the return of one organization is not achieved by the other", async () => {


    const db = criaRetornoDbPg(pool);
    await pool.query(
      `update cron_jobs set enabled = true, cancelled_at = null, cancel_reason = null
        where organization_id = $1`,
      [ORG],
    );

    expect(await db.buscaRetornoVivo(ORG, CONTACT)).not.toBeNull();
    expect(await db.buscaRetornoVivo(ORG_B, CONTACT)).toBeNull();
    expect(await listaRetornos(db, { orgId: ORG_B, contactId: CONTACT })).toEqual([]);
  });
});

describe("the baseline delivers the columns to the clone (it is what the self-host applies)", () => {
  it("cancelled_at, cancel_reason and live return index exist", () => {
    expect(
      psql(`
        select string_agg(column_name, ',' order by column_name)
          from information_schema.columns
         where table_schema='public' and table_name='cron_jobs'
           and column_name in ('cancelled_at','cancel_reason');
      `),
    ).toBe("cancel_reason,cancelled_at");

    expect(
      psql(`select count(*) from pg_indexes where indexname = 'idx_cron_jobs_retorno_vivo';`),
    ).toBe("1");
  });
});
