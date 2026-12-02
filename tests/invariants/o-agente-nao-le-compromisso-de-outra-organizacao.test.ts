import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  buildCompromissosBlock,
  compromissosDoContato,
} from "@/lib/agent-engine/agent/compromissos-do-contato";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  host: "127.0.0.1",
  port: PORT,
  user: "postgres",
  password: "postgres",
  database: "postgres",
});

const ORG = "c0a1a545-0000-4000-8000-00000000000a";
const ORG_B = "c0a1a545-0000-4000-8000-00000000000b";

const NOW = new Date("2026-01-01T12:00:00.000Z");
const TITULO_OF_B = "Retorno da cliente da B";
const TITULO_OF = "Avaliação do cliente da A";

let contactOfB = "";
let contactOf = "";

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "compromisso-cross-a"],
    [ORG_B, "compromisso-cross-b"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Compromisso Cross LTDA', 'Compromisso Cross') on conflict (id) do nothing`,
      [id, slug],
    );
  }

  const b = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name) values ($1, 'Cliente da B') returning id`,
    [ORG_B],
  );
  contactOfB = b.rows[0]!.id;

  const a = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name) values ($1, 'Cliente da A') returning id`,
    [ORG],
  );
  contactOf = a.rows[0]!.id;

  for (const [org, contact, title] of [
    [ORG_B, contactOfB, TITULO_OF_B],
    [ORG, contactOf, TITULO_OF],
  ] as const) {
    await pool.query(
      `insert into calendar_appointments (organization_id, contact_id, title, starts_at, ends_at, status)
       values ($1, $2, $3, '2030-03-10 14:00:00+00', '2030-03-10 15:00:00+00', 'confirmed')`,
      [org, contact, title],
    );
  }
});

afterAll(async () => {
  await pool.end();
});

describe("contact appointments, with two organizations in the bank", () => {
  it("the stage is set: each organization has a contact with a future commitment", async () => {

    expect(contactOf).not.toBe("");
    expect(contactOfB).not.toBe("");
    const { rows } = await pool.query<{ organization_id: string; n: string }>(
      `select organization_id, count(*)::text as n from calendar_appointments
        where organization_id in ($1, $2) group by organization_id order by organization_id`,
      [ORG, ORG_B],
    );
    expect(rows.map((r) => [r.organization_id, r.n])).toEqual([
      [ORG, "1"],
      [ORG_B, "1"],
    ]);
  });

  it("positive control: the owner organization reads the contact's own commitment", async () => {


    const ofB = await compromissosDoContato(pool, ORG_B, contactOfB, NOW);
    expect(ofB.map((c) => c.title)).toEqual([TITULO_OF_B]);

    const blockOf = await buildCompromissosBlock(pool, ORG, contactOf, NOW);
    expect(blockOf).toContain(TITULO_OF);
  });

  it("Organization A, called with B's contact, does not read B's commitment", async () => {
    const leaked = await compromissosDoContato(pool, ORG, contactOfB, NOW);
    expect(
      leaked.map((c) => c.title),
      "o motor da organização A leu compromisso da organização B",
    ).toEqual([]);
  });

  it("and the block that goes to A's agent prompt is empty", async () => {

    const block = await buildCompromissosBlock(pool, ORG, contactOfB, NOW);
    expect(block, "o prompt do agente da organização A recebeu compromisso da B").toBe("");
  });
});
