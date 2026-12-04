import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import { enforceHolds } from "@/lib/agent-engine/edge/crm/session-watchdog";
import { claimJobs, enqueueJob, faltaParaOProximoJob } from "@/lib/agent-engine/queue/queue";

if (!process.env.TEST_DB_CONTAINER) throw new Error("Rode por pnpm test:db");
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 2,
});
const ORG = "23270000-0000-4000-8000-000000000001";
const NEIGHBOR = "23270000-0000-4000-8000-000000000002";
const CONTACT = "23270000-0000-4000-8000-000000000011";
const CONTACTNEIGHBOR = "23270000-0000-4000-8000-000000000012";
const CHANNEL = "23270000-0000-4000-8000-000000000021";
const OTHERNUMERO = "23270000-0000-4000-8000-000000000022";
const CANALNEIGHBOR = "23270000-0000-4000-8000-000000000023";
const CONVERSATION = "23270000-0000-4000-8000-000000000031";
const OTHERCONVERSATION = "23270000-0000-4000-8000-000000000032";
const ORGS = [ORG, NEIGHBOR];

beforeAll(async () => {
  for (const [id, slug] of [[ORG, "claim-hold-2327"], [NEIGHBOR, "claim-hold-vizinha-2327"]]) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Org do Hold LTDA', 'Org do Hold')`, [id, slug],
    );
  }
  for (const [id, org, phone] of [[CONTACT, ORG, "+5511900002327"], [CONTACTNEIGHBOR, NEIGHBOR, "+5511900002328"]]) {
    await pool.query(
      `insert into contacts (id, organization_id, name, phone_number) values ($1, $2, 'Contato sintético', $3)`,
      [id, org, phone],
    );
  }
  for (const [id, org] of [[CHANNEL, ORG], [OTHERNUMERO, ORG], [CANALNEIGHBOR, NEIGHBOR]]) {
    await pool.query(
      `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, status)
       values ($1, $2, $3, '\\x00'::bytea, 'WORKING')`, [id, org, `claim-hold-${id}`],
    );


    await pool.query(
      `insert into channel_knobs
         (organization_id, channel_session_id, window_start_hour, window_end_hour, timezone, allow_sunday)
       values ($1, $2, 0, 24, 'UTC', true)`, [org, id],
    );
  }
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id)
     values ($1, $3, $4, $5), ($2, $3, $4, $6)`,
    [CONVERSATION, OTHERCONVERSATION, ORG, CONTACT, CHANNEL, OTHERNUMERO],
  );
});

beforeEach(async () => {
  await pool.query(`update channel_sessions set status = 'WORKING' where organization_id = any($1::uuid[])`, [ORGS]);
  await pool.query(`delete from channel_session_health where organization_id = any($1::uuid[])`, [ORGS]);
});

afterEach(async () => {
  await pool.query(`delete from job_queue where organization_id = any($1::uuid[])`, [ORGS]);
});

afterAll(async () => {
  await pool.query(`delete from job_queue where organization_id = any($1::uuid[])`, [ORGS]);
  await pool.query(`delete from channel_session_health where organization_id = any($1::uuid[])`, [ORGS]);
  await pool.query(`delete from conversations where organization_id = any($1::uuid[])`, [ORGS]);
  await pool.query(`delete from channel_knobs where organization_id = any($1::uuid[])`, [ORGS]);
  await pool.query(`delete from channel_sessions where organization_id = any($1::uuid[])`, [ORGS]);
  await pool.query(`delete from contacts where organization_id = any($1::uuid[])`, [ORGS]);
  await pool.query(`delete from organizations where id = any($1::uuid[])`, [ORGS]);
  await pool.end();
});

async function hold(reason: string | null, active = true): Promise<void> {
  await pool.query(
    `insert into channel_session_health (organization_id, channel_session_id, status, health_hold_active, health_hold_reason)
     values ($1, $2, 'WORKING', $3, $4)
     on conflict (organization_id, channel_session_id)
     do update set health_hold_active = excluded.health_hold_active, health_hold_reason = excluded.health_hold_reason`,
    [ORG, CHANNEL, active, reason],
  );
}

async function job(kind: "inbound_turn" | "followup_turn", payload: Record<string, unknown>, priority = 100) {
  return (await enqueueJob(pool, ORG, { kind, leadId: CONTACT, payload, priority })).job;
}

const claim = () => claimJobs(pool, { workerId: "worker-claim-hold-2327", maxConcurrency: 4 });
const byConversation = (id = CONVERSATION) => ({ service_boundary: { conversation_id: id } });

describe("claim and clock before hold tick (#2327)", () => {
  it.each([
    ["payload direto", { channel_session_id: CHANNEL }],
    ["conversa real do atendimento", byConversation()],
  ])("does not claim follow-up under go-live (%s), does not waste attempt or spin clock", async (name, payload) => {
    await hold("go_live");
    const result = await job("followup_turn", payload);
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(0);
    expect(await claim()).toEqual([]);
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(86_400_000);
    const { rows } = await pool.query(`select status, attempts from job_queue where id = $1`, [result.id]);
    expect(rows[0]).toEqual({ status: "pending", attempts: 0 });
  });

  it("the response to the customer does not lag behind the follow-up retained in the same lane", async () => {
    await hold("go_live");
    await job("followup_turn", byConversation(), 1);
    const response = await job("inbound_turn", { channel_session_id: CHANNEL }, 100);
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(0);
    expect((await claim()).map((j) => j.id)).toEqual([response.id]);
  });

  it.each(["block_rate", "response_rate"])("hold %s also prevents the response", async (reason) => {
    await hold(reason);
    await job("followup_turn", byConversation());
    await job("inbound_turn", { channel_session_id: CHANNEL });
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(0);
    expect(await claim()).toEqual([]);
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(86_400_000);
  });

  it("channel off the air prevents both shifts even without a health line", async () => {
    await pool.query(`update channel_sessions set status = 'STOPPED' where id = $1`, [CHANNEL]);
    await job("followup_turn", byConversation());
    await job("inbound_turn", { channel_session_id: CHANNEL });
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(0);
    expect(await claim()).toEqual([]);
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(86_400_000);
  });

  it("holding a number does not silence the conversation of the same contact on another number", async () => {
    await hold("go_live");
    await job("followup_turn", byConversation(), 1);
    const released = await job("followup_turn", byConversation(OTHERCONVERSATION), 100);
    expect((await claim()).map((j) => j.id)).toEqual([released.id]);
  });

  it("one organization's hold does not block the neighbor's channel", async () => {
    await hold("go_live");
    await job("followup_turn", byConversation());
    const neighbor = (await enqueueJob(pool, NEIGHBOR, {
      kind: "followup_turn", leadId: CONTACTNEIGHBOR, payload: { channel_session_id: CANALNEIGHBOR },
    })).job;
    expect((await claim()).map((j) => j.id)).toEqual([neighbor.id]);
  });

  it("a malformed conversation id does not abort the claim for the entire installation", async () => {
    await hold("go_live");
    const withoutChannel = await job("followup_turn", byConversation("nao-e-uuid"));
    expect((await claim()).map((j) => j.id)).toEqual([withoutChannel.id]);
  });

  it("retained returns spaced when the watchdog releases the number", async () => {
    await hold("go_live");
    for (let i = 0; i < 3; i++) await job("followup_turn", byConversation());
    expect((await enforceHolds(pool)).held).toBe(3);
    await hold(null, false);
    expect((await enforceHolds(pool)).released).toBe(3);
    const { rows } = await pool.query<{ run_after: Date; payload: Record<string, unknown> }>(
      `select run_after, payload from job_queue where organization_id = $1 order by run_after`, [ORG],
    );
    expect(rows[1]!.run_after.getTime() - rows[0]!.run_after.getTime()).toBe(5 * 60_000);
    expect(rows[2]!.run_after.getTime() - rows[1]!.run_after.getTime()).toBe(5 * 60_000);
    expect(rows.every((j) => !("held_run_after" in j.payload) && !("held_channel_session_id" in j.payload))).toBe(true);
  });

  it("holds on claim and releases spaced even when the warning is resolved before the next tick", async () => {
    await hold("go_live");
    for (let i = 0; i < 3; i++) await job("followup_turn", byConversation());
    expect(await claim()).toEqual([]);
    const retainedLocal = await pool.query<{ retido: boolean; attempts: number }>(
      `select run_after = 'infinity' and payload ? 'held_run_after'
              and payload->>'held_channel_session_id' = $2 as retido, attempts
         from job_queue where organization_id = $1`, [ORG, CHANNEL],
    );
    expect(retainedLocal.rows).toHaveLength(3);
    expect(retainedLocal.rows.every((j) => j.retido && j.attempts === 0)).toBe(true);
    await expect(faltaParaOProximoJob(pool)).resolves.toBe(86_400_000);



    await hold(null, false);
    expect((await enforceHolds(pool)).released).toBe(3);
    const { rows } = await pool.query<{ run_after: Date }>(
      `select run_after from job_queue where organization_id = $1 order by run_after`, [ORG],
    );
    expect(rows[1]!.run_after.getTime() - rows[0]!.run_after.getTime()).toBe(5 * 60_000);
    expect(rows[2]!.run_after.getTime() - rows[1]!.run_after.getTime()).toBe(5 * 60_000);
  });

  it("a line under hold blocked by another connection does not block the healthy claim", async () => {
    await hold("go_live");
    const retained = await job("followup_turn", byConversation(), 1);
    const saudavel = await job("followup_turn", byConversation(OTHERCONVERSATION), 100);
    const lock = await pool.connect();
    const competitor = new pg.Pool({ ...pool.options, max: 1, statement_timeout: 750 });
    try {
      await lock.query("begin");
      await lock.query("select id from job_queue where id = $1 for update", [retained.id]);
      const jobs = await claimJobs(competitor, { workerId: "worker-vizinho-2327", maxConcurrency: 4 });
      expect(jobs.map((j) => j.id)).toEqual([saudavel.id]);
    } finally {
      await lock.query("rollback");
      lock.release();
      await competitor.end();
    }
  });
});
