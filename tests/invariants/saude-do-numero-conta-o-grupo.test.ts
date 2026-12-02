import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { computeSessionRates } from "@/lib/agent-engine/health/circuit";

import { seedGov, GOV_ORG, GOV_SESSION } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 3,
});

const WINDOW_MS = 60 * 60 * 1000;

async function contact(name: string): Promise<string> {
  const id = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,$3)", [
    id,
    GOV_ORG,
    name,
  ]);
  return id;
}

async function conversation(contactId: string, group: boolean): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into conversations(id,organization_id,contact_id,channel_session_id,channel,status,is_group,group_chat_id)
     values($1,$2,$3,$4,'whatsapp','open',$5,$6)`,
    [id, GOV_ORG, contactId, GOV_SESSION, group, group ? `${id}@g.us` : null],
  );
  return id;
}


async function send(contactId: string, status: "accepted" | "vetoed"): Promise<void> {
  const jobId = randomUUID();
  await pool.query(
    `insert into job_queue (id, organization_id, contact_id, kind, payload, status, attempts)
     values ($1,$2,$3,'inbound_turn','{}','done',1)`,
    [jobId, GOV_ORG, contactId],
  );
  await pool.query(
    `insert into send_ledger (organization_id, contact_id, job_id, seq, body_hash, status)
     values ($1,$2,$3,1,'hash',$4)`,
    [GOV_ORG, contactId, jobId, status],
  );
}


async function inbound(contactId: string): Promise<void> {
  await pool.query(
    `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload)
     values ($1,'ai_agent.dispatch_requested','message',$2,$3)`,
    [
      GOV_ORG,
      randomUUID(),
      { channel_session_id: GOV_SESSION, contact_id: contactId },
    ],
  );
}

beforeAll(async () => {
  await seedGov();
  const oneToOne = await contact("Contato 1:1");
  const ofGroup = await contact("Contato do grupo");
  const ofOtherNumber = await contact("Contato de outro número");
  await conversation(oneToOne, false);
  await conversation(ofGroup, true);


  for (const [ct, status] of [
    [oneToOne, "accepted"],
    [oneToOne, "vetoed"],
    [ofGroup, "accepted"],
    [ofGroup, "vetoed"],
    [ofOtherNumber, "accepted"],
  ] as const) {
    await send(ct, status);
  }
  await inbound(oneToOne);
  await inbound(ofGroup);
});

afterAll(async () => {
  await pool.end();
});

it("#2729 — all four counts include group submissions from the SAME session", async () => {
  const rates = await computeSessionRates(pool, GOV_ORG, GOV_SESSION, WINDOW_MS);
  expect(rates).toEqual({
    totalSends: 4,
    blockedSends: 2,
    sentLeads: 2,
    respondedLeads: 2,
  });
});
