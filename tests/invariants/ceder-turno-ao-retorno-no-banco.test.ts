import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { shouldYieldTurnToCallback } from "@/lib/followup/ceder-turno-ao-retorno";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

afterAll(async () => {
  await pool.end();
});



const GRAPH = {
  nodes: [
    { id: "t1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
    { id: "e1", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [{ id: "t1-e1", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
};

const RETURN = { kind: "inbound_after_silence", params: { threshold_minutes: 60 } };
const MANUAL = { kind: "manual" };

interface Scenario {
  org: string;
  contactId: string;
  conversationId: string;
  messageId: string;
  pointerRetorno: string;
  versionId: string;
}

async function seedPointer(org: string, versionId: string, triggerConfig: unknown): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id, trigger_config)
     values ($1, $2, 'active', $3, $4) returning id`,
    [org, `ceder-${randomUUID()}`, versionId, JSON.stringify(triggerConfig)],
  );
  return rows[0]!.id;
}


async function seedScenario(): Promise<Scenario> {
  const org = randomUUID();
  const name = `ceder-turno-${org.slice(0, 8)}`;


  await pool.query(`insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4)`, [
    org,
    name,
    name,
    name,
  ]);
  const { rows: ct } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name) values ($1, 'Cliente que voltou') returning id`,
    [org],
  );
  const contactId = ct[0]!.id;
  const { rows: ss } = await pool.query<{ id: string }>(
    `insert into channel_sessions (organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'WORKING', '\\x00'::bytea) returning id`,
    [org, `ceder-${randomUUID()}`],
  );
  const sessionId = ss[0]!.id;
  const { rows: cv } = await pool.query<{ id: string }>(
    `insert into conversations (organization_id, contact_id, channel_session_id, status, is_group, last_inbound_at)
     values ($1, $2, $3, 'open', false, now() - interval '10 minutes') returning id`,
    [org, contactId, sessionId],
  );
  const conversationId = cv[0]!.id;
  const messageId = randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                           type, direction, status, body, sent_via, sent_at, created_at)
     values ($1, $2, $3, $4, $5, 'text', 'inbound', 'received', 'voltei', 'external_device',
             now() - interval '10 minutes', now() - interval '10 minutes')`,
    [messageId, org, conversationId, sessionId, contactId],
  );
  const { rows: vs } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [org, JSON.stringify(GRAPH)],
  );
  const versionId = vs[0]!.id;
  const pointerReturn = await seedPointer(org, versionId, RETURN);
  return { org, contactId, conversationId, messageId, pointerRetorno: pointerReturn, versionId };
}


async function seedRegistration(c: Scenario, pointerId: string, minutesAgo: number): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, conversation_id, current_node_id, status,
        next_eval_at, started_at)
     values ($1, $2, $3, $4, $5, 't1', 'active', now(),
             now() - make_interval(mins => $6::int))
     returning id`,
    [c.org, pointerId, c.versionId, c.contactId, c.conversationId, minutesAgo],
  );
  return rows[0]!.id;
}

function ceder(c: Scenario): Promise<boolean> {
  return shouldYieldTurnToCallback(pool, {
    organizationId: c.org,
    contactId: c.contactId,
    conversationId: c.conversationId,
    messageId: c.messageId,
  });
}

describe("mustCederTurnoAoRetorno — the SQL of the living against real Postgres", () => {
  it("return subscription born AFTER the message, still without the subscription event → yields", async () => {
    const c = await seedScenario();
    await seedRegistration(c, c.pointerRetorno, 5);
    expect(await ceder(c)).toBe(true);
  });

  it("return inscription born BEFORE message → other flow in slot, does not yield", async () => {
    const c = await seedScenario();
    await seedRegistration(c, c.pointerRetorno, 20);
    expect(await ceder(c)).toBe(false);
  });

  it("living registration of a pointer that is NOT a return, born later → does not yield", async () => {
    const c = await seedScenario();
    const manual = await seedPointer(c.org, c.versionId, MANUAL);
    await seedRegistration(c, manual, 5);
    expect(await ceder(c)).toBe(false);
  });

  it("subscription event with the message_id of this message → gives in, even with the oldest subscription", async () => {
    const c = await seedScenario();
    const enrollmentId = await seedRegistration(c, c.pointerRetorno, 20);
    await pool.query(
      `insert into followup_enrollment_events (organization_id, enrollment_id, node_id, event_type, payload)
       values ($1, $2, 't1', 'enrolled_by_inbound_after_silence', $3)`,
      [c.org, enrollmentId, JSON.stringify({ message_id: c.messageId })],
    );
    expect(await ceder(c)).toBe(true);
  });
});
