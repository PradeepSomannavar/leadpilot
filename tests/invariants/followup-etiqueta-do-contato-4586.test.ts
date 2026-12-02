import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import { createSupabaseAdminClient, runFollowupTick, type FollowupJobRequest, type TickDeps } from "@/lib/followup/engine";
import { flowGraphSchema, type FlowGraph } from "@/lib/followup/graph-schema";
import { createPgAdminClient } from "@/lib/followup/turn-bridge";

import { pgComoSupabase } from "../pg-como-supabase";
import { isolarFixtureDeFollowup } from "./followup-isolamento";
import { criarOrigemDeFollowup as createOrigemDeFollowup } from "./followup-service-origin";
import { relogioAncoradoNoBanco } from "./followup-relogio";

if (!process.env.TEST_DB_CONTAINER) {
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

const P = { x: 0, y: 0 };
const NICHO = "dentista";


function graphOfLabel(tag: string): FlowGraph {
  return {
    nodes: [
      { id: "t1", type: "trigger", label: "Start", position: P, config: {} },
      {
        id: "c1",
        type: "condition",
        label: `É ${tag}?`,
        position: P,
        config: { combinator: "and", checks: [{ field: "tag", op: "eq", value: tag }] },
      },
      { id: "e_nicho", type: "end", label: "Texto do nicho", position: P, config: { outcome: "converted" } },
      { id: "e_padrao", type: "end", label: "Texto padrão", position: P, config: { outcome: "exhausted" } },
    ],
    edges: [
      { id: "t1-c1", source: "t1", target: "c1", priority: 0, condition: { type: "always" } },
      { id: "c1-sim", source: "c1", target: "e_nicho", priority: 0, condition: { type: "cond_result", value: true } },
      { id: "c1-nao", source: "c1", target: "e_padrao", priority: 0, condition: { type: "cond_result", value: false } },
    ],
  };
}

interface Fixture {
  org: string;
  contactId: string;
  leadId: string;
  pipelineId: string;
  stageId: string;
}

async function seedLeadDacampanha(params: {
  etiquetasDoContato: string[];
  etiquetasDoCard: string[];
}): Promise<Fixture> {
  const org = randomUUID();
  const brand = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4)`,
    [org, `etiqueta-4586-${org.slice(0, 8)}`, `Etiqueta 4586 ${brand}`, `Etiqueta 4586 ${brand}`],
  );
  const { rows: contact } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, tags) values ($1, 'Lead da campanha', $2::text[]) returning id`,
    [org, params.etiquetasDoContato],
  );
  const { rows: pipeline } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug) values ($1, 'Prospecção', $2) returning id`,
    [org, `prospeccao-${brand}`.slice(0, 40)],
  );
  const pipelineId = pipeline[0]!.id;
  const { rows: stage } = await pool.query<{ id: string }>(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position) values ($1, $2, 'Abordado', $3, 1000) returning id`,
    [org, pipelineId, `abordado-${brand}`.slice(0, 40)],
  );
  const stageId = stage[0]!.id;
  const { rows: deal } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, contact_id, title, source, tags)
     values ($1, $2, $3, $4, 'Negócio da campanha', 'prospecting', $5::text[]) returning id`,
    [org, pipelineId, stageId, contact[0]!.id, params.etiquetasDoCard],
  );
  return { org, contactId: contact[0]!.id, leadId: deal[0]!.id, pipelineId, stageId };
}

async function seedFlowWithLabel(org: string, tag: string): Promise<{ pointerId: string; versionId: string }> {
  const graph = flowGraphSchema.parse(graphOfLabel(tag));
  const { rows: version } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [org, JSON.stringify(graph)],
  );
  const versionId = version[0]!.id;
  const { rows: pointer } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id)
     values ($1, $2, 'active', $3) returning id`,
    [org, `Fluxo por nicho ${Date.now()}-${Math.random()}`, versionId],
  );
  return { pointerId: pointer[0]!.id, versionId };
}

