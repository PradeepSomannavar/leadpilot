import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";
import { runRoutingWorker } from "@/lib/routing/worker";

import {
  GOV_AGENT_A as ana,
  GOV_CONV_UNASSIGNED as conv,
  GOV_MANAGER as manager,
  GOV_ORG as org,
  GOV_SESSION as channel,
  GOV_VIEWER as viewer,
  seedGov,
} from "./gov-helpers";
import { routingPgSupabase } from "../support/routing-pg-supabase";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 5,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

const orders = async () =>
  (
    await query(
      `select status, next_attempt_at > now() + interval '30 minutes' as guardado, metadata
         from event_log
        where organization_id=$1 and entity_id=$2 and event_type='conversation.routing_requested'
        order by created_at`,
      [org, conv],
    )
  ).rows as Array<{ status: string; guardado: boolean | null; metadata: Record<string, unknown> | null }>;

const noticesOfDeadline = async () =>
  (
    await query(
      "select status, ref_kind from agent_inbox_items where organization_id=$1 and ref_id=$2 and kind='routing_ia_wait_expired'",
      [org, conv],
    )
  ).rows as Array<{ status: string; ref_kind: string }>;


const cleanOrders = () =>
  query(
    "delete from event_log where organization_id=$1 and event_type='conversation.routing_requested'",
    [org],
  );


async function userLocal(user: string, text: string, args: unknown[] = [], aal = "aal1") {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, aal })]);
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

const policyOfNumber = (users: string[], destinationPadrao: string | null = null) =>
  userLocal(manager, "select fn_set_channel_routing($1,$2,$3,false,$4,$5) result", [
    org,
    channel,
    users,
    "round_robin",
    destinationPadrao,
  ]);


const waitOfNumber = (minutes: number | null, who: string = manager) =>
  userLocal(who, "select fn_set_channel_ai_wait($1,$2,$3) result", [org, channel, minutes]);


const passToHuman = () =>
  query(
    `update conversations
        set status = case when status = 'ai_handling' then 'pending' else status end,
            bot_silenced_until = 'infinity',
            last_handoff_at = now()
      where organization_id = $1 and id = $2`,
    [org, conv],
  );

const ownerOfConversation = async () =>
  (
    (await query("select assigned_to_user_id from conversations where organization_id=$1 and id=$2", [org, conv]))
      .rows[0] as { assigned_to_user_id: string | null }
  ).assigned_to_user_id;

const runWorker = async (fromHereMs = 5_000) => {
  const adapter = routingPgSupabase(pool);
  vi.mocked(createAdminClient).mockReturnValue(adapter.client as never);
  const result = await runRoutingWorker({ now: new Date(Date.now() + fromHereMs) });
  expect(adapter.errors).toEqual([]);
  return result;
};
const MINUTE = 60_000;


const publishAgent = async () => {
  const agent = await query(
    `insert into ai_agents (organization_id, name, system_prompt, kind)
     values ($1, 'Qualificação', 'Qualifique o lead.', 'rag_bot')
     returning id`,
    [org],
  );
  const version = await query(
    `insert into ai_agent_versions
       (organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, published_at)
     values ($1, $2, 1, 'Qualifique o lead.', 'anthropic', 'claude-sonnet-4-6', $3, 'published', now())
     returning id`,
    [org, (agent.rows[0] as { id: string }).id, channel],
  );
  const versionId = (version.rows[0] as { id: string }).id;
  await query("update ai_agents set published_version_id = $1 where id = $2", [
    versionId,
    (agent.rows[0] as { id: string }).id,
  ]);
  return versionId;
};

beforeAll(() => seedGov());
afterAll(() => pool.end());

beforeEach(async () => {
  await query("delete from ai_agents where organization_id=$1", [org]);
  await query("delete from ai_agent_versions where organization_id=$1", [org]);
  await query("delete from channel_routing_policies where organization_id=$1", [org]);
  await policyOfNumber([ana]);
  await query(
    `insert into attendant_availability (organization_id, user_id, is_available, capacity, schedule)
     values ($1, $2, true, 1, '{}')
     on conflict (organization_id, user_id) do update set is_available = true, capacity = 1, schedule = '{}'`,
    [org, ana],
  );
  await query(
    `update user_organizations set revoked_at = null, role = 'agent' where organization_id = $1 and user_id = $2`,
    [org, ana],
  );
  await query(
    `update organizations
        set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{routing}', '{"mode":"round_robin","max_retries":3,"backoff_seconds":1}')
      where id = $1`,
    [org],
  );
  await query(
    `update conversations
        set assigned_to_user_id = null, assigned_to_user_name = null, assigned_at = null,
            assignee_kind = null, status = 'open', last_handoff_at = null, bot_silenced_until = null
      where organization_id = $1 and id = $2`,
    [org, conv],
  );
  await query("delete from agent_inbox_items where organization_id=$1 and kind='routing_ia_wait_expired'", [org]);
  await cleanOrders();
});

