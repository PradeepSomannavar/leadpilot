import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { ensureConversationLead } from "@/lib/leads/nascimento-do-lead";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const CONNECTIONS = 3;
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: CONNECTIONS,
});
const db = pgComoSupabase(pool);

const ORG = "851a0000-0000-4000-8000-000000000851";
const CONVERSATION = "851a0000-0000-4000-8000-00000000c851";
const RODADAS = 5;


async function aquecerPool(): Promise<void> {
  await Promise.all(Array.from({ length: CONNECTIONS }, () => pool.query("select pg_sleep(0.05)")));
}

async function createContact(name: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, source) values ($1, $2, 'whatsapp') returning id`,
    [ORG, name],
  );
  return rows[0]!.id;
}

beforeAll(async () => {

  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-851-tres-mensagens', 'Tres Mensagens LTDA', 'Tres Mensagens')
     on conflict (id) do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("three messages in a row from the same contact", () => {
  it(
    `create ONE deal — ${RODADAS} rounds of three simultaneous entries, with the pool heated`,
    async () => {
      const cardsByRound: number[] = [];
      const createdByRound: number[] = [];

      for (let round = 1; round <= RODADAS; round++) {
        const name = `Simultâneo ${round}`;
        const contact = await createContact(name);
        await aquecerPool();

        const results = await Promise.all(
          Array.from({ length: CONNECTIONS }, () =>
            ensureConversationLead(db, {
              organizationId: ORG,
              contactId: contact,
              conversationId: CONVERSATION,
              nomeDoContato: name,
            }),
          ),
        );
        createdByRound.push(results.filter((r) => r.criado).length);

        const { rows } = await pool.query<{ n: string }>(
          "select count(*) as n from crm_leads where organization_id = $1 and contact_id = $2",
          [ORG, contact],
        );
        cardsByRound.push(Number(rows[0]!.n));
      }

      expect(
        cardsByRound,
        `cards no banco por contato, rodada a rodada — mais de 1 é o cliente aparecendo repetido no funil`,
      ).toEqual(Array(RODADAS).fill(1));
      expect(createdByRound, "a função disse ter criado mais de um card").toEqual(Array(RODADAS).fill(1));
    },
    120_000,
  );
});
