import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runRoutingWorker } from "@/lib/routing/worker";
import { createAdminClient } from "@/lib/supabase/admin";

import { routingPgSupabase } from "../support/routing-pg-supabase";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));

const ORG = "eeeeeeee-0000-4000-8000-000000000001";
const OTHER_ORG = "eeeeeeee-0000-4000-8000-000000000002";
const SESSION = "eeeeeeee-2222-4000-8000-000000000001";
const OWNER = "eeeeeeee-1111-4000-8000-000000000001";
const MEMBER_OF_OTHER_ORG = "eeeeeeee-1111-4000-8000-000000000002";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);


async function userLocal(user: string, text: string, args: unknown[] = []) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: user, aal: "aal1" }),
    ]);
    const result = await client.query(text, args);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  await query(
    `insert into auth.users(id,email) values ($1,'rta-dono@invariant.test'),($2,'rta-outra@invariant.test')
     on conflict do nothing`,
    [OWNER, MEMBER_OF_OTHER_ORG],
  );
  await query(
    `insert into organizations(id,slug,legal_name,display_name) values
       ($1,'rta-inv','RTA Invariant','RTA Inv'),($2,'rta-outra','Outra RTA','Outra RTA')
     on conflict do nothing`,
    [ORG, OTHER_ORG],
  );
  await query(
    `insert into user_organizations(organization_id,user_id,role,accepted_at)
     values ($1,$2,'agent',now()),($3,$4,'admin',now()) on conflict do nothing`,
    [ORG, OWNER, OTHER_ORG, MEMBER_OF_OTHER_ORG],
  );
  await query(
    `do $rta$ begin
       insert into channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted)
         values ('${SESSION}','${ORG}','rta-inv','\\x00'::bytea);
     exception when unique_violation then null; end $rta$;`,
  );


  await query(
    `update organizations set settings=jsonb_set(coalesce(settings,'{}'::jsonb),'{routing}',
       '{"mode":"round_robin","max_retries":5,"backoff_seconds":60}'::jsonb) where id=$1`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await query("delete from event_log where organization_id=$1", [ORG]);
  await query("delete from channel_routing_policies where organization_id=$1", [ORG]);
  await query("delete from attendant_availability where organization_id=$1", [ORG]);
});

async function conversationLocal(
  opts: { status?: string; dono?: string | null; grupo?: boolean; pedidoInicial?: "done" | "pending" } = {},
) {
  const contact = randomUUID();
  const id = randomUUID();
  await query("insert into contacts(id,organization_id,display_name) values($1,$2,'Cliente RTA')", [
    contact,
    ORG,
  ]);
  await query(
    `insert into conversations(id,organization_id,contact_id,channel_session_id,status,is_group,assigned_to_user_id,assigned_at)
     values($1,$2,$3,$4,$5,$6,$7,case when $7::uuid is null then null else clock_timestamp() end)`,
    [id, ORG, contact, SESSION, opts.status ?? "open", opts.grupo ?? false, opts.dono ?? null],
  );
  if ((opts.pedidoInicial ?? "done") === "done") {
    await query(
      `update event_log set status='done'
        where organization_id=$1 and entity_id=$2 and event_type='conversation.routing_requested'`,
      [ORG, id],
    );
  }
  return { id, contact };
}

async function customerWrites(
  conversation: string,
  contact: string,
  extra: { metadata?: Record<string, unknown>; tipo?: string; direction?: "inbound" | "outbound"; sentVia?: string } = {},
) {
  const id = randomUUID();
  await query(
    `insert into messages
       (id,organization_id,conversation_id,channel_session_id,contact_id,external_id,type,direction,status,sent_via,body,sent_at,metadata)
     values($1,$2,$3,$4,$5,$6,$7,$8,'delivered',$9,'Bom dia',clock_timestamp(),$10::jsonb)`,
    [
      id,
      ORG,
      conversation,
      SESSION,
      contact,
      `rta-${id}`,
      extra.tipo ?? "text",
      extra.direction ?? "inbound",
      extra.sentVia ?? "crm",
      JSON.stringify(extra.metadata ?? {}),
    ],
  );
  return id;
}