describe("#3966 — option OFF (the factory default): same as main", () => {
  it("the number rule is born with waiting turned off", async () => {
    const rule = await query(
      "select ai_wait_minutes from channel_routing_policies where organization_id=$1 and channel_session_id=$2",
      [org, channel],
    );
    expect(rule.rows).toEqual([{ ai_wait_minutes: null }]);
  });

  it("⭐ with an agent published in the number, the worker distributes it at BIRTH", async () => {
    await publishAgent();
    await query("select fn_request_channel_routing($1,$2)", [org, conv]);
    expect((await orders()).length).toBe(1);

    const result = await runWorker();
    expect(result.outcomes.waiting_ia_qualificando, JSON.stringify(result)).toBe(0);
    expect(result.outcomes.assigned, JSON.stringify(result)).toBe(1);
    expect(await ownerOfConversation()).toBe(ana);
    expect(await noticesOfDeadline()).toEqual([]);
  });

  it("⭐ pass to human DOES NOT issue routing request", async () => {
    await publishAgent();
    await passToHuman();
    expect(await orders()).toHaveLength(0);
  });

  it("without any agent, distributed at birth (compatibility)", async () => {
    await query("select fn_request_channel_routing($1,$2)", [org, conv]);
    const result = await runWorker();
    expect(result.outcomes.assigned, JSON.stringify(result)).toBe(1);
    expect(await ownerOfConversation()).toBe(ana);
  });
});

