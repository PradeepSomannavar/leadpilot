import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PORT = process.env.TEST_DB_PORT ?? "54329";
const CONN =
  process.env.TEST_DB_URL ?? `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`;

const ORG = "00000000-0000-4000-8000-0000000000f1";
const CONTACT = "00000000-0000-4000-8000-0000000000f2";

let pool: Pool;


async function writesState(nextAction: string | null, wroteProposal: boolean) {
  const { rows } = await pool.query(
    `insert into lead_state (organization_id, contact_id, stage, qualification, next_action, next_action_seq)
     values ($1, $2, $3, $4::jsonb, $5, case when $6::boolean then 1 else 0 end)
     on conflict (organization_id, contact_id) do update
       set stage = excluded.stage,
           qualification = excluded.qualification,
           next_action = excluded.next_action,
           next_action_seq = lead_state.next_action_seq + case when $6::boolean then 1 else 0 end,
           updated_at = now()
     returning next_action, next_action_seq`,
    [ORG, CONTACT, "qualifying", "{}", nextAction, wroteProposal],
  );
  return rows[0] as { next_action: string | null; next_action_seq: string };
}

describe("identity of the next action (migration 0073)", () => {
  beforeAll(async () => {
    pool = new Pool({ connectionString: CONN });


    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, 'inv-0073', 'Org do invariante 0073', 'Org do invariante 0073')
       on conflict (id) do nothing`,
      [ORG],
    );
    await pool.query(
      `insert into contacts (id, organization_id, name, phone_number)
       values ($1, $2, 'Contato do invariante 0073', '+5511900000073')
       on conflict (id) do nothing`,
      [CONTACT, ORG],
    );
    await pool.query("delete from lead_state where organization_id = $1", [ORG]);
  });

  afterAll(async () => {
    await pool.query("delete from lead_state where organization_id = $1", [ORG]);
    await pool.query("delete from contacts where id = $1", [CONTACT]);
    await pool.query("delete from organizations where id = $1", [ORG]);
    await pool.end();
  });

  it("the SAME text written again is another proposal", () => {

    return (async () => {
      const a = await writesState("enviar proposta", true);
      const b = await writesState("enviar proposta", true);
      expect(a.next_action).toBe(b.next_action);
      expect(Number(b.next_action_seq)).toBe(Number(a.next_action_seq) + 1);
    })();
  });

  it("state writing that DOES NOT touch the proposal does not move the identity", async () => {
    const before = await writesState("enviar proposta", true);
    const after = await writesState(before.next_action, false);
    expect(Number(after.next_action_seq)).toBe(Number(before.next_action_seq));
    expect(after.next_action).toBe(before.next_action);
  });

  it("clearing the proposal is also writing, and counts", async () => {


    const before = await writesState("enviar proposta", true);
    const clean = await writesState(null, true);
    expect(clean.next_action).toBeNull();
    expect(Number(clean.next_action_seq)).toBe(Number(before.next_action_seq) + 1);
  });

  it("the column starts at 0 for those who already existed", async () => {
    await pool.query("delete from lead_state where organization_id = $1", [ORG]);
    await pool.query(
      `insert into lead_state (organization_id, contact_id, stage, qualification, next_action)
       values ($1, $2, 'qualifying', '{}'::jsonb, 'proposta antiga')`,
      [ORG, CONTACT],
    );
    const { rows } = await pool.query(
      "select next_action_seq from lead_state where organization_id = $1 and contact_id = $2",
      [ORG, CONTACT],
    );


    expect(Number((rows[0] as { next_action_seq: string }).next_action_seq)).toBe(0);
  });
});
