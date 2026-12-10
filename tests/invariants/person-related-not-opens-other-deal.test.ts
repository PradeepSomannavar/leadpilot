import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { emitAgentActivityForContact } from "@/lib/leads/agent-activity";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "d9045000-0000-4000-8000-000000000001";
const OTHER_ORG = "d9045000-0000-4000-8000-000000000002";
const PIPELINE = "d9045000-0000-4000-8000-000000000003";
const STAGE = "d9045000-0000-4000-8000-000000000004";
const PIPELINE_OF_LA = "d9045000-0000-4000-8000-000000000005";
const STAGE_OF_LA = "d9045000-0000-4000-8000-000000000006";


let sequence = 0;
function id(): string {
  sequence += 1;
  return `d9045000-0000-4000-8000-${String(1000 + sequence).padStart(12, "0")}`;
}

async function contact(org = ORG): Promise<string> {
  const c = id();
  await pool.query(`insert into contacts (id, organization_id, name) values ($1, $2, 'Pessoa')`, [c, org]);
  return c;
}

async function deal(
  main: string,
  status: "open" | "won" = "open",
  org = ORG,
  pipeline = PIPELINE,
  stage = STAGE,
): Promise<string> {
  const l = id();
  await pool.query(

    `insert into crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status, closed_at)
     values ($1, $2, $3, $4, $5, 'Cliente', $6, case when $6 = 'open' then null else now() end)`,
    [l, org, pipeline, stage, main, status],
  );
  return l;
}


async function relacionar(lead: string, person: string, org = ORG): Promise<void> {
  await pool.query(
    `insert into crm_lead_links (organization_id, lead_id, target_kind, target_id, link_kind, metadata)
     values ($1, $2, 'contact', $3, 'related', '{"papel":"Comprador"}'::jsonb)`,
    [org, lead, person],
  );
}

async function be(person: string, org = ORG): Promise<string | null> {
  const { rows } = await pool.query<{ id: string | null }>(
    `select public.fn_nascer_lead_da_conversa($1, $2, $3, $4, 'Negócio', 'whatsapp') as id`,
    [org, person, PIPELINE, STAGE],
  );
  return rows[0]!.id;
}

async function dealsOf(person: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from crm_leads where contact_id = $1`,
    [person],
  );
  return Number(rows[0]!.n);
}

async function callOf(person: string) {
  return emitAgentActivityForContact({
    pool,
    organizationId: ORG,
    contactId: person,
    type: "voice_call_missed",
    reason: "Chamada de voz perdida",
    sourceModule: "voice_calls",
    sourceId: id(),
  });
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-9045', 'Distribuidora LTDA', 'Distribuidora'),
            ($2, 'org-9045-vizinha', 'Vizinha LTDA', 'Vizinha')
     on conflict (id) do nothing`,
    [ORG, OTHER_ORG],
  );
  for (const [pipeline, stage, org, suffix] of [
    [PIPELINE, STAGE, ORG, "a"],
    [PIPELINE_OF_LA, STAGE_OF_LA, OTHER_ORG, "b"],
  ] as const) {
    await pool.query(
      `insert into crm_pipelines (id, organization_id, name, slug) values ($1, $2, 'Funil', $3)`,
      [pipeline, org, `funil-9045-${suffix}`],
    );
    await pool.query(
      `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
       values ($1, $2, $3, 'Entrada', 'entrada', 1)`,
      [stage, org, pipeline],
    );
  }
});

afterAll(async () => {
  await pool.end();
});

describe("fn_nascer_lead_da_conversa — the related person (9045)", () => {
  it("⭐ person related to an open business DOES NOT open another card", async () => {
    const owner = await contact();
    const buyer = await contact();
    await relacionar(await deal(owner), buyer);

    expect(await be(buyer)).toBeNull();
    expect(await dealsOf(buyer)).toBe(0);
  });

  it("WIN business does not hold anyone back: the person wins a card, as the principal would win", async () => {
    const owner = await contact();
    const buyer = await contact();
    await relacionar(await deal(owner, "won"), buyer);

    expect(await be(buyer)).not.toBeNull();
    expect(await dealsOf(buyer)).toBe(1);
  });

  it("link from ANOTHER organization does not silence the ingestion of this", async () => {
    const person = await contact();


    const ofLa = await deal(await contact(OTHER_ORG), "open", OTHER_ORG, PIPELINE_OF_LA, STAGE_OF_LA);
    await relacionar(ofLa, person, OTHER_ORG);

    expect(await be(person)).not.toBeNull();
  });

  it("control: the main keeps receiving NULL in the second message", async () => {
    const owner = await contact();
    expect(await be(owner)).not.toBeNull();
    expect(await be(owner)).toBeNull();
    expect(await dealsOf(owner)).toBe(1);
  });

  it("control: contact without any link gains card", async () => {
    expect(await be(await contact())).not.toBeNull();
  });
});

describe("emitAgentActivityForContact — the activity of the related person", () => {
  it("⭐ buyer's missed call lands on customer's business", async () => {
    const owner = await contact();
    const buyer = await contact();
    const ofCustomer = await deal(owner);
    await relacionar(ofCustomer, buyer);

    expect(await callOf(buyer)).toEqual({ routed: true, leadId: ofCustomer });
    const { rows } = await pool.query<{ lead_id: string; contact_id: string }>(
      `select lead_id, contact_id from crm_lead_activities
        where organization_id = $1 and contact_id = $2 and type = 'voice_call_missed'`,
      [ORG, buyer],
    );

    expect(rows).toEqual([{ lead_id: ofCustomer, contact_id: buyer }]);
  });

  it("⭐ the business in which the contact is MAIN wins the business in which it is related", async () => {
    const owner = await contact();
    const manager = await contact();
    await relacionar(await deal(owner), manager);
    const ofManager = await deal(manager);

    expect(await callOf(manager)).toEqual({ routed: true, leadId: ofManager });
  });

  it("business won from the customer does not receive the activity of the related person", async () => {
    const owner = await contact();
    const buyer = await contact();
    await relacionar(await deal(owner, "won"), buyer);

    expect(await callOf(buyer)).toEqual({ routed: false, reason: "no_open_lead" });
  });

  it("link from another organization does not take the activity there", async () => {
    const person = await contact();
    const ofLa = await deal(await contact(OTHER_ORG), "open", OTHER_ORG, PIPELINE_OF_LA, STAGE_OF_LA);
    await relacionar(ofLa, person, OTHER_ORG);

    expect(await callOf(person)).toEqual({ routed: false, reason: "no_open_lead" });
  });
});
