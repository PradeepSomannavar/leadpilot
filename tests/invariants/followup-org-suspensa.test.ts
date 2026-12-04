import { afterAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import { cancelJob } from "@/lib/agent-engine/queue/queue";
import { runFollowupTick, type FollowupJobRequest, type TickDeps } from "@/lib/followup/engine";
import { flowGraphSchema, type FlowGraph } from "@/lib/followup/graph-schema";
import { MAX_ACTION_RECHECKS } from "@/lib/followup/node-handlers";
import { completeTurnForEnrollment, createPgAdminClient } from "@/lib/followup/turn-bridge";

import { isolarFixtureDeFollowup } from "./followup-isolamento";
import { relogioAncoradoNoBanco } from "./followup-relogio";
import { criarOrigemDeFollowup as createOrigemDeFollowup } from "./followup-service-origin";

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

beforeEach(async () => {
  await isolarFixtureDeFollowup(pool);
});

const ORG_SUSPENDED = "c0de0496-f011-4000-8000-00000000000a";
const ORG_ACTIVE = "c0de0496-f011-4000-8000-00000000000b";

const TRIGGER_END: FlowGraph = flowGraphSchema.parse({
  nodes: [
    { id: "t1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
    { id: "e1", type: "end", label: "Done", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [{ id: "t1-e1", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
});

const ACTION_END: FlowGraph = flowGraphSchema.parse({
  nodes: [
    {
      id: "a1",
      type: "action",
      label: "Send",
      position: { x: 0, y: 0 },
      config: { mode: "ai_message", prompt_hint: "lembre o lead da proposta" },
    },
    { id: "e1", type: "end", label: "Done", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [{ id: "a1-e1", source: "a1", target: "e1", priority: 0, condition: { type: "always" } }],
});

async function seedOrg(org: string): Promise<void> {
  const name = `followup-org-suspensa-${org.slice(-2)}`;
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4) on conflict (id) do nothing`,
    [org, name, name, name],
  );

  await pool.query(
    `update organizations set status = 'active', suspended_kind = null, suspended_at = null,
       suspended_reason = null, suspended_by = null where id = $1`,
    [org],
  );
}

async function seedEnrollment(org: string, graph: FlowGraph, inCurrent: string): Promise<string> {
  const { rows: contacts } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name) values ($1, 'Contato do follow-up') returning id`,
    [org],
  );
  const contact = contacts[0]!.id;
  const { rows: versions } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [org, JSON.stringify(graph)],
  );
  const { rows: ponteiros } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id)
     values ($1, $2, 'active', $3) returning id`,
    [org, `Fluxo ${Date.now()}-${Math.random()}`, versions[0]!.id],
  );
  const boundary = await createOrigemDeFollowup(pool, org, contact);
  const { rows } = await pool.query<{ id: string }>(
    `insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at,
        conversation_id, service_boundary)
     values ($1, $2, $3, $4, $5, 'active', now() - interval '1 second', $6, $7::jsonb)
     returning id`,
    [org, ponteiros[0]!.id, versions[0]!.id, contact, inCurrent, boundary.conversation_id, JSON.stringify(boundary)],
  );
  return rows[0]!.id;
}


function deps(): TickDeps {
  return {
    db: createPgAdminClient(pool),
    clock: relogioAncoradoNoBanco(),
    enqueueJob: async (job: FollowupJobRequest) => {
      await pool.query(
        `insert into job_queue (organization_id, contact_id, kind, payload) values ($1, $2, 'followup_turn', $3)`,
        [job.organization_id, job.contact_id, job.payload],
      );
    },
  };
}

async function win(enrollmentId: string): Promise<void> {
  await pool.query(`update followup_enrollments set next_eval_at = now() - interval '1 second' where id = $1`, [
    enrollmentId,
  ]);
}

async function shifts(enrollmentId: string): Promise<string[]> {
  const { rows } = await pool.query<{ estado: string }>(
    `select status || coalesce('|' || last_error, '') as estado from job_queue
      where kind = 'followup_turn' and payload->>'followup_enrollment_id' = $1 order by created_at, id`,
    [enrollmentId],
  );
  return rows.map((r) => r.estado);
}

const suspend = (org: string) =>
  pool.query(`select public.fn_suspender_organizacao($1, 'administrativa', 'invariante 0501', null)`, [org]);
const reactivate = (org: string) =>
  pool.query(`select public.fn_reativar_organizacao($1, 'administrativa', null)`, [org]);

describe("fn_claim_due_followup_enrollments × organization stopped", () => {
  it("⭐ does not return the expired amount from the suspended org; returns that of the active org (control)", async () => {
    await seedOrg(ORG_SUSPENDED);
    await seedOrg(ORG_ACTIVE);
    const ofSuspended = await seedEnrollment(ORG_SUSPENDED, TRIGGER_END, "t1");
    const ofActive = await seedEnrollment(ORG_ACTIVE, TRIGGER_END, "t1");
    await suspend(ORG_SUSPENDED);

    const { rows } = await pool.query<{ id: string }>(`select id from fn_claim_due_followup_enrollments(50, 60)`);
    const reclamados = rows.map((r) => r.id);
    expect(reclamados).toContain(ofActive);
    expect(reclamados).not.toContain(ofSuspended);


    const { rows: row } = await pool.query(`select claimed_until, status from followup_enrollments where id = $1`, [
      ofSuspended,
    ]);
    expect(row[0]).toMatchObject({ claimed_until: null, status: "active" });
  });
});

describe("suspend and reactivate with the subscription stopped in an action node", () => {
  it("⭐ registration resumes on reactivation: it doesn't die, it doesn't open followup_dead and leaves in a new shift", async () => {
    await seedOrg(ORG_SUSPENDED);
    const enrollment = await seedEnrollment(ORG_SUSPENDED, ACTION_END, "a1");



    await runFollowupTick(deps(), { limit: 5 });
    expect(await shifts(enrollment)).toEqual(["pending"]);
    for (let i = 0; i < MAX_ACTION_RECHECKS - 1; i++) {
      await win(enrollment);
      await runFollowupTick(deps(), { limit: 5 });
    }
    expect((await pool.query(`select status from followup_enrollments where id = $1`, [enrollment])).rows[0].status).toBe(
      "active",
    );

    await suspend(ORG_SUSPENDED);
    expect(await shifts(enrollment)).toEqual(["failed|org_nao_operante"]);


    await win(enrollment);
    const suspended = await runFollowupTick(deps(), { limit: 5 });
    expect(suspended.claimed).toBe(0);

    await reactivate(ORG_SUSPENDED);
    await win(enrollment);
    const resume = await runFollowupTick(deps(), { limit: 5 });
    expect(resume.dead).toBe(0);
    expect(await shifts(enrollment)).toEqual(["failed|org_nao_operante", "pending"]);


    await completeTurnForEnrollment(createPgAdminClient(pool), ORG_SUSPENDED, enrollment, "a1", { kind: "sent" });
    const { rows } = await pool.query(`select status, current_node_id from followup_enrollments where id = $1`, [
      enrollment,
    ]);
    expect(rows[0]).toMatchObject({ status: "active", current_node_id: "e1" });
    const { rows: mortos } = await pool.query(
      `select count(*)::int as n from agent_inbox_items where organization_id = $1 and kind = 'followup_dead'`,
      [ORG_SUSPENDED],
    );
    expect(mortos[0].n).toBe(0);
  });
});

describe("the turn_discarded event is only for the server", () => {
  const MANAGER = "c0de0496-f011-4000-8000-0000000000aa";


  async function insertDiscard(
    role: "authenticated" | "service_role",
    enrollment: string,
    key: string,
  ): Promise<void> {
    const customer = await pool.connect();
    try {
      await customer.query("begin");
      await customer.query(`set local role ${role}`);
      if (role === "authenticated") {
        await customer.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: MANAGER })]);
      }
      await customer.query(
        `insert into public.followup_enrollment_events
           (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
         values ($1, $2, 'a1', 'turn_discarded', '{}', $3)`,
        [ORG_SUSPENDED, enrollment, key],
      );
      await customer.query("commit");
    } catch (err) {
      await customer.query("rollback");
      throw err;
    } finally {
      customer.release();
    }
  }

  it("⭐ session manager is rejected by trigger (42501 followup_step_internal); service_role writes", async () => {
    await seedOrg(ORG_SUSPENDED);
    await pool.query(`insert into auth.users (id, email) values ($1, 'manager-0501@invariant.test') on conflict do nothing`, [
      MANAGER,
    ]);
    await pool.query(
      `insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1, $2, 'manager', now())
       on conflict (user_id, organization_id) do update set role = 'manager', accepted_at = now()`,
      [MANAGER, ORG_SUSPENDED],
    );
    const enrollment = await seedEnrollment(ORG_SUSPENDED, ACTION_END, "a1");

    const refusal = await insertDiscard("authenticated", enrollment, "a1:1:descartado").then(
      () => null,
      (err: { code?: string; message?: string }) => err,
    );
    expect(refusal).toMatchObject({ code: "42501", message: "followup_step_internal" });

    await insertDiscard("service_role", enrollment, "a1:1:descartado");
    const { rows } = await pool.query(
      `select count(*)::int as n from followup_enrollment_events where enrollment_id = $1 and event_type = 'turn_discarded'`,
      [enrollment],
    );
    expect(rows[0].n).toBe(1);
  });
});

describe("the shipping shift that was already RUNNING at the time of suspension", () => {
  async function untilShiftRunInSuspension(): Promise<{ inscricao: string; turno: string }> {
    await seedOrg(ORG_SUSPENDED);
    const enrollment = await seedEnrollment(ORG_SUSPENDED, ACTION_END, "a1");
    await runFollowupTick(deps(), { limit: 5 });
    for (let i = 0; i < MAX_ACTION_RECHECKS - 1; i++) {
      await win(enrollment);
      await runFollowupTick(deps(), { limit: 5 });
    }

    const { rows } = await pool.query<{ id: string }>(
      `update job_queue set status = 'running', locked_by = 'w1', locked_at = now()
        where kind = 'followup_turn' and payload->>'followup_enrollment_id' = $1 returning id`,
      [enrollment],
    );
    await suspend(ORG_SUSPENDED);
    expect(await shifts(enrollment), "a C0 não toca o que está rodando").toEqual(["running"]);
    return { inscricao: enrollment, turno: rows[0]!.id };
  }

  const discard = async (shift: string): Promise<boolean> =>
    (await pool.query<{ gravou: boolean }>(`select public.fn_followup_turno_descartado($1, $2) as gravou`, [ORG_SUSPENDED, shift]))
      .rows[0]!.gravou;

  it("⭐ worker writes turn_discarded before canceling: reactivation enqueues a new turn, without followup_dead", async () => {
    const { inscricao: enrollment, turno: shift } = await untilShiftRunInSuspension();

    expect(await discard(shift)).toBe(true);
    expect(await discard(shift), "idempotente: o 2º registro não duplica o evento").toBe(false);
    await cancelJob(pool, shift, "w1", "This company's account is suspended.");

    await reactivate(ORG_SUSPENDED);
    await win(enrollment);
    const resume = await runFollowupTick(deps(), { limit: 5 });
    expect(resume.dead).toBe(0);
    expect(await shifts(enrollment)).toEqual(["failed|A conta desta empresa está suspensa.", "pending"]);
    const { rows: mortos } = await pool.query(
      `select count(*)::int as n from agent_inbox_items where organization_id = $1 and kind = 'followup_dead'`,
      [ORG_SUSPENDED],
    );
    expect(mortos[0].n).toBe(0);
  });

  it("control: without the event, the same sequence kills the registration (the defect that the registration closes)", async () => {
    const { inscricao: enrollment, turno: shift } = await untilShiftRunInSuspension();
    await cancelJob(pool, shift, "w1", "This company's account is suspended.");

    await reactivate(ORG_SUSPENDED);
    await win(enrollment);
    const resume = await runFollowupTick(deps(), { limit: 5 });
    expect(resume.dead).toBe(1);
  });

  it("only the server executes fn_followup_turno_descartado", async () => {
    const { rows } = await pool.query(
      `select r as papel, has_function_privilege(r, 'public.fn_followup_turno_descartado(uuid, uuid)', 'execute') as pode
         from unnest(array['anon', 'authenticated', 'service_role']) r order by r`,
    );
    expect(rows).toEqual([
      { papel: "anon", pode: false },
      { papel: "authenticated", pode: false },
      { papel: "service_role", pode: true },
    ]);
  });
});

describe("0510: the turn warning does not count the sending shift that the engine redoes", () => {
  it("⭐ turn send_message discarded WITH turn_discarded does not become 'step discarded' in org_reactivada", async () => {
    await seedOrg(ORG_SUSPENDED);
    const enrollment = await seedEnrollment(ORG_SUSPENDED, ACTION_END, "a1");
    await runFollowupTick(deps(), { limit: 5 });
    expect(await shifts(enrollment)).toEqual(["pending"]);
    const { rows: milestone } = await pool.query<{ agora: string }>(`select clock_timestamp()::text as agora`);

    await suspend(ORG_SUSPENDED);
    expect(await shifts(enrollment)).toEqual(["failed|org_nao_operante"]);
    const { rows: event } = await pool.query(
      `select count(*)::int as n from followup_enrollment_events where enrollment_id = $1 and event_type = 'turn_discarded'`,
      [enrollment],
    );
    expect(event[0].n).toBe(1);

    await reactivate(ORG_SUSPENDED);
    const { rows: returnValue } = await pool.query(
      `select payload->>'passos_descartados' as passos from event_log
        where organization_id = $1 and event_type = 'tenant.reactivated' and created_at >= $2::timestamptz
        order by created_at desc limit 1`,
      [ORG_SUSPENDED, milestone[0]!.agora],
    );
    expect(returnValue[0]?.passos).toBe("0");
    const { rows: notices } = await pool.query(
      `select count(*)::int as n from agent_inbox_items
        where organization_id = $1 and kind = 'org_reativada' and created_at >= $2::timestamptz`,
      [ORG_SUSPENDED, milestone[0]!.agora],
    );
    expect(notices[0].n).toBe(0);
  });
});
