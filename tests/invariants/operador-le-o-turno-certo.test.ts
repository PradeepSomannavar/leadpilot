import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createOperatorTurnHandler,
  lerDeclaracaoDoTurno,
} from "@/lib/agent-engine/agent/operator-turn";
import type { InboundTurnDeps } from "@/lib/agent-engine/agent/inbound-turn";
import type { JobRow } from "@/lib/agent-engine/queue/queue";
import type { Logger } from "@/lib/agent-engine/obs/logger";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0be7a70d-0000-4000-8000-000000000001";
const CONTACT = "0be7a70d-0000-4000-8000-000000000002";
const SESSION = "0be7a70d-0000-4000-8000-000000000003";
const CONV = "0be7a70d-0000-4000-8000-000000000004";
const AGENT = "0be7a70d-0000-4000-8000-000000000005";
const VERSION = "0be7a70d-0000-4000-8000-000000000006";

const J_1 = "0be7a70d-0000-4000-8000-00000000000a";

const J_2 = "0be7a70d-0000-4000-8000-00000000000b";

const WITH_PROMISE = {
  intencoes: [{ o_que: "quer confirmar horário", evidencia: "dá terça?" }],
  promessas: [{ o_que: "confirmo o horário e te aviso", prazo: null }],
  nada_a_declarar: false,
};
const WITHOUTNADA = { intencoes: [], promessas: [], nada_a_declarar: true };

function fakeLogger(): Logger {
  return { info: () => {}, warn: () => {}, error: () => {} };
}

function fakeDeps(): InboundTurnDeps {
  return {
    crmCfg: { supabase: createClient("http://127.0.0.1", "test-key") },
    llmCfg: {},
    knobs: {
      historyLimit: 20,
      maxContextTokens: 1_000,
      notesIndexMaxTokens: 500,
      maxSteps: 6,
      queuedRetryDelayMs: 1_000,
      breaker: {
        exactFailureWarn: 2,
        exactFailureBlock: 4,
        sameToolFailureWarn: 3,
        sameToolFailureHalt: 6,
        noProgressWarn: 2,
        noProgressBlock: 4,
      },
    },
    log: fakeLogger(),
  };
}

function jobOfOperador(originJobId: string): JobRow {
  return {
    id: "0be7a70d-0000-4000-8000-0000000000cc",
    organization_id: ORG,
    contact_id: CONTACT,
    kind: "operator_turn",
    source_event_id: null,
    payload: { conversation_id: CONV, origin_job_id: originJobId, agent_id: AGENT },
    status: "running",
    priority: 100,
    run_after: new Date(),
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    locked_by: "test-worker",
    locked_at: new Date(),
    created_at: new Date(),
  };
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-turno-certo', 'Org Turno Certo', 'Org Turno Certo')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'turno-certo-session', 'WORKING', '\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Lead do Turno', '+5511900000913') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false) on conflict (id) do nothing`,
    [CONV, ORG, CONTACT, SESSION],
  );
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt)
     values ($1, $2, 'Agente do turno', 'system') on conflict (id) do nothing`,
    [AGENT, ORG],
  );
  await pool.query(
    `insert into ai_agent_versions
       (id, organization_id, agent_id, version_number, system_prompt, provider, model,
        channel_session_id, status, operator_enabled)
     values ($1, $2, $3, 1, 'system', 'anthropic', 'claude-sonnet-4-6', $4, 'published', true)
     on conflict (id) do nothing`,
    [VERSION, ORG, AGENT, SESSION],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [VERSION, AGENT]);
});

beforeEach(async () => {
  await pool.query(`delete from agent_inbox_items where organization_id = $1`, [ORG]);
  await pool.query(`delete from lead_checkpoints where organization_id = $1`, [ORG]);
  await pool.query(`delete from job_queue where organization_id = $1`, [ORG]);


  for (const id of [J_1, J_2]) {
    await pool.query(
      `insert into job_queue (id, organization_id, contact_id, kind, payload)
       values ($1, $2, $3, 'inbound_turn', '{}')`,
      [id, ORG, CONTACT],
    );
  }
  await pool.query(
    `insert into lead_checkpoints (organization_id, contact_id, job_id, rolling_summary, declaracao)
     values ($1, $2, $3, 'prometeu confirmar', $4::jsonb)`,
    [ORG, CONTACT, J_1, JSON.stringify(WITH_PROMISE)],
  );
  await pool.query(
    `insert into lead_checkpoints (organization_id, contact_id, job_id, rolling_summary, declaracao)
     values ($1, $2, $3, 'nada novo', $4::jsonb)`,
    [ORG, CONTACT, J_2, JSON.stringify(WITHOUTNADA)],
  );
});

afterAll(async () => {
  await pool.query(`delete from organizations where id = $1`, [ORG]);
  await pool.end();
});

describe("the Operator's reading is by the shift key", () => {
  it("THE KEY CHANGES THE ANSWER — same lead, two turns, two statements", async () => {


    const ofJ1 = await lerDeclaracaoDoTurno(pool, ORG, CONTACT, J_1);
    const ofJ2 = await lerDeclaracaoDoTurno(pool, ORG, CONTACT, J_2);

    expect(ofJ1.declaracao?.promessas).toHaveLength(1);
    expect(ofJ1.declaracao?.nada_a_declarar).toBe(false);
    expect(ofJ2.declaracao?.nada_a_declarar).toBe(true);
    expect(ofJ2.declaracao?.promessas).toHaveLength(0);
  });

  it("turn that has not closed has no checkpoint — and this leads to RUNNING, not jumping", async () => {
    const orphan = "0be7a70d-0000-4000-8000-0000000000ff";
    await pool.query(
      `insert into job_queue (id, organization_id, contact_id, kind, payload)
       values ($1, $2, $3, 'inbound_turn', '{}')`,
      [orphan, ORG, CONTACT],
    );
    const r = await lerDeclaracaoDoTurno(pool, ORG, CONTACT, orphan);
    expect(r.houveCheckpoint).toBe(false);


    expect(r.declaracao).toBeNull();
  });

  it("CALL SITE uses the key — the actual handler acts on the turn that originated it", async () => {
    await createOperatorTurnHandler(fakeDeps())(jobOfOperador(J_1), pool, { workerId: "t" });

    const { rows } = await pool.query<{ n: string }>(
      `select count(*)::text as n from agent_inbox_items
        where organization_id = $1 and kind = 'promise_unfulfilled'`,
      [ORG],
    );
    expect(
      rows[0]?.n,
      "o handler não viu a promessa de J1 — ele leu o checkpoint de outro turno",
    ).toBe("1");
  });

  it("VACUITY GUARD — pointed at J2, the same handler DOES NOT open a warning", async () => {


    await createOperatorTurnHandler(fakeDeps())(jobOfOperador(J_2), pool, { workerId: "t" });

    const { rows } = await pool.query<{ n: string }>(
      `select count(*)::text as n from agent_inbox_items
        where organization_id = $1 and kind = 'promise_unfulfilled'`,
      [ORG],
    );
    expect(rows[0]?.n).toBe("0");
  });
});
