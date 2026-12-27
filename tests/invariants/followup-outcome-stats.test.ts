import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

import { aggregateFollowupOutcomes } from "@/lib/followup/outcome-stats";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:invariants` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

afterAll(async () => {
  await pool.end();
});



let orgSeq = 0;
function nextOrgId(): string {
  orgSeq += 1;
  return `eeeeee${String(orgSeq).padStart(2, "0")}-0000-4000-8000-000000000001`;
}

async function seedOrg(org: string): Promise<void> {
  const name = `followup-outcome-${org.slice(0, 8)}`;
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4) on conflict (id) do nothing`,
    [org, name, name, name],
  );
}

async function seedContact(org: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name) values ($1, 'Outcome Stats Contact') returning id`,
    [org],
  );
  return rows[0]!.id;
}

async function seedPointer(org: string, name: string, activeVersionId: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id)
     values ($1, $2, 'active', $3) returning id`,
    [org, name, activeVersionId],
  );
  return rows[0]!.id;
}

async function seedVersion(org: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, '{}'::jsonb) returning id`,
    [org],
  );
  return rows[0]!.id;
}

async function seedEnrollment(params: {
  org: string;
  pointerId: string;
  versionId: string;
  status: "active" | "waiting_reply" | "paused_handoff" | "completed" | "cancelled" | "dead";
  outcome: "converted" | "replied" | "exhausted" | "opted_out" | "handoff" | null;
}): Promise<void> {
  const contactId = await seedContact(params.org);
  const isLive = params.status === "active" || params.status === "waiting_reply";
  await pool.query(
    `insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, outcome)
     values ($1, $2, $3, $4, 'n1', $5, ${isLive ? "now() + interval '1 hour'" : "null"}, $6)`,
    [params.org, params.pointerId, params.versionId, contactId, params.status, params.outcome],
  );
}

describe("aggregateFollowupOutcomes", () => {
  it("aggregates counters + conversion_rate by pointer/version, isolating org and excluding dead from the terminal", async () => {
    const orgLocal = nextOrgId();
    const orgB = nextOrgId();
    await seedOrg(orgLocal);
    await seedOrg(orgB);

    const v1 = await seedVersion(orgLocal);
    const pointer1 = await seedPointer(orgLocal, "Flow A", v1);
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "completed", outcome: "converted" });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "completed", outcome: "converted" });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "cancelled", outcome: "replied" });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "completed", outcome: "exhausted" });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "cancelled", outcome: "opted_out" });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "cancelled", outcome: "handoff" });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "active", outcome: null });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "waiting_reply", outcome: null });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "cancelled", outcome: null });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v1, status: "dead", outcome: null });


    const v2 = await seedVersion(orgLocal);
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v2, status: "completed", outcome: "converted" });
    await seedEnrollment({ org: orgLocal, pointerId: pointer1, versionId: v2, status: "dead", outcome: null });


    const v3 = await seedVersion(orgLocal);
    const pointer2 = await seedPointer(orgLocal, "Flow B", v3);
    await seedEnrollment({ org: orgLocal, pointerId: pointer2, versionId: v3, status: "active", outcome: null });
    await seedEnrollment({ org: orgLocal, pointerId: pointer2, versionId: v3, status: "active", outcome: null });
    await seedEnrollment({ org: orgLocal, pointerId: pointer2, versionId: v3, status: "waiting_reply", outcome: null });


    const v4 = await seedVersion(orgB);
    const pointer3 = await seedPointer(orgB, "Flow C", v4);
    for (let i = 0; i < 5; i++) {
      await seedEnrollment({ org: orgB, pointerId: pointer3, versionId: v4, status: "completed", outcome: "converted" });
    }

    const statsLocal = await aggregateFollowupOutcomes(pool, orgLocal);
    expect(statsLocal).toHaveLength(3);

    const flowAv1 = statsLocal.find((s) => s.pointer_id === pointer1 && s.version_id === v1);
    expect(flowAv1).toBeDefined();
    expect(flowAv1!.flow_name).toBe("Flow A");
    expect(flowAv1!.counts).toEqual({
      converted: 2,
      replied: 1,
      exhausted: 1,
      opted_out: 1,
      handoff: 1,
      in_flight: 2,
    });
    expect(flowAv1!.total).toBe(10);
    expect(flowAv1!.conversion_rate).toBeCloseTo(2 / 7);

    const flowAv2 = statsLocal.find((s) => s.pointer_id === pointer1 && s.version_id === v2);
    expect(flowAv2).toBeDefined();
    expect(flowAv2!.counts.converted).toBe(1);
    expect(flowAv2!.total).toBe(2);
    expect(flowAv2!.conversion_rate).toBe(1);

    const flowB = statsLocal.find((s) => s.pointer_id === pointer2 && s.version_id === v3);
    expect(flowB).toBeDefined();
    expect(flowB!.flow_name).toBe("Flow B");
    expect(flowB!.counts.in_flight).toBe(3);
    expect(flowB!.total).toBe(3);
    expect(flowB!.conversion_rate).toBeNull();


    expect(statsLocal.some((s) => s.pointer_id === pointer3)).toBe(false);

    const statsB = await aggregateFollowupOutcomes(pool, orgB);
    expect(statsB).toHaveLength(1);
    expect(statsB[0]!.pointer_id).toBe(pointer3);
    expect(statsB[0]!.flow_name).toBe("Flow C");
    expect(statsB[0]!.counts.converted).toBe(5);
    expect(statsB[0]!.total).toBe(5);
    expect(statsB[0]!.conversion_rate).toBe(1);
    expect(statsB.some((s) => s.pointer_id === pointer1 || s.pointer_id === pointer2)).toBe(false);
  });

  it("returns empty array for org without any follow-up enrollment", async () => {
    const org = nextOrgId();
    await seedOrg(org);
    const stats = await aggregateFollowupOutcomes(pool, org);
    expect(stats).toEqual([]);
  });
});
