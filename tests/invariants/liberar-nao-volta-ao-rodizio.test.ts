import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";

import { runRoutingWorker } from "@/lib/routing/worker";
import { createAdminClient } from "@/lib/supabase/admin";

import { routingPgSupabase } from "../support/routing-pg-supabase";
import {
  GOV_AGENT_A as ana,
  GOV_MANAGER as manager,
  GOV_ORG as org,
  GOV_SESSION as channel,
  seedGov,
} from "./gov-helpers";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));

const pool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`, max: 5 });
const query = (text: string, args: unknown[] = []) => pool.query(text, args);


async function userLocal(user: string, text: string, args: unknown[] = []) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, aal: "aal1" })]);
    const result = await c.query(text, args);
    await c.query("commit");
    return result;
  } catch (error) {
    await c.query("rollback");
    throw error;
  } finally {
    c.release();
  }
}

const CONTACTCLIENTE = "eeeeeeee-5555-4000-8000-000000000001";
const CONTACTFORNECEDOR = "eeeeeeee-5555-4000-8000-000000000002";
const CONTACTFECHADA = "eeeeeeee-5555-4000-8000-000000000003";
const CONTACTORFA = "eeeeeeee-5555-4000-8000-000000000004";
const CONV_CUSTOMER = "eeeeeeee-6666-4000-8000-000000000001";
const CONV_PROVIDER = "eeeeeeee-6666-4000-8000-000000000002";
const CONV_CLOSED = "eeeeeeee-6666-4000-8000-000000000003";
const CONV_ORPHAN = "eeeeeeee-6666-4000-8000-000000000004";

const conversation = async (id: string) =>
  (
    await query(
      "select assigned_to_user_id, assignee_kind, status from conversations where organization_id=$1 and id=$2",
      [org, id],
    )
  ).rows[0] as { assigned_to_user_id: string | null; assignee_kind: string | null; status: string };


const requests = async (id: string) =>
  Number(
    (
      await query(
        "select count(*)::int as n from event_log where organization_id=$1 and entity_id=$2 and event_type='conversation.routing_requested'",
        [org, id],
      )
    ).rows[0].n,
  );

const eventOf = async (id: string) =>
  (
    await query(
      "select status, metadata from event_log where organization_id=$1 and entity_id=$2 and event_type='conversation.routing_requested' order by created_at desc limit 1",
      [org, id],
    )
  ).rows[0] as { status: string; metadata: Record<string, unknown> } | undefined;


async function runWorker() {
  const adapter = routingPgSupabase(pool);
  vi.mocked(createAdminClient).mockReturnValue(adapter.client as never);
  const resultLocal = await runRoutingWorker({ now: new Date() });
  expect(adapter.errors).toEqual([]);
  return resultLocal;
}

beforeAll(() => seedGov());
afterAll(() => pool.end());

beforeEach(async () => {
  await query("update user_organizations set revoked_at=null, role='agent' where organization_id=$1 and user_id=$2", [
    org,
    ana,
  ]);
  await query("delete from channel_routing_policies where organization_id=$1", [org]);
  await query(
    `update organizations set settings=jsonb_set(coalesce(settings,'{}'::jsonb),'{routing}','{"mode":"round_robin"}')
      where id=$1`,
    [org],
  );
  await query(
    `insert into attendant_availability(organization_id,user_id,is_available,capacity,schedule)
       values($1,$2,true,4,'{}') on conflict(organization_id,user_id) do update set is_available=true,capacity=4,schedule='{}'`,
    [org, ana],
  );
  await userLocal(manager, "select public.fn_set_channel_routing($1,$2,$3,false)", [org, channel, [ana]]);

  await query(


    `insert into public.contacts (id, organization_id, display_name, contact_type) values
       ($1,$5,'Liberar Cliente','cliente'),
       ($2,$5,'Liberar Fornecedor','fornecedor'),
       ($3,$5,'Liberar Fechada','cliente'),
       ($4,$5,'Liberar Orfa','cliente')
     on conflict (id) do update set contact_type=excluded.contact_type`,
    [CONTACTCLIENTE, CONTACTFORNECEDOR, CONTACTFECHADA, CONTACTORFA, org],
  );

  await query(
    `insert into public.conversations
       (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assignee_kind, assigned_at)
     values
       ($1,$5,$6,$10,'claimed',$11,'user',now()),
       ($2,$5,$7,$10,'claimed',$11,'user',now()),
       ($3,$5,$8,$10,'closed',null,null,null),
       ($4,$5,$9,$10,'open',null,null,null)
     on conflict (id) do update set contact_id=excluded.contact_id, status=excluded.status,
       assigned_to_user_id=excluded.assigned_to_user_id, assignee_kind=excluded.assignee_kind,
       assigned_at=excluded.assigned_at, metadata='{}'::jsonb`,
    [
      CONV_CUSTOMER,
      CONV_PROVIDER,
      CONV_CLOSED,
      CONV_ORPHAN,
      org,
      CONTACTCLIENTE,
      CONTACTFORNECEDOR,
      CONTACTFECHADA,
      CONTACTORFA,
      channel,
      ana,
    ],
  );

  await query("delete from event_log where organization_id=$1 and event_type='conversation.routing_requested'", [org]);
});

describe("'Release' does not return conversation to rotation (#3937)", () => {
  it("customer: release removes the owner and DOES NOT create an order; the worker has nothing to drain", async () => {


    await query("select public.fn_conversation_assign($1,$2,null,'release')", [org, CONV_CUSTOMER]);

    expect(await conversation(CONV_CUSTOMER)).toMatchObject({
      assigned_to_user_id: null,
      assignee_kind: null,
      status: "open",
    });


    expect(await requests(CONV_CUSTOMER)).toBe(0);

    const resultLocal = await runWorker();
    expect(resultLocal.batch_size).toBe(0);
    expect(resultLocal.outcomes.assigned).toBe(0);
    expect(resultLocal.outcomes.requeued_no_eligible).toBe(0);
  });

  it("supplier: the same port does not request, and the INPUT port continues to refuse", async () => {
    await query("select public.fn_conversation_assign($1,$2,null,'release')", [org, CONV_PROVIDER]);
    expect(await requests(CONV_PROVIDER)).toBe(0);

    await query("select public.fn_request_channel_routing($1,$2)", [org, CONV_PROVIDER]);
    expect(await eventOf(CONV_PROVIDER)).toMatchObject({ status: "pending" });

    const resultLocal = await runWorker();

    expect(resultLocal.outcomes.assigned).toBe(0);
    expect(resultLocal.outcomes.skipped_contato_fornecedor).toBe(1);
    expect(await conversation(CONV_PROVIDER)).toMatchObject({
      assigned_to_user_id: null,
      assignee_kind: null,
      status: "open",
    });

    expect(await eventOf(CONV_PROVIDER)).toMatchObject({ status: "done" });
  });

  it("reopening continues to require rotation — the new ruler did not turn off the entrance", async () => {
    await query("update public.conversations set status='open' where organization_id=$1 and id=$2", [org, CONV_CLOSED]);

    const event = await eventOf(CONV_CLOSED);
    expect(event).toMatchObject({ status: "pending" });
    expect(event?.metadata).toBeTruthy();

    const resultLocal = await runWorker();
    expect(resultLocal.outcomes.assigned).toBe(1);
    expect(await conversation(CONV_CLOSED)).toMatchObject({ assigned_to_user_id: ana, status: "claimed" });
  });

  it("number waiting for AI (#3966): release does not ask, and the transition to human afterwards continues to ask", async () => {


    await query("update channel_routing_policies set ai_wait_minutes=60 where organization_id=$1 and channel_session_id=$2", [
      org,
      channel,
    ]);

    await query("select public.fn_conversation_assign($1,$2,null,'release')", [org, CONV_CUSTOMER]);
    expect(await requests(CONV_CUSTOMER)).toBe(0);


    await query("update public.conversations set last_handoff_at=now() where organization_id=$1 and id=$2", [
      org,
      CONV_CUSTOMER,
    ]);
    expect(await eventOf(CONV_CUSTOMER)).toMatchObject({ status: "pending" });
  });

  it("team availability/capacity continues to wake up the conversation without an owner", async () => {
    expect(await requests(CONV_ORPHAN)).toBe(0);



    await query("update attendant_availability set capacity=5 where organization_id=$1 and user_id=$2", [org, ana]);

    expect(await eventOf(CONV_ORPHAN)).toMatchObject({ status: "pending" });
  });
});