async function orders(conversation: string) {
  const { rows } = await query(
    `select status, attempts, next_attempt_at::text as next_attempt_at, payload, consumed_by, metadata
       from event_log
      where organization_id=$1 and event_type='conversation.routing_requested' and entity_id=$2
      order by created_at, id`,
    [ORG, conversation],
  );
  return rows as Array<{
    status: string;
    attempts: number;
    next_attempt_at: string | null;
    payload: Record<string, unknown>;
    consumed_by: string[] | null;
    metadata: Record<string, unknown> | null;
  }>;
}


async function alive(conversation: string) {
  const { rows } = await query(
    `select id, status, attempts, next_attempt_at::text as next_attempt_at, payload
       from event_log
      where organization_id=$1 and event_type='conversation.routing_requested' and entity_id=$2
        and status in ('pending','processing')`,
    [ORG, conversation],
  );
  return rows as Array<{
    id: string;
    status: string;
    attempts: number;
    next_attempt_at: string | null;
    payload: Record<string, unknown>;
  }>;
}

describe("the client's new message in an unowned conversation requests routing (#3916)", () => {
  it("a new message in an open and unowned conversation creates ONE request with the organization of the conversation", async () => {
    const { id: conversation, contact } = await conversationLocal();
    expect(await alive(conversation)).toHaveLength(0);

    await customerWrites(conversation, contact);

    const abertos = await alive(conversation);
    expect(abertos).toHaveLength(1);
    expect(abertos[0]?.payload).toMatchObject({
      organization_id: ORG,
      conversation_id: conversation,
      channel_session_id: SESSION,
    });

    expect(abertos[0]?.status).toBe("pending");
    expect(abertos[0]?.attempts).toBe(0);
    const withoutWait = abertos[0]?.next_attempt_at;
    expect(
      withoutWait === null || withoutWait === undefined || new Date(withoutWait).getTime() <= Date.now() + 5_000,
    ).toBe(true);
  });

  it("five messages in a row in the same conversation without an owner are still ONE request", async () => {
    const { id: conversation, contact } = await conversationLocal();

    for (let i = 0; i < 5; i += 1) {
      await customerWrites(conversation, contact);
    }

    expect(await alive(conversation)).toHaveLength(1);
    expect(await orders(conversation)).toHaveLength(2);
  });

  it("the conversation without an owner remains awake with the loop on long hold (attempt ceiling)", async () => {
    const { id: conversation, contact } = await conversationLocal({ pedidoInicial: "pending" });
    expect(await alive(conversation)).toHaveLength(1);


    await query(
      `update event_log set attempts=5, next_attempt_at=now()+interval '1 hour'
        where organization_id=$1 and entity_id=$2 and event_type='conversation.routing_requested'`,
      [ORG, conversation],
    );

    await customerWrites(conversation, contact);

    const abertos = await alive(conversation);
    expect(abertos).toHaveLength(1);
    expect(new Date(abertos[0]!.next_attempt_at!).getTime()).toBeLessThanOrEqual(Date.now() + 5_000);
  });

  it("Once consumed, the order appears again in the next message", async () => {
    const { id: conversation, contact } = await conversationLocal();
    expect((await orders(conversation)).map((p) => p.status)).toEqual(["done"]);

    await customerWrites(conversation, contact);

    const all = await orders(conversation);
    expect(all.map((p) => p.status).sort()).toEqual(["done", "pending"]);
  });

  it("the real worker consumes the request that the message created", async () => {
    const { id: conversation, contact } = await conversationLocal();
    await customerWrites(conversation, contact);
    expect(await alive(conversation)).toHaveLength(1);

    const adapter = routingPgSupabase(pool);
    vi.mocked(createAdminClient).mockReturnValue(adapter.client as never);
    const now = new Date();
    await runRoutingWorker({ now: now, batchSize: 100 });

    const [event] = await orders(conversation).then((rows) => rows.filter((r) => r.status === "pending"));
    expect(event?.attempts).toBe(1);
    expect(new Date(event!.next_attempt_at!).getTime()).toBeGreaterThan(now.getTime());
    expect(adapter.errors).toEqual([]);
  });
});

