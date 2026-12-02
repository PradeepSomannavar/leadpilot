import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import { instanteDoBanco } from "@/lib/tempo/agora";
import { midiaDerivavelPendente } from "@/lib/agent-engine/edge/crm/midia-derivavel";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

const ORG = "ee390000-0000-4000-8000-000000000001";
const CONTACT = "ee390000-0000-4000-8000-000000000002";
const SESSION = "ee390000-0000-4000-8000-000000000003";
const CONV = "ee390000-0000-4000-8000-000000000004";


const ARRIVAL = "2026-11-04T09:10:00.123Z";

const REGUAS: ReadonlyArray<{
  nome: string;
  exercitar: (valueRaw: unknown) => Promise<boolean> | boolean;
}> = [
  {
    nome: "midiaDerivavelPendente",


    exercitar: async () => {
      const pending = await midiaDerivavelPendente(pool, {
        organizationId: ORG,
        conversationId: CONV,
      });
      return pending !== null && pending.quando === ARRIVAL;
    },
  },
  {
    nome: "instanteDoBanco",


    exercitar: (valueRaw) => instanteDoBanco(valueRaw) === ARRIVAL,
  },
];

type rowOfDate = { tipo: string; created_at: Date };

async function readStampOfArrival(): Promise<rowOfDate> {
  const { rows } = await pool.query<rowOfDate>(
    `select pg_typeof(created_at)::text as tipo, created_at
       from messages
      where organization_id = $1 and conversation_id = $2
      order by created_at desc
      limit 1`,
    [ORG, CONV],
  );
  const row = rows[0];
  if (row === undefined) throw new Error("fixture ausente: nenhuma mensagem na conversa");
  return row;
}

describe("the date the bank delivers is not a string", () => {
  beforeAll(async () => {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1,'data-do-banco','Data do Banco','Data do Banco') on conflict (id) do nothing`,
      [ORG],
    );
    await pool.query(
      `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
       values ($1,$2,'data-do-banco-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
      [SESSION, ORG],
    );
  });

  beforeEach(async () => {
    await pool.query("delete from messages where organization_id = $1", [ORG]);
    await pool.query("delete from conversations where organization_id = $1", [ORG]);
    await pool.query("delete from contacts where organization_id = $1", [ORG]);
    await pool.query(
      `insert into contacts (id, organization_id, name, phone_number)
       values ($1,$2,'Cliente de teste','+5511977776666')`,
      [CONTACT, ORG],
    );
    await pool.query(
      `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
       values ($1,$2,$3,$4,'ai_handling',false)`,
      [CONV, ORG, CONTACT, SESSION],
    );

    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, body, media_url, media_mime, media_derived_status, sent_via, sent_at, created_at)
       values ($1,$2,$3,$4,$5,'audio','inbound','delivered',null,$6,'audio/ogg',null,'external_device',$7,$7)`,
      [crypto.randomUUID(), ORG, CONV, SESSION, CONTACT, "https://cdn.example/audio.ogg", ARRIVAL],
    );
  });

  afterAll(async () => {
    await pool.query("delete from messages where organization_id = $1", [ORG]);
    await pool.query("delete from conversations where organization_id = $1", [ORG]);
    await pool.query("delete from contacts where organization_id = $1", [ORG]);
    await pool.end();
  });

  it("MEASUREMENT 0: the column is `timestamptz` and the driver delivers it as `Date`", async () => {
    const row = await readStampOfArrival();
    expect(row.tipo).toBe("timestamp with time zone");
    expect(row.created_at).toBeInstanceOf(Date);
    expect(row.created_at.toISOString()).toBe(ARRIVAL);
  });

  it.each(REGUAS.map((r) => [r.nome, r] as const))(
    "the ruler `%s` SEES the moment the driver delivered",
    async (name, rule) => {
      const { created_at } = await readStampOfArrival();


      expect(await rule.exercitar(created_at)).toBe(true);
    },
  );
});