describe("#3966 — option ON in the number: wait for the AI, with a deadline", () => {
  beforeEach(async () => {
    await waitOfNumber(60);

    await cleanOrders();
  });

  it("without AI agent on the number, the option turned on does not delay anyone", async () => {
    await query("select fn_request_channel_routing($1,$2)", [org, conv]);
    const result = await runWorker();
    expect(result.outcomes.waiting_ia_qualificando, JSON.stringify(result)).toBe(0);
    expect(result.outcomes.assigned, JSON.stringify(result)).toBe(1);
  });

  it("with a published agent and without a ticket, NOTHING is distributed and the order is kept until the deadline", async () => {
    await publishAgent();
    await query("select fn_request_channel_routing($1,$2)", [org, conv]);

    const result = await runWorker();
    expect(result.outcomes.waiting_ia_qualificando, JSON.stringify(result)).toBe(1);
    expect(result.outcomes.assigned).toBe(0);
    expect(await ownerOfConversation()).toBeNull();



    const stored = await orders();
    expect(stored.map((p) => [p.status, p.guardado])).toEqual([["pending", true]]);


    const second = await runWorker();
    expect(second.batch_size, JSON.stringify(second)).toBe(0);
    expect(await noticesOfDeadline()).toEqual([]);
  });

  it("the pass to human brings the SAME order for now, once, and he distributes", async () => {
    await publishAgent();
    await query("select fn_request_channel_routing($1,$2)", [org, conv]);
    expect((await runWorker()).outcomes.waiting_ia_qualificando).toBe(1);


    await passToHuman();
    const after = await orders();
    expect(after.map((p) => [p.status, p.guardado])).toEqual([["pending", false]]);


    await passToHuman();
    expect(await orders()).toHaveLength(1);

    const result = await runWorker();
    expect(result.outcomes.assigned, JSON.stringify(result)).toBe(1);
    expect(await ownerOfConversation(), JSON.stringify(result)).toBe(ana);
    expect((await orders()).filter((p) => p.status === "pending")).toHaveLength(0);

    expect(await noticesOfDeadline()).toEqual([]);
  });

  it("conversation WITH owner does not ask for routing in the passage — the owner is in charge", async () => {
    await query(
      "update conversations set assigned_to_user_id=$1, assignee_kind='user', status='claimed' where organization_id=$2 and id=$3",
      [ana, org, conv],
    );
    await passToHuman();
    expect(await orders()).toHaveLength(0);
  });

  it("⭐ the deadline passed without the AI passing: the conversation is distributed and the Center notifies", async () => {
    await publishAgent();
    await query("select fn_request_channel_routing($1,$2)", [org, conv]);
    expect((await runWorker()).outcomes.waiting_ia_qualificando).toBe(1);


    expect((await runWorker(59 * MINUTE)).batch_size).toBe(0);

    const result = await runWorker(61 * MINUTE);
    expect(result.outcomes.assigned, JSON.stringify(result)).toBe(1);
    expect(await ownerOfConversation()).toBe(ana);
    expect(await noticesOfDeadline()).toEqual([{ status: "open", ref_kind: "conversation" }]);
  });

  it("the deadline notice comes out ONCE, even with the conversation turning to no eligible", async () => {
    await publishAgent();
    await query("select fn_request_channel_routing($1,$2)", [org, conv]);
    expect((await runWorker()).outcomes.waiting_ia_qualificando).toBe(1);
    await query(
      "update attendant_availability set is_available = false where organization_id = $1 and user_id = $2",
      [org, ana],
    );

    expect((await runWorker()).outcomes.assigned).toBe(0);



    const first = await runWorker(61 * MINUTE);
    expect(first.outcomes.requeued_no_eligible, JSON.stringify(first)).toBeGreaterThanOrEqual(1);
    expect(first.outcomes.assigned, JSON.stringify(first)).toBe(0);
    expect(await ownerOfConversation()).toBeNull();
    expect(await noticesOfDeadline()).toHaveLength(1);

    const second = await runWorker(120 * MINUTE);
    expect(second.outcomes.requeued_no_eligible, JSON.stringify(second)).toBeGreaterThanOrEqual(1);
    expect(await ownerOfConversation()).toBeNull();
    expect(await noticesOfDeadline()).toHaveLength(1);

    expect((await orders()).map((p) => (p.metadata?.espera_pela_ia as { avisada?: boolean })?.avisada)).toEqual([true]);
  });

  it("⭐ the default destination of the number does not wait: direct delivery, as in main (#2331)", async () => {
    await policyOfNumber([ana], ana);
    await cleanOrders();
    await publishAgent();

    expect(
      (
        await query(
          "select ai_wait_minutes from channel_routing_policies where organization_id=$1 and channel_session_id=$2",
          [org, channel],
        )
      ).rows,
    ).toEqual([{ ai_wait_minutes: 60 }]);
    await query("select fn_request_channel_routing($1,$2)", [org, conv]);

    const result = await runWorker();
    expect(result.outcomes.waiting_ia_qualificando, JSON.stringify(result)).toBe(0);
    expect(result.outcomes.assigned, JSON.stringify(result)).toBe(1);
    expect(await ownerOfConversation()).toBe(ana);
  });

  it("Turning off the option returns whoever was waiting to the queue", async () => {
    await publishAgent();
    await query("select fn_request_channel_routing($1,$2)", [org, conv]);
    expect((await runWorker()).outcomes.waiting_ia_qualificando).toBe(1);

    await waitOfNumber(null);
    const result = await runWorker();
    expect(result.outcomes.assigned, JSON.stringify(result)).toBe(1);
    expect(await ownerOfConversation()).toBe(ana);
  });
});

describe("#3966 — the option port (fn_set_channel_ai_wait)", () => {
  it("Those who are not managers don't care about waiting", async () => {
    await expect(waitOfNumber(60, viewer)).rejects.toThrow("routing_forbidden");
    await expect(waitOfNumber(60, ana)).rejects.toThrow("routing_forbidden");
  });

  it("deadline out of range is refused without recording", async () => {
    await expect(waitOfNumber(14)).rejects.toThrow("routing_invalid_ai_wait");
    await expect(waitOfNumber(10081)).rejects.toThrow("routing_invalid_ai_wait");
    expect(
      (
        await query(
          "select ai_wait_minutes from channel_routing_policies where organization_id=$1 and channel_session_id=$2",
          [org, channel],
        )
      ).rows,
    ).toEqual([{ ai_wait_minutes: null }]);
  });

  it("number without its own rule does not gain rule through this port", async () => {
    await query("delete from channel_routing_policies where organization_id=$1", [org]);
    await expect(waitOfNumber(60)).rejects.toThrow("routing_channel_not_found");
    expect(
      (await query("select count(*)::int n from channel_routing_policies where organization_id=$1", [org])).rows,
    ).toEqual([{ n: 0 }]);
  });
});