describe("what does NOT wake up routing", () => {
  it("conversation with owner does not issue any order", async () => {
    const { id: conversation, contact } = await conversationLocal({ status: "claimed", dono: OWNER });
    expect(await orders(conversation)).toHaveLength(0);

    await customerWrites(conversation, contact);

    expect(await orders(conversation)).toHaveLength(0);
  });

  it("closed conversation that receives a message returns to the queue with ONE request (the one for reopening)", async () => {
    const { id: conversation, contact } = await conversationLocal({ status: "closed" });
    expect(await orders(conversation)).toHaveLength(0);

    await customerWrites(conversation, contact);

    const { rows } = await query("select status from conversations where id=$1", [conversation]);
    expect(rows[0]?.status).toBe("open");


    expect(await alive(conversation)).toHaveLength(1);
  });

  it("Message sent by the team is not output (only input from the customer)", async () => {
    const { id: conversation, contact } = await conversationLocal();

    await customerWrites(conversation, contact, { direction: "outbound", sentVia: "user" });
    await customerWrites(conversation, contact, { direction: "outbound", sentVia: "external_device" });

    expect(await alive(conversation)).toHaveLength(0);
  });

  it("Customer reaction and imported history are not new talk", async () => {
    const reaction = await conversationLocal();
    await customerWrites(reaction.id, reaction.contact, { tipo: "reaction" });

    const importada = await conversationLocal();
    await customerWrites(importada.id, importada.contact, { metadata: { historico_importado: "true" } });

    expect(await alive(reaction.id)).toHaveLength(0);
    expect(await alive(importada.id)).toHaveLength(0);
  });

  it("group chat without owner does not enter distribution", async () => {
    const { id: conversation, contact } = await conversationLocal({ grupo: true });

    await customerWrites(conversation, contact);

    expect(await alive(conversation)).toHaveLength(0);
  });

  it("number with manual distribution and without default destination does not issue", async () => {
    await query(
      "insert into channel_routing_policies(organization_id,channel_session_id,distribution_mode) values($1,$2,'manual')",
      [ORG, SESSION],
    );
    const { id: conversation, contact } = await conversationLocal();

    for (let i = 0; i < 3; i += 1) {
      await customerWrites(conversation, contact);
    }

    expect(await alive(conversation)).toHaveLength(0);
  });

  it("manual number WITH default destination issues — it exists there for those who deliver", async () => {
    await query(
      "insert into channel_routing_policies(organization_id,channel_session_id,distribution_mode,default_assignee_user_id) values($1,$2,'manual',$3)",
      [ORG, SESSION, OWNER],
    );
    const { id: conversation, contact } = await conversationLocal();

    await customerWrites(conversation, contact);

    expect(await alive(conversation)).toHaveLength(1);
  });
});


const modoOfOrganization = (mode: string) =>
  query(
    `update organizations set settings=jsonb_set(coalesce(settings,'{}'::jsonb),'{routing,mode}',to_jsonb($2::text)) where id=$1`,
    [ORG, mode],
  );

