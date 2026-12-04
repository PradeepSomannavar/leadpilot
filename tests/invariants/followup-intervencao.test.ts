import { criarOrigemDeFollowup as createOrigemDeFollowup } from "./followup-service-origin";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

import { runFollowupTick, type FollowupJobRequest, type TickDeps } from "@/lib/followup/engine";
import { completeTurnForEnrollment, createPgAdminClient } from "@/lib/followup/turn-bridge";
import type { FlowGraph } from "@/lib/followup/graph-schema";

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

const db = createPgAdminClient(pool);

const GRAPH: FlowGraph = {
  nodes: [
    {
      id: "acao",
      type: "action",
      label: "Cutucada",
      position: { x: 0, y: 0 },
      config: { mode: "ai_message", prompt_hint: "lembre do orçamento" },
    },
    { id: "fim", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [{ id: "acao-fim", source: "acao", target: "fim", priority: 0, condition: { type: "always" } }],
};

interface Scenario {
  org: string;
  contactId: string;
  pointerId: string;
  versionId: string;
}

async function buildsScenario(label: string): Promise<Scenario> {
  const name = `intervencao-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { rows: orgRows } = await pool.query<{ id: string }>(
    `insert into organizations (slug, legal_name, display_name)
     values ($1, $2, $3) returning id`,
    [name, name, name],
  );
  const org = orgRows[0]!.id;

  const { rows: contactRows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name) values ($1, 'Cliente da pausa') returning id`,
    [org],
  );
  const { rows: versionRows } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [org, JSON.stringify(GRAPH)],
  );
  const versionId = versionRows[0]!.id;
  const { rows: pointerRows } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id)
     values ($1, $2, 'active', $3) returning id`,
    [org, `Fluxo ${label} ${Date.now()}-${Math.random()}`, versionId],
  );

  return { org, contactId: contactRows[0]!.id, pointerId: pointerRows[0]!.id, versionId };
}

async function createsEnrollment(
  c: Scenario,
  opts: { status?: string; comRelogio?: boolean; contactId?: string; stepsTaken?: number } = {},
): Promise<string> {
  const status = opts.status ?? "active";
  const clock = opts.comRelogio ?? true;
  const boundary = await createOrigemDeFollowup(pool, c.org, opts.contactId ?? c.contactId);
  const { rows } = await pool.query<{ id: string }>(
    `insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, steps_taken, conversation_id, service_boundary)
     values ($1, $2, $3, $4, 'acao', $5, case when $6 then now() - interval '1 second' else null end, $7, $8, $9::jsonb)
     returning id`,
    [c.org, c.pointerId, c.versionId, opts.contactId ?? c.contactId, status, clock, opts.stepsTaken ?? 0, boundary.conversation_id, JSON.stringify(boundary)],
  );
  return rows[0]!.id;
}

async function readsEnrollment(id: string): Promise<Record<string, unknown>> {
  const { rows } = await pool.query(`select * from followup_enrollments where id = $1`, [id]);
  return rows[0]!;
}

function tickDeps(jobs: FollowupJobRequest[]): TickDeps {
  return { db, clock: () => new Date(), enqueueJob: async (job) => void jobs.push(job) };
}

describe("manual pause — what the bank guarantees", () => {
  it("accepts paused_manual without clock, and continues to refuse active without clock", async () => {
    const c = await buildsScenario("check");
    const id = await createsEnrollment(c, { status: "paused_manual", comRelogio: false });
    expect((await readsEnrollment(id)).status).toBe("paused_manual");



    await expect(
      pool.query(
        `insert into followup_enrollments
           (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at)
         values ($1, $2, $3, $4, 'acao', 'active', null)`,
        [c.org, c.pointerId, c.versionId, c.contactId],
      ),
    ).rejects.toThrow(/violates check constraint/i);
  });

  it("the worker claim no longer sees the paused enrollment", async () => {
    const c = await buildsScenario("claim");
    const paused = await createsEnrollment(c, { status: "paused_manual", comRelogio: false });



    const { rows: other } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name) values ($1, 'Cliente vencido') returning id`,
      [c.org],
    );
    const won = await createsEnrollment(c, { contactId: other[0]!.id });

    const reclamados = await db.claimDueEnrollments(50, 120);
    const ids = reclamados.map((e) => e.id);
    expect(ids).toContain(won);
    expect(ids).not.toContain(paused);
  });

  it("paused occupies the contact spot in the ORGANIZATION — not even a second is created in any other flow", async () => {
    const c = await buildsScenario("unico");
    await createsEnrollment(c, { status: "paused_manual", comRelogio: false });

    const { rows: otherVersion } = await pool.query<{ id: string }>(
      `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
      [c.org, JSON.stringify(GRAPH)],
    );
    const { rows: otherPointer } = await pool.query<{ id: string }>(
      `insert into followup_flow_pointers (organization_id, name, status, active_version_id)
       values ($1, $2, 'active', $3) returning id`,
      [c.org, `Outro fluxo ${Date.now()}-${Math.random()}`, otherVersion[0]!.id],
    );

    await expect(
      createsEnrollment(
        { ...c, pointerId: otherPointer[0]!.id, versionId: otherVersion[0]!.id },
        { status: "active" },
      ),
    ).rejects.toThrow(/idx_followup_enrollments_one_live|duplicate key/i);
  });
});

describe("the turn that ends after the break", () => {
  it("DO NOT advance or reactivate an enrollment paused by a person", async () => {
    const c = await buildsScenario("stale");
    const id = await createsEnrollment(c, { status: "paused_manual", comRelogio: false });



    await completeTurnForEnrollment(db, c.org, id, "acao", { kind: "sent" });

    const after = await readsEnrollment(id);
    expect(after.status).toBe("paused_manual");
    expect(after.current_node_id).toBe("acao");
    expect(after.next_eval_at).toBeNull();
  });

  it("POSITIVE CONTROL: the same turn, on an enrollment that is walking, advances", async () => {
    const c = await buildsScenario("controle");
    const id = await createsEnrollment(c, { status: "active" });

    await completeTurnForEnrollment(db, c.org, id, "acao", { kind: "sent" });

    const after = await readsEnrollment(id);
    expect(after.current_node_id).toBe("fim");
    expect(after.status).toBe("active");
  });
});

describe("the engine tick", () => {
  it("Go straight through the paused and work on what is due", async () => {
    const c = await buildsScenario("tick");
    const paused = await createsEnrollment(c, { status: "paused_manual", comRelogio: false });

    const jobs: FollowupJobRequest[] = [];
    await runFollowupTick(tickDeps(jobs), { limit: 50 });

    const after = await readsEnrollment(paused);
    expect(after.status).toBe("paused_manual");
    expect(after.steps_taken).toBe(0);
    expect(jobs.some((j) => j.payload.followup_enrollment_id === paused)).toBe(false);
  });
});
