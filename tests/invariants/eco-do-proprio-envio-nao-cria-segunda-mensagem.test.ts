import { createHmac } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { handleInboundWebhook } from "@/lib/channels/inbound";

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

const ORG = "e2000000-1323-4000-8000-000000000001";
const SESSION = "e2000000-1323-4000-8000-000000000002";
const ACCOUNT_ZERNIO = "6a3572a15f7d1751ab117832";


const SECRET = "segredo-de-teste-do-eco-zernio-1323";


const THREAD_KNOWN = "6a76a2dc4b8fe115e5f6c301";

const THREAD_DESCONHECIDA = "6a76a2dc4b8fe115e5f6c399";


const CONTACTA_1 = "e2000000-1323-4000-8000-0000000000a1";
const CONVERSATIONA_1 = "e2000000-1323-4000-8000-0000000000a2";
const PHONE_1 = "+5511990001323";
const ECO_1 = "wamid.ECO-A1-PROPRIA";


const CONTACTA_2 = "e2000000-1323-4000-8000-0000000000b1";
const CONVERSATIONA_2 = "e2000000-1323-4000-8000-0000000000b2";
const PHONE_2 = "+5511990001324";
const ECO_2 = "wamid.ECO-A2-PROPRIA";


const CONTACT_B = "e2000000-1323-4000-8000-0000000000c1";
const CONVERSATION_B = "e2000000-1323-4000-8000-0000000000c2";
const PHONE_B = "+5511990001325";
const SAIDATHIRD = "wamid.SAIDA-DE-TERCEIRO";
const THREADTHIRD = "6a76a2dc4b8fe115e5f6c3b7";


const CONTACTCRU = "e2000000-1323-4000-8000-0000000000d1";
const CONVERSATIONCRU = "e2000000-1323-4000-8000-0000000000d2";
const EXTERNAL_ID_RAW = "wamid.INSERT-CRU";

const session = {
  id: SESSION,
  organization_id: ORG,
  provider: "zernio",
  display_name: "Canal Zernio (1323)",
  phone_number: "+5511900001323",
};



const fetchOriginal = globalThis.fetch;
const callsOfRede: string[] = [];
const fetchProhibited = (async (entry: unknown) => {
  callsOfRede.push(String(entry));
  throw new Error("rede proibida neste invariante: adapter Zernio mockado");
}) as unknown as typeof fetch;



function eventOfPlatform(
  msg: Record<string, unknown>,
  over: Record<string, unknown> = {},
): Record<string, unknown> {


  const { participantPhoneNumber, ...insideOfMessage } = msg;

  const message: Record<string, unknown> = {
    id: "m-1323",
    conversationId: THREAD_DESCONHECIDA,
    platform: "whatsapp",
    platformMessageId: "wamid.NAO-USADO",
    direction: "outgoing",
    text: "bom dia! seu pedido saiu para entrega",
    attachments: [],
    sender: { phoneNumber: PHONE_1, name: "Support" },
    sentAt: "2026-08-08T01:00:00.000Z",
    isRead: false,
    ...insideOfMessage,
  };

  return {
    id: "evt-1323-eco",


    event: "message.sent",
    account: { id: ACCOUNT_ZERNIO },
    conversation: {
      id: String(message.conversationId),
      participantId: String(participantPhoneNumber ?? PHONE_1).replace(/\D/g, ""),
      participantName: "Cliente do outro lado",
    },
    message,
    ...over,
  };
}

async function deliver(payload: unknown): Promise<Outcome> {
  const rawBody = JSON.stringify(payload);
  const signature = createHmac("sha256", SECRET).update(rawBody, "utf8").digest("hex");
  const headers = new Headers({ "x-zernio-signature": `sha256=${signature}` });
  return handleInboundWebhook(db, {
    session: session,
    rawBody,
    headers,
    secret: SECRET,
  });
}

type Outcome = Awaited<ReturnType<typeof handleInboundWebhook>>;


function statusOf(r: Outcome): string {
  const any = r as { ok?: boolean; code?: string; body?: { status?: unknown } };
  return any.ok ? String(any.body?.status ?? "(sem status)") : `erro:${any.code}`;
}



