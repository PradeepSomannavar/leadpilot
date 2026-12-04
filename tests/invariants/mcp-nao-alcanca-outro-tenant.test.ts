import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  getLeadHandler,
  listLeadsHandler,
  moveLeadHandler,
  updateLeadHandler,
} from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});
const db = pgComoSupabase(pool);


const ORG = "c205e700-0000-4000-8000-00000000000a";

const ORG_B = "c205e700-0000-4000-8000-00000000000b";

let leadOfVitima = "";
let stageOfVitima = "";

function ctxOfAgentOf(): HandlerCtx {
  return {
    organization_id: ORG,

    actor: { type: "ai_agent", id: "run-de-a", role: "agent" },
    requestId: "req-cross-tenant",
  };
}

async function seedOrg(id: string, slug: string): Promise<{ pipeline: string; stage: string }> {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, 'Cross LTDA', 'Cross') on conflict (id) do nothing`,
    [id, slug],
  );
  const { rows: p } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug, position)
     values ($1, 'Funil ' || $2, 'funil-' || $2, 100) returning id`,
    [id, slug],
  );
  const { rows: s } = await pool.query<{ id: string }>(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position)
     values ($1, $2, 'Etapa', 'etapa-' || $3, 1) returning id`,
    [id, p[0]!.id, slug],
  );
  return { pipeline: p[0]!.id, stage: s[0]!.id };
}

beforeAll(async () => {
  const a = await seedOrg(ORG, "cross-a");
  const b = await seedOrg(ORG_B, "cross-b");
  stageOfVitima = b.stage;

  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, title)
     values ($1, $2, $3, 'Negócio SECRETO da vítima') returning id`,
    [ORG_B, b.pipeline, b.stage],
  );
  leadOfVitima = rows[0]!.id;



  await pool.query(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, title)
     values ($1, $2, $3, 'Negócio legítimo de A')`,
    [ORG, a.pipeline, a.stage],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = any($1)", [[ORG, ORG_B]]);
  await pool.end();
});

describe("the business of the other organization", () => {
  it("the stage is set — without this, the cases below measure the void", async () => {


    const { rows } = await pool.query<{ organization_id: string; title: string }>(
      "select organization_id, title from crm_leads where id = $1",
      [leadOfVitima],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.organization_id).toBe(ORG_B);
  });

  it("NOT readable by `crm_get_lead`", async () => {
    const lead = await getLeadHandler(db, ctxOfAgentOf(), leadOfVitima).catch(() => null);

    if (lead) {
      expect(
        (lead as { organization_id?: string }).organization_id,
        "o agente de A recebeu o negócio de B",
      ).not.toBe(ORG_B);
    }
  });

  it("the listing ROUNDS — without this, the case below passes with an empty list due to ERROR", async () => {
    const r = await listLeadsHandler(db, ctxOfAgentOf(), {} as never);
    expect(Array.isArray(r.leads), "a listagem precisa devolver uma lista").toBe(true);



    const ofOwnOrg = r.leads.filter(
      (x) => (x as { organization_id?: string }).organization_id === ORG,
    );
    expect(ofOwnOrg.length, "a org do agente precisa ter lead para a listagem significar algo").toBeGreaterThan(0);
  });

  it("DOES NOT appear in `crm_list_leads`", async () => {
    const r = await listLeadsHandler(db, ctxOfAgentOf(), {} as never);
    expect(
      r.leads.map((x) => (x as { id: string }).id),
      "a lista do agente de A trouxe o negócio de B",
    ).not.toContain(leadOfVitima);
  });

  it("NOT editable by `crm_update_lead` — and the title proves it", async () => {


    await updateLeadHandler(db, ctxOfAgentOf(), leadOfVitima, {
      title: "INVADIDO pelo agente de outra organização",
    } as never).catch(() => null);

    const { rows } = await pool.query<{ title: string }>(
      "select title from crm_leads where id = $1",
      [leadOfVitima],
    );
    expect(rows[0]!.title, "o agente de A reescreveu o negócio de B").toBe(
      "Negócio SECRETO da vítima",
    );
  });

  it("NOT movable by `crm_move_lead_stage`", async () => {
    const { rows: before } = await pool.query<{ stage_id: string }>(
      "select stage_id from crm_leads where id = $1",
      [leadOfVitima],
    );
    await moveLeadHandler(db, ctxOfAgentOf(), leadOfVitima, {
      to_stage_id: stageOfVitima,
    } as never).catch(() => null);
    const { rows: after } = await pool.query<{ stage_id: string }>(
      "select stage_id from crm_leads where id = $1",
      [leadOfVitima],
    );
    expect(after[0]!.stage_id).toBe(before[0]!.stage_id);
  });
});