describe("the trigger only asks where the automatic distribution is valid", () => {
  afterEach(() => modoOfOrganization("round_robin"));

  it("⭐ organization in manual mode, without rules by number: ZERO events, no matter how much the client writes", async () => {
    await modoOfOrganization("manual");
    const { id: conversation, contact } = await conversationLocal();

    for (let i = 0; i < 3; i += 1) {
      await customerWrites(conversation, contact);
    }

    expect(await alive(conversation)).toHaveLength(0);
    expect((await orders(conversation)).map((p) => p.status)).toEqual(["done"]);
  });

  it("organization without `settings.routing` none is manual: zero event", async () => {
    await query("update organizations set settings=coalesce(settings,'{}'::jsonb) - 'routing' where id=$1", [ORG]);
    try {
      const { id: conversation, contact } = await conversationLocal();
      await customerWrites(conversation, contact);
      expect(await alive(conversation)).toHaveLength(0);
    } finally {
      await query(
        `update organizations set settings=jsonb_set(coalesce(settings,'{}'::jsonb),'{routing}',
           '{"mode":"round_robin","max_retries":5,"backoff_seconds":60}'::jsonb) where id=$1`,
        [ORG],
      );
    }
  });

  it.each(["round_robin", "load"])("⭐ organization in automatic mode (%s): ONE event", async (mode) => {
    await modoOfOrganization(mode);
    const { id: conversation, contact } = await conversationLocal();

    await customerWrites(conversation, contact);

    expect(await alive(conversation)).toHaveLength(1);
  });

  it("⭐ two messages in a row with the pending order: ONE event only, and no new line", async () => {
    const { id: conversation, contact } = await conversationLocal();

    await customerWrites(conversation, contact);
    const [first] = await alive(conversation);
    await customerWrites(conversation, contact);

    const after = await alive(conversation);
    expect(after.map((p) => p.id)).toEqual([first?.id]);
    expect(await orders(conversation)).toHaveLength(2);
  });

  it("manual organization, but the NUMBER in rotation: the number rule wins and the order is born", async () => {
    await modoOfOrganization("manual");
    await query(
      "insert into channel_routing_policies(organization_id,channel_session_id,distribution_mode) values($1,$2,'round_robin')",
      [ORG, SESSION],
    );
    const { id: conversation, contact } = await conversationLocal();

    await customerWrites(conversation, contact);

    expect(await alive(conversation)).toHaveLength(1);
  });

  it("manual organization, number with rule WITHOUT own mode (only responsible): inherits the manual, zero event", async () => {
    await modoOfOrganization("manual");
    await query("insert into channel_routing_policies(organization_id,channel_session_id) values($1,$2)", [
      ORG,
      SESSION,
    ]);
    const { id: conversation, contact } = await conversationLocal();

    await customerWrites(conversation, contact);

    expect(await alive(conversation)).toHaveLength(0);
  });
});

describe("RELEASED conversation returns to distribution when the customer writes again", () => {
  it("⭐ release does not create order; new customer message creates UM", async () => {
    const { id: conversation, contact } = await conversationLocal({ status: "claimed", dono: OWNER });
    expect(await orders(conversation)).toHaveLength(0);

    await query("select public.fn_conversation_assign($1,$2,null,'release')", [ORG, conversation]);
    const released = await query("select assigned_to_user_id, status from conversations where id=$1", [conversation]);
    expect(released.rows[0]).toMatchObject({ assigned_to_user_id: null, status: "open" });

    expect(await orders(conversation)).toHaveLength(0);

    await customerWrites(conversation, contact);
    await customerWrites(conversation, contact);

    expect(await alive(conversation)).toHaveLength(1);
    expect(await orders(conversation)).toHaveLength(1);
  });

  it("released in the organization manually remains at a standstill: no one asked for distribution there", async () => {
    await modoOfOrganization("manual");
    try {
      const { id: conversation, contact } = await conversationLocal({ status: "claimed", dono: OWNER });
      await query("select public.fn_conversation_assign($1,$2,null,'release')", [ORG, conversation]);

      await customerWrites(conversation, contact);

      expect(await orders(conversation)).toHaveLength(0);
    } finally {
      await modoOfOrganization("round_robin");
    }
  });
});