async function seedOrgEPrecoes(): Promise<void> {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'eco-1323', 'Eco do Próprio Envio LTDA', 'Eco 1323')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions
       (id, organization_id, provider, zernio_account_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'zernio', $3, 'sessao-eco-1323', 'WORKING', '\\x00'::bytea)
     on conflict (id) do nothing`,
    [SESSION, ORG, ACCOUNT_ZERNIO],
  );
}

async function seedConversation(
  contact: string,
  conversation: string,
  phone: string,
  thread: string | null,
): Promise<void> {
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Contato do eco', $3) on conflict (id) do nothing`,
    [contact, ORG, phone],
  );
  await pool.query(
    `insert into conversations
       (id, organization_id, contact_id, channel_session_id, channel, status, is_group, provider_conversation_id)
     values ($1, $2, $3, $4, 'whatsapp', 'open', false, $5) on conflict (id) do nothing`,
    [conversation, ORG, contact, SESSION, thread],
  );
}

async function seedSendOur(
  conversation: string,
  contact: string,
  externalId: string,
): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into messages
       (organization_id, conversation_id, contact_id, channel_session_id, external_id,
        direction, sent_via, status, type, body, metadata, sent_at)
     values ($1, $2, $3, $4, $5, 'outbound', 'external_device', 'sent', 'text',
             'bom dia! seu pedido saiu para entrega', '{}'::jsonb, now() - interval '1 minute')
     returning id`,
    [ORG, conversation, contact, SESSION, externalId],
  );
  return rows[0]!.id;
}



async function countByExternalId(externalId: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "select count(*)::text as n from messages where organization_id = $1 and external_id = $2",
    [ORG, externalId],
  );
  return Number(rows[0]!.n);
}

async function countInConversation(conversation: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "select count(*)::text as n from messages where conversation_id = $1",
    [conversation],
  );
  return Number(rows[0]!.n);
}

async function totalOfMessages(): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "select count(*)::text as n from messages where organization_id = $1",
    [ORG],
  );
  return Number(rows[0]!.n);
}


async function paused(): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from conversations
      where organization_id = $1 and bot_silenced_until is not null and bot_silenced_until > now()
      order by id`,
    [ORG],
  );
  return rows.map((r) => r.id);
}

async function pausedOfFuture(): Promise<{ id: string; last_handoff_reason: string | null }[]> {
  const { rows } = await pool.query<{ id: string; last_handoff_reason: string | null }>(
    `select id, last_handoff_reason from conversations
      where organization_id = $1 and bot_silenced_until is not null and bot_silenced_until > now()
      order by id`,
    [ORG],
  );
  return rows;
}

function newValues(before: string[], after: string[]): string[] {
  return after.filter((id) => !before.includes(id));
}

beforeAll(async () => {
  globalThis.fetch = fetchProhibited;
  process.env.ZERNIO_API_KEY ??= "chave-de-teste-nunca-usada";
  process.env.ZERNIO_ACCOUNT_ID ??= ACCOUNT_ZERNIO;
  process.env.ZERNIO_API_BASE_URL ??= "https://zernio.invalid/api";

  await pool.query("select 1");
  await seedOrgEPrecoes();
  await seedConversation(CONTACTA_1, CONVERSATIONA_1, PHONE_1, THREAD_KNOWN);
  await seedConversation(CONTACTA_2, CONVERSATIONA_2, PHONE_2, null);
  await seedConversation(CONTACT_B, CONVERSATION_B, PHONE_B, null);
  await seedConversation(CONTACTCRU, CONVERSATIONCRU, "+5511990001326", null);
});

afterAll(async () => {
  globalThis.fetch = fetchOriginal;
  await pool.end();
});

