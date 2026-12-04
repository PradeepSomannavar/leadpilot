import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { enqueueJob } from "@/lib/agent-engine/queue/queue";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0be7a70a-0000-4000-8000-000000000001";
const CONTACT = "0be7a70a-0000-4000-8000-000000000002";

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-operador-teste', 'Org Operador LTDA', 'Org Operador')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Lead do Operador', '+5511900000911')
     on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from contacts where id = $1", [CONTACT]);
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("Operator shift schema", () => {
  it("accepts kind 'operator_turn' with contact — the path the runtime uses", async () => {
    const { job } = await enqueueJob(pool, ORG, {
      leadId: CONTACT,
      kind: "operator_turn",
      payload: { conversation_id: "0be7a70a-0000-4000-8000-000000000003" },
    });
    expect(job.kind).toBe("operator_turn");
    expect(job.contact_id).toBe(CONTACT);
  });

  it("REJECT contactless 'operator_turn' — operating without knowing about who is meaningless", async () => {
    await expect(
      pool.query(
        `insert into job_queue (organization_id, contact_id, kind, payload) values ($1, null, 'operator_turn', '{}')`,
        [ORG],
      ),
    ).rejects.toThrow(/job_queue_turn_needs_contact|violates check constraint/i);
  });

  it("dedup by source_event_id: the same Conversator turn does not generate two Operators", async () => {
    const source = "0be7a70a-0000-4000-8000-00000000000f";
    const a = await enqueueJob(pool, ORG, {
      leadId: CONTACT,
      kind: "operator_turn",
      sourceEventId: source,
      payload: {},
    });
    const b = await enqueueJob(pool, ORG, {
      leadId: CONTACT,
      kind: "operator_turn",
      sourceEventId: source,
      payload: {},
    });
    expect(b.deduped).toBe(true);
    expect(b.job.id).toBe(a.job.id);
  });

  it("the role config exists in the published version, and appears OFF", async () => {


    const { rows } = await pool.query<{ column_name: string; column_default: string | null; is_nullable: string }>(
      `select column_name, column_default, is_nullable
         from information_schema.columns
        where table_name = 'ai_agent_versions'
          and column_name in ('operator_enabled', 'operator_model')
        order by column_name`,
    );
    expect(rows.map((r) => r.column_name)).toEqual(["operator_enabled", "operator_model"]);
    expect(rows[0]!.column_default).toContain("false");


    expect(rows[1]!.is_nullable).toBe("YES");
  });

  it("old types are still accepted — the list GROWS, never replaces", async () => {


    const { job } = await enqueueJob(pool, ORG, {
      leadId: CONTACT,
      kind: "inbound_turn",
      payload: {},
    });
    expect(job.kind).toBe("inbound_turn");
    const withoutContact = await enqueueJob(pool, ORG, { kind: "watchdog", payload: {} });
    expect(withoutContact.job.kind).toBe("watchdog");
  });
});
