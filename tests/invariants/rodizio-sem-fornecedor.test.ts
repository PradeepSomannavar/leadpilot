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

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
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

const PROVIDER = "dddddddd-3333-4000-8000-000000000001";
const CUSTOMER = "dddddddd-3333-4000-8000-000000000002";
const PROVIDER_PERSONAL = "dddddddd-3333-4000-8000-000000000003";
const CONV_PROVIDER = "dddddddd-4444-4000-8000-000000000001";
const CONV_CUSTOMER = "dddddddd-4444-4000-8000-000000000002";
const CONV_PROVIDER_PERSONAL = "dddddddd-4444-4000-8000-000000000003";

const conversation = async (id: string) =>
  (
    await query(
      "select assigned_to_user_id, assignee_kind, status from conversations where organization_id=$1 and id=$2",
      [org, id],
    )
  ).rows[0] as { assigned_to_user_id: string | null; assignee_kind: string | null; status: string };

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
    `insert into public.contacts (id, organization_id, display_name, contact_type, is_personal) values
       ($1,$4,'Rodizio Fornecedor','fornecedor',false),
       ($2,$4,'Rodizio Cliente','cliente',false),
       ($3,$4,'Rodizio Fornecedor Pessoal','fornecedor',true)
     on conflict (id) do update set contact_type=excluded.contact_type, is_personal=excluded.is_personal`,
    [PROVIDER, CUSTOMER, PROVIDER_PERSONAL, org],
  );
  await query(
    `insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
       ($1,$4,$5,$7,'open'),
       ($2,$4,$6,$7,'open'),
       ($3,$4,$8,$7,'open')
     on conflict (id) do update set contact_id=excluded.contact_id, assigned_to_user_id=null,
       assigned_at=null, assignee_kind=null, status='open', metadata='{}'::jsonb`,
    [CONV_PROVIDER, CONV_CUSTOMER, CONV_PROVIDER_PERSONAL, org, PROVIDER, CUSTOMER, channel, PROVIDER_PERSONAL],
  );

  await query("delete from event_log where organization_id=$1 and event_type='conversation.routing_requested'", [org]);
});

describe("rotation does not distribute supplier type contact (#3937)", () => {
  it("supplier: the conversation is left without an owner and the order closes — it does not return to the rotation", async () => {
    await query("select public.fn_request_channel_routing($1,$2)", [org, CONV_PROVIDER]);
    expect((await eventOf(CONV_PROVIDER))?.status).toBe("pending");

    const resultLocal = await runWorker();

    expect(await conversation(CONV_PROVIDER)).toMatchObject({
      assigned_to_user_id: null,
      assignee_kind: null,
      status: "open",
    });
    expect(resultLocal.outcomes.assigned).toBe(0);
    expect(resultLocal.outcomes.skipped_contato_fornecedor).toBe(1);


    const event = await eventOf(CONV_PROVIDER);
    expect(event).toMatchObject({ status: "done" });
    expect(event?.metadata.outcome).toBe("skipped_contato_fornecedor");
  });

  it("client: continues to enter the rotation (exclusion is not 'no one enters')", async () => {
    await query("select public.fn_request_channel_routing($1,$2)", [org, CONV_CUSTOMER]);

    const resultLocal = await runWorker();

    expect(resultLocal.outcomes.assigned).toBe(1);
    expect(resultLocal.outcomes.skipped_contato_fornecedor).toBe(0);
    expect(await conversation(CONV_CUSTOMER)).toMatchObject({
      assigned_to_user_id: ana,
      assignee_kind: "user",
      status: "claimed",
    });
  });

  it("supplier AND staff together: TODAY's ruler applies (personal), without double filter", async () => {
    await query("select public.fn_request_channel_routing($1,$2)", [org, CONV_PROVIDER_PERSONAL]);

    const resultLocal = await runWorker();

    expect(resultLocal.outcomes.skipped_contato_pessoal).toBe(1);
    expect(resultLocal.outcomes.skipped_contato_fornecedor).toBe(0);
    expect(await conversation(CONV_PROVIDER_PERSONAL)).toMatchObject({ assigned_to_user_id: null });
  });

  it("release no longer asks for rotation, and the supplier conversation is left without an owner (#3937)", async () => {


    await query(
      "update conversations set assigned_to_user_id=$1, assignee_kind='user', status='claimed', assigned_at=now() where organization_id=$2 and id=$3",
      [ana, org, CONV_PROVIDER],
    );
    await query("delete from event_log where organization_id=$1 and event_type='conversation.routing_requested'", [org]);



    await query("select public.fn_conversation_assign($1,$2,null,'release')", [org, CONV_PROVIDER]);

    expect(await eventOf(CONV_PROVIDER)).toBeUndefined();

    const resultLocal = await runWorker();

    expect(resultLocal.batch_size).toBe(0);
    expect(await conversation(CONV_PROVIDER)).toMatchObject({ assigned_to_user_id: null, status: "open" });
  });
});