describe("echo of own social sending (Zernio) — #1323 part 2", () => {
  it("side A: echo does not create second message or pause AI (known thread)", async () => {
    const row = await seedSendOur(CONVERSATIONA_1, CONTACTA_1, ECO_1);
    expect(row).toBeTruthy();

    const pausedBefore = await paused();
    const totalBefore = await totalOfMessages();

    const outcome = await deliver(
      eventOfPlatform({
        conversationId: THREAD_KNOWN,
        platformMessageId: ECO_1,
        sender: { phoneNumber: PHONE_1, name: "Support" },
        participantPhoneNumber: PHONE_1,
      }),
    );


    expect(statusOf(outcome)).toBe("duplicate");


    expect(await countByExternalId(ECO_1)).toBe(1);
    expect(await countInConversation(CONVERSATIONA_1)).toBe(1);
    expect(await totalOfMessages()).toBe(totalBefore);


    expect(newValues(pausedBefore, await paused())).toEqual([]);


    expect(callsOfRede).toEqual([]);
  });

  it("side A: the echo that falls on the new anchor is also absorbed, without pausing the AI", async () => {
    await seedSendOur(CONVERSATIONA_2, CONTACTA_2, ECO_2);

    const pausedBefore = await paused();
    const totalBefore = await totalOfMessages();

    const outcome = await deliver(
      eventOfPlatform({
        conversationId: THREAD_DESCONHECIDA,
        platformMessageId: ECO_2,
        sender: { phoneNumber: PHONE_2, name: "Support" },
        participantPhoneNumber: PHONE_2,
      }),
    );

    expect(statusOf(outcome)).toBe("duplicate");
    expect(await countByExternalId(ECO_2)).toBe(1);
    expect(await countInConversation(CONVERSATIONA_2)).toBe(1);
    expect(await totalOfMessages()).toBe(totalBefore);
    expect(newValues(pausedBefore, await paused())).toEqual([]);
    expect(callsOfRede).toEqual([]);
  });

  it("side B: third party exit with external_id and new thread enters and PAUSES the AI", async () => {
    const pausedBefore = await paused();
    const totalBefore = await totalOfMessages();

    const outcome = await deliver(
      eventOfPlatform({
        conversationId: THREADTHIRD,
        platformMessageId: SAIDATHIRD,
        text: "oi, sou eu aqui no celular do escritório",
        sender: { phoneNumber: PHONE_B, name: "Support" },
        participantPhoneNumber: PHONE_B,
      }),
    );



    expect(statusOf(outcome)).toBe("ingested");
    expect(await countByExternalId(SAIDATHIRD)).toBe(1);
    expect(await totalOfMessages()).toBe(totalBefore + 1);



    const { rows: destinationRows } = await pool.query<{ conversation_id: string }>(
      "select conversation_id from messages where organization_id = $1 and external_id = $2",
      [ORG, SAIDATHIRD],
    );
    expect(destinationRows).toHaveLength(1);
    const destination = destinationRows[0]!.conversation_id;
    expect(destination).toBe(CONVERSATION_B);


    const pausedAfter = await paused();
    expect(newValues(pausedBefore, pausedAfter)).toContain(destination);



    const { rows: pause } = await pool.query<{
      bot_silenced_until: string | null;
      last_handoff_reason: string | null;
    }>("select bot_silenced_until, last_handoff_reason from conversations where id = $1", [
      destination,
    ]);
    expect(pause[0]!.bot_silenced_until).not.toBeNull();
    expect(new Date(pause[0]!.bot_silenced_until as string).getTime()).toBeGreaterThan(Date.now());
    expect(pause[0]!.last_handoff_reason).not.toBeNull();

    const withReason = await pausedOfFuture();
    expect(withReason.length).toBeGreaterThan(0);
    expect(withReason.every((c) => c.last_handoff_reason !== null)).toBe(true);

    expect(callsOfRede).toEqual([]);
  });

  it("Raw INSERT with the same external_id hits messages_org_external_id_unique", async () => {
    const columns = `(organization_id, conversation_id, contact_id, channel_session_id, external_id,
                      direction, sent_via, status, type, body, metadata, sent_at)`;
    const values = `($1, $2, $3, $4, $5, 'outbound', 'external_device', 'sent', 'text',
                      'linha crua', '{}'::jsonb, now())`;

    const first = await pool.query(
      `insert into messages ${columns} values ${values}`,
      [ORG, CONVERSATIONCRU, CONTACTCRU, SESSION, EXTERNAL_ID_RAW],
    );
    expect(first.rowCount).toBe(1);

    const customer = await pool.connect();
    let error: { code?: string; constraint?: string; message?: string } | null = null;
    try {
      await customer.query("begin");
      await customer.query(`insert into messages ${columns} values ${values}`, [
        ORG,
        CONVERSATIONCRU,
        CONTACTCRU,
        SESSION,
        EXTERNAL_ID_RAW,
      ]);
      await customer.query("commit");
    } catch (e) {
      error = e as { code?: string; constraint?: string; message?: string };
    } finally {
      await customer.query("rollback").catch(() => undefined);
      customer.release();
    }

    expect(error?.code).toBe("23505");
    expect(error?.constraint ?? error?.message ?? "").toContain("messages_org_external_id_unique");


    expect(await countByExternalId(EXTERNAL_ID_RAW)).toBe(1);
  });

  it("the entire path does not touch the network (Zernio adapter mocked)", () => {
    expect(globalThis.fetch).toBe(fetchProhibited);
    expect(callsOfRede).toEqual([]);
  });
});
