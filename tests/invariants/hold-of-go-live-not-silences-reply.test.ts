import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { enforceHolds } from "@/lib/agent-engine/edge/crm/session-watchdog";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0be7a70a-2580-4000-8000-000000000101";
const CONTACT = "0be7a70a-2580-4000-8000-000000000102";
const SESSION = "0be7a70a-2580-4000-8000-000000000103";
const CONVERSATION = "0be7a70a-2580-4000-8000-000000000104";

const SESSIONB = "0be7a70a-2580-4000-8000-000000000105";
const CONVERSATION_B = "0be7a70a-2580-4000-8000-000000000106";

async function enfileirar(kind: "inbound_turn" | "followup_turn", alreadyRetained = false): Promise<void> {
  const payload = alreadyRetained
    ? `jsonb_build_object('channel_session_id', $2::text, 'held_run_after', to_jsonb(now()))`
    : `jsonb_build_object('channel_session_id', $2::text)`;
  await pool.query(
    `insert into job_queue (organization_id, contact_id, kind, payload, status, run_after)
     values ($1, $3, $4, ${payload}, 'pending', ${alreadyRetained ? "'infinity'" : "now()"})`,
    [ORG, SESSION, CONTACT, kind],
  );
}


async function enfileirarFollowupOfConversation(conversation: string = CONVERSATION): Promise<void> {
  await pool.query(
    `insert into job_queue (organization_id, contact_id, kind, payload, status, run_after)
     values ($1, $2, 'followup_turn',
             jsonb_build_object('service_boundary', jsonb_build_object('conversation_id', $3::text)),
             'pending', now())`,
    [ORG, CONTACT, conversation],
  );
}

async function state(): Promise<Record<string, { retido: boolean }>> {
  const { rows } = await pool.query<{ kind: string; retido: boolean }>(
    `select kind, (payload ? 'held_run_after') as retido
     from job_queue where organization_id = $1`,
    [ORG],
  );
  return Object.fromEntries(rows.map((r) => [r.kind, { retido: r.retido }]));
}

async function health(opts: {
  ativo: boolean;
  razao: string | null;
  statusDaSessao?: string;
}): Promise<void> {
  await pool.query(`update channel_sessions set status = $2 where id = $1`, [
    SESSION,
    opts.statusDaSessao ?? "WORKING",
  ]);
  await pool.query(
    `insert into channel_session_health (organization_id, channel_session_id, status, health_hold_active, health_hold_reason)
     values ($1, $2, 'WORKING', $3, $4)
     on conflict (organization_id, channel_session_id)
     do update set health_hold_active = excluded.health_hold_active,
                   health_hold_reason = excluded.health_hold_reason`,
    [ORG, SESSION, opts.ativo, opts.razao],
  );
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-hold-go-live', 'Org Hold LTDA', 'Org Hold') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Lead do Hold', '+5511900000101') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, status)
     values ($1, $2, 'sessao-hold', '\\x00'::bytea, 'WORKING') on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, status)
     values ($1, $2, 'sessao-hold-b', '\\x00'::bytea, 'WORKING') on conflict (id) do nothing`,
    [SESSIONB, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id)
     values ($1, $2, $3, $4), ($5, $2, $3, $6) on conflict (id) do nothing`,
    [CONVERSATION, ORG, CONTACT, SESSION, CONVERSATION_B, SESSIONB],
  );
});

afterEach(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
});

afterAll(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from channel_session_health where organization_id = $1", [ORG]);
  await pool.query("delete from conversations where id = any($1::uuid[])", [[CONVERSATION, CONVERSATION_B]]);
  await pool.query("delete from channel_sessions where id = any($1::uuid[])", [[SESSION, SESSIONB]]);
  await pool.query("delete from contacts where id = $1", [CONTACT]);
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("enforceHolds under go-live hold", () => {
  it("withholds follow-up and LET’S respond to the customer", async () => {
    await health({ ativo: true, razao: "go_live" });
    await enfileirar("inbound_turn");
    await enfileirar("followup_turn");

    const { held } = await enforceHolds(pool);

    expect(held).toBe(1);
    expect(await state()).toEqual({
      inbound_turn: { retido: false },
      followup_turn: { retido: true },
    });
  });

  it("RELEASES response that was retained by the old rule (clone that updates)", async () => {
    await health({ ativo: true, razao: "go_live" });
    await enfileirar("inbound_turn", true);
    await enfileirar("followup_turn", true);

    const { released } = await enforceHolds(pool);

    expect(released).toBe(1);
    expect(await state()).toEqual({
      inbound_turn: { retido: false },
      followup_turn: { retido: true },
    });
  });
});

describe("enforceHolds on holds that are NOT go-live", () => {
  it("degraded number (block_rate) continues to hold both", async () => {


    await health({ ativo: true, razao: "block_rate" });
    await enfileirar("inbound_turn");
    await enfileirar("followup_turn");

    const { held } = await enforceHolds(pool);

    expect(held).toBe(2);
    expect(await state()).toEqual({
      inbound_turn: { retido: true },
      followup_turn: { retido: true },
    });
  });

  it("off-air channel holds both, even without health hold", async () => {
    await health({ ativo: false, razao: null, statusDaSessao: "STOPPED" });
    await enfileirar("inbound_turn");
    await enfileirar("followup_turn");

    const { held } = await enforceHolds(pool);

    expect(held).toBe(2);
    expect(await state()).toEqual({
      inbound_turn: { retido: true },
      followup_turn: { retido: true },
    });
  });

  it("without hold and with an on-air channel, nothing is held back and what was stuck comes back", async () => {
    await health({ ativo: false, razao: null });
    await enfileirar("inbound_turn", true);
    await enfileirar("followup_turn", true);

    const { held, released } = await enforceHolds(pool);

    expect(held).toBe(0);
    expect(released).toBe(2);
    expect(await state()).toEqual({
      inbound_turn: { retido: false },
      followup_turn: { retido: false },
    });
  });
});

describe("follow-up that does not include the channel in the payload", () => {
  it("is retained by the conversation channel and comes back clean when the number is released", async () => {
    await health({ ativo: true, razao: "go_live" });
    await enfileirarFollowupOfConversation();

    expect((await enforceHolds(pool)).held).toBe(1);
    expect(await state()).toEqual({ followup_turn: { retido: true } });

    await health({ ativo: false, razao: null });
    expect((await enforceHolds(pool)).released).toBe(1);
    const { rows } = await pool.query<{ payload: Record<string, unknown> }>(
      "select payload from job_queue where organization_id = $1",
      [ORG],
    );

    expect(Object.keys(rows[0]!.payload)).toEqual(["service_boundary"]);
  });

  it("does not retain follow-up of the conversation from ANOTHER number, which is healthy", async () => {
    await health({ ativo: true, razao: "go_live" });
    await enfileirarFollowupOfConversation(CONVERSATION_B);

    expect((await enforceHolds(pool)).held).toBe(0);
    expect(await state()).toEqual({ followup_turn: { retido: false } });
  });
});