async function seedRegistration(params: {
  org: string;
  pointerId: string;
  versionId: string;
  contactId: string;
}): Promise<string> {
  const boundary = await createOrigemDeFollowup(pool, params.org, params.contactId);
  const { rows } = await pool.query<{ id: string }>(
    `insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at,
        steps_taken, attempts, max_attempts, conversation_id, service_boundary)
     values ($1, $2, $3, $4, 't1', 'active', now() - interval '1 second', 0, 0, 5, $5, $6::jsonb)
     returning id`,
    [params.org, params.pointerId, params.versionId, params.contactId, boundary.conversation_id, JSON.stringify(boundary)],
  );
  return rows[0]!.id;
}


async function runUntilBranch(): Promise<void> {
  const jobs: FollowupJobRequest[] = [];
  const deps: TickDeps = {
    db: createPgAdminClient(pool),
    clock: relogioAncoradoNoBanco(),
    enqueueJob: async (job) => {
      jobs.push(job);
    },
  };
  for (let i = 0; i < 2; i += 1) {
    const summary = await runFollowupTick(deps, { limit: 5 });
    expect(summary.failed, "o tick falhou — ver last_error da inscrição").toBe(0);
  }
}

async function inOfEnrollment(id: string): Promise<string> {
  const { rows } = await pool.query<{ current_node_id: string }>(
    `select current_node_id from followup_enrollments where id = $1`,
    [id],
  );
  return rows[0]!.current_node_id;
}

describe("#4586 — the campaign labels the CONTACT and the follow-up condition sees", () => {
  it("niche", async () => {
    const f = await seedLeadDacampanha({ etiquetasDoContato: [NICHO], etiquetasDoCard: [] });
    const { pointerId, versionId } = await seedFlowWithLabel(f.org, NICHO);
    const enrollmentId = await seedRegistration({ org: f.org, pointerId, versionId, contactId: f.contactId });

    await runUntilBranch();

    expect(await inOfEnrollment(enrollmentId)).toBe("e_nicho");
  });

  it("manual label on the CARD continues to be valid (the union does not change the box)", async () => {
    const f = await seedLeadDacampanha({ etiquetasDoContato: [], etiquetasDoCard: ["vip"] });
    const { pointerId, versionId } = await seedFlowWithLabel(f.org, "vip");
    const enrollmentId = await seedRegistration({ org: f.org, pointerId, versionId, contactId: f.contactId });

    await runUntilBranch();

    expect(await inOfEnrollment(enrollmentId)).toBe("e_nicho");
  });

  it("old card with no label on any of the boxes → standard branch, without breaking", async () => {
    const f = await seedLeadDacampanha({ etiquetasDoContato: [], etiquetasDoCard: [] });
    const { pointerId, versionId } = await seedFlowWithLabel(f.org, NICHO);
    const enrollmentId = await seedRegistration({ org: f.org, pointerId, versionId, contactId: f.contactId });

    await runUntilBranch();

    expect(await inOfEnrollment(enrollmentId)).toBe("e_padrao");
    const { rows } = await pool.query<{ status: string; last_error: string | null }>(
      `select status, last_error from followup_enrollments where id = $1`,
      [enrollmentId],
    );
    expect(rows[0]!.status).toBe("active");
    expect(rows[0]!.last_error).toBeNull();
  });

  it("the two production adapters read both boxes — the ruler is one", async () => {
    const f = await seedLeadDacampanha({ etiquetasDoContato: [NICHO], etiquetasDoCard: ["vip"] });


    const byREST = await createSupabaseAdminClient(pgComoSupabase(pool)).loadLeadFacts(
      f.org,
      f.contactId,
      f.pipelineId,
    );

    const byPg = await createPgAdminClient(pool).loadLeadFacts(f.org, f.contactId);

    for (const facts of [byREST, byPg]) {
      expect(facts.tags).toContain(NICHO);
      expect(facts.tags).toContain("vip");
      expect(facts.tags.filter((t) => t === NICHO)).toHaveLength(1);
    }
  });
});
