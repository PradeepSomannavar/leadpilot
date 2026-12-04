import { afterAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import { createPgAdminClient } from "@/lib/followup/turn-bridge";

import { isolarFixtureDeFollowup } from "./followup-isolamento";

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
  await isolarFixtureDeFollowup(pool);
  await pool.end();
});

const db = createPgAdminClient(pool);

const ORG_LARGE = "f0000001-0000-4000-8000-00000000fa01";
const ORG_PEQUENA = "f0000002-0000-4000-8000-00000000fa02";

const GRAPH_MINIMUM = JSON.stringify({
  nodes: [
    { id: "t1", type: "trigger", label: "i", position: { x: 0, y: 0 }, config: {} },
    { id: "e1", type: "end", label: "f", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [{ id: "a", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
});

async function seedOrg(org: string, name: string): Promise<{ pointerId: string; versionId: string }> {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $3)
     on conflict (id) do nothing`,
    [org, `claim-justo-${name}`, name],
  );
  const { rows: v } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [org, GRAPH_MINIMUM],
  );
  const { rows: p } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id)
     values ($1, $2, 'active', $3) returning id`,
    [org, `Fluxo ${name} ${Date.now()}-${Math.random()}`, v[0]!.id],
  );
  return { pointerId: p[0]!.id, versionId: v[0]!.id };
}


async function seedExpired(
  org: string,
  ids: { pointerId: string; versionId: string },
  howMany: number,
  wonAgoMinutes: number,
): Promise<void> {
  await pool.query(
    `with novos as (
       insert into contacts (organization_id, display_name)
       select $1, 'Lead ' || g from generate_series(1, $2::int) g
       returning id
     )
     insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at)
     select $1, $3, $4, novos.id, 't1', 'active',
            now() - (($5::int + row_number() over (order by novos.id)) || ' minutes')::interval
       from novos`,
    [org, howMany, ids.pointerId, ids.versionId, wonAgoMinutes],
  );
}

beforeEach(async () => {
  await isolarFixtureDeFollowup(pool);
});

describe("fn_claim_due_followup_enrollments — rotation between organizations", () => {
  it("organization with ONE due date is served on the SAME tick as another organization with a full queue", async () => {
    const large = await seedOrg(ORG_LARGE, "grande");
    const pequena = await seedOrg(ORG_PEQUENA, "pequena");

    await seedExpired(ORG_LARGE, large, 25, 10);
    await seedExpired(ORG_PEQUENA, pequena, 1, 0);

    const reclamados = await db.claimDueEnrollments(20, 120);

    expect(reclamados).toHaveLength(20);
    const ofPequena = reclamados.filter((e) => e.organization_id === ORG_PEQUENA);


    expect(ofPequena).toHaveLength(1);
  });

  it("with ONE organization, the batch is the same as before: exactly the 20 oldest", async () => {
    const large = await seedOrg(ORG_LARGE, "grande");
    await seedExpired(ORG_LARGE, large, 25, 10);

    const reclamados = await db.claimDueEnrollments(20, 120);
    expect(reclamados).toHaveLength(20);

    const { rows } = await pool.query<{ next_eval_at: Date }>(
      `select next_eval_at from followup_enrollments
        where claimed_until is null and organization_id = $1`,
      [ORG_LARGE],
    );
    expect(rows).toHaveLength(5);

    const moreNewReclamado = Math.max(...reclamados.map((e) => new Date(e.next_eval_at!).getTime()));
    const moreOldOfOut = Math.min(...rows.map((r) => new Date(r.next_eval_at).getTime()));
    expect(moreNewReclamado).toBeLessThan(moreOldOfOut);
  });

  it("the lease continues to be valid: the next tick does not renew what has already been claimed", async () => {
    const large = await seedOrg(ORG_LARGE, "grande");
    await seedExpired(ORG_LARGE, large, 25, 10);

    const first = await db.claimDueEnrollments(20, 120);
    const second = await db.claimDueEnrollments(20, 120);

    expect(second).toHaveLength(5);
    const idsOfFirst = new Set(first.map((e) => e.id));
    expect(second.some((e) => idsOfFirst.has(e.id))).toBe(false);
  });

  it("three organizations divide the lot instead of the first one taking it all", async () => {
    const large = await seedOrg(ORG_LARGE, "grande");
    const pequena = await seedOrg(ORG_PEQUENA, "pequena");
    const third = await seedOrg("f0000003-0000-4000-8000-00000000fa03", "terceira");

    await seedExpired(ORG_LARGE, large, 30, 60);
    await seedExpired(ORG_PEQUENA, pequena, 30, 30);
    await seedExpired("f0000003-0000-4000-8000-00000000fa03", third, 30, 1);

    const reclamados = await db.claimDueEnrollments(21, 120);

    expect(reclamados).toHaveLength(21);
    const byOrg = new Map<string, number>();
    for (const e of reclamados) byOrg.set(e.organization_id, (byOrg.get(e.organization_id) ?? 0) + 1);
    expect([...byOrg.values()].sort()).toEqual([7, 7, 7]);
  });
});