describe("number waiting for AI: the new message does not miss the deadline", () => {
  afterEach(async () => {
    await query("delete from ai_agents where organization_id=$1", [ORG]);
    await query("delete from ai_agent_versions where organization_id=$1", [ORG]);
    await query("delete from agent_inbox_items where organization_id=$1 and kind='routing_ia_wait_expired'", [ORG]);
  });

  it("⭐ the order agreed by the message returns to the SAME deadline and is not distributed before it", async () => {
    await query(
      "insert into channel_routing_policies(organization_id,channel_session_id,distribution_mode,ai_wait_minutes) values($1,$2,'round_robin',60)",
      [ORG, SESSION],
    );
    await query(
      `insert into attendant_availability(organization_id,user_id,is_available,capacity,schedule)
         values($1,$2,true,4,'{}') on conflict(organization_id,user_id) do update set is_available=true,capacity=4,schedule='{}'`,
      [ORG, OWNER],
    );

    const agent = await query(
      "insert into ai_agents(organization_id,name,system_prompt,kind) values($1,'Qualificação RTA','Qualifique.','rag_bot') returning id",
      [ORG],
    );
    const agentId = (agent.rows[0] as { id: string }).id;
    const version = await query(
      `insert into ai_agent_versions
         (organization_id,agent_id,version_number,system_prompt,provider,model,channel_session_id,status,published_at)
       values($1,$2,1,'Qualifique.','anthropic','claude-sonnet-4-6',$3,'published',now()) returning id`,
      [ORG, agentId, SESSION],
    );
    await query("update ai_agents set published_version_id=$1 where id=$2", [
      (version.rows[0] as { id: string }).id,
      agentId,
    ]);

    const { id: conversation, contact } = await conversationLocal({ pedidoInicial: "pending" });
    const run = async (fromHereMs: number) => {
      const adapter = routingPgSupabase(pool);
      vi.mocked(createAdminClient).mockReturnValue(adapter.client as never);
      const result = await runRoutingWorker({ now: new Date(Date.now() + fromHereMs), batchSize: 100 });
      expect(adapter.errors).toEqual([]);
      return result;
    };
    const owner = async () =>
      (await query("select assigned_to_user_id from conversations where id=$1", [conversation])).rows[0]
        ?.assigned_to_user_id as string | null;


    const firstLocal = await run(5_000);
    expect(firstLocal.outcomes.waiting_ia_qualificando, JSON.stringify(firstLocal)).toBeGreaterThanOrEqual(1);
    const [stored] = await alive(conversation);
    const deadline = new Date(stored!.next_attempt_at!).getTime();
    expect(deadline).toBeGreaterThan(Date.now() + 50 * 60_000);


    await customerWrites(conversation, contact);
    const acordados = await alive(conversation);
    expect(acordados.map((p) => p.id)).toEqual([stored!.id]);
    expect(new Date(acordados[0]!.next_attempt_at!).getTime()).toBeLessThanOrEqual(Date.now() + 5_000);


    const second = await run(5_000);
    expect(second.outcomes.waiting_ia_qualificando, JSON.stringify(second)).toBeGreaterThanOrEqual(1);
    expect(await owner()).toBeNull();
    const [after] = await alive(conversation);
    expect(new Date(after!.next_attempt_at!).getTime()).toBe(deadline);



    await run(61 * 60_000);
    const notices = await query(
      "select 1 from agent_inbox_items where organization_id=$1 and ref_id=$2 and kind='routing_ia_wait_expired'",
      [ORG, conversation],
    );
    expect(notices.rows).toHaveLength(1);
  });
});

describe("the request does not cross the organization", () => {
  it("the other organization does not see the event, and the payload carries the conversation org", async () => {
    const { id: conversation, contact } = await conversationLocal();
    await customerWrites(conversation, contact);

    const [event] = await alive(conversation);
    expect(event?.payload.organization_id).toBe(ORG);

    const ofOther = await userLocal(
      MEMBER_OF_OTHER_ORG,
      "select count(*)::int as n from event_log where organization_id=$1",
      [ORG],
    );
    expect(ofOther.rows[0]?.n).toBe(0);

    const ofMy = await userLocal(
      OWNER,
      "select count(*)::int as n from event_log where organization_id=$1 and event_type='conversation.routing_requested' and status in ('pending','processing')",
      [ORG],
    );
    expect(ofMy.rows[0]?.n).toBe(1);


    const { rows } = await query(
      "select count(*)::int as n from event_log where organization_id=$1 and event_type='conversation.routing_requested'",
      [OTHER_ORG],
    );
    expect(rows[0]?.n).toBe(0);
  });
});
