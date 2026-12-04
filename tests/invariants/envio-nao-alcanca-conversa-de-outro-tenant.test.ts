import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";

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


const ORG = "ce000781-0000-4000-8000-00000000000a";

const ORG_B = "ce000781-0000-4000-8000-00000000000b";

const CONTACT_B = "ce000781-0000-4000-8000-0000000000b1";
const SESSIONB = "ce000781-0000-4000-8000-0000000000b2";
const CONVERSATION_B = "ce000781-0000-4000-8000-0000000000b3";

const CONTACT = "ce000781-0000-4000-8000-0000000000a1";
const SESSIONA = "ce000781-0000-4000-8000-0000000000a2";
const CONVERSATION = "ce000781-0000-4000-8000-0000000000a3";


function ctxOfTokenOf(): HandlerCtx {
  return {
    organization_id: ORG,
    actor: { type: "ai_agent", id: "tok-de-a", role: "agent" },
    requestId: "req-781-cross-tenant",
  };
}

function text(conversationId: string): SendMessageInput {
  return {
    conversation_id: conversationId,
    type: "text",
    body: "mensagem que não deveria sair pelo canal do vizinho",
  } as SendMessageInput;
}

async function seedOrg(
  org: string,
  slug: string,
  ids: { contato: string; sessao: string; conversa: string },
): Promise<void> {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, 'Envio Cross LTDA', 'Envio Cross') on conflict (id) do nothing`,
    [org, slug],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Lead ' || $3, $4) on conflict (id) do nothing`,
    [ids.contato, org, slug, `+55119${org.slice(-8, -1)}`.slice(0, 14)],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea) on conflict (id) do nothing`,
    [ids.sessao, org, `sessao-${slug}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false) on conflict (id) do nothing`,
    [ids.conversa, org, ids.contato, ids.sessao],
  );
}

async function messagesOf(conversation: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "select count(*)::text as n from messages where conversation_id = $1",
    [conversation],
  );
  return Number(rows[0]!.n);
}

beforeAll(async () => {
  await seedOrg(ORG, "envio-cross-a", {
    contato: CONTACT,
    sessao: SESSIONA,
    conversa: CONVERSATION,
  });
  await seedOrg(ORG_B, "envio-cross-b", {
    contato: CONTACT_B,
    sessao: SESSIONB,
    conversa: CONVERSATION_B,
  });
}, 60_000);

afterAll(async () => {
  await pool.end();
});

describe("the other organization's conversation", () => {
  it("the stage is set — without this, the main case measures the void", async () => {
    const { rows } = await pool.query<{ organization_id: string }>(
      "select organization_id from conversations where id = $1",
      [CONVERSATION_B],
    );
    expect(rows[0]?.organization_id).toBe(ORG_B);
    expect(await messagesOf(CONVERSATION_B)).toBe(0);
  });

  it("the INSTRUMENT sees the embeds — without this, the main case goes through an SQL error", async () => {
    const { data: date, error } = await db
      .from("conversations")
      .select(
        "id, organization_id, contacts:contact_id(phone_number, is_blocked), channel_sessions:channel_session_id(provider, waha_session_name, status)",
      )
      .eq("id", CONVERSATION_B)
      .maybeSingle();
    expect(error).toBeNull();
    const row = date as unknown as {
      contacts: { is_blocked: boolean } | null;
      channel_sessions: { status: string } | null;
    } | null;
    expect(row?.contacts?.is_blocked).toBe(false);
    expect(row?.channel_sessions?.status).toBe("WORKING");
  });

  it("submission by OWN organization works — positive control", async () => {


    const msg = await sendMessageHandler(
      db,
      { ...ctxOfTokenOf(), organization_id: ORG },
      text(CONVERSATION),
    );
    expect(msg.id).toBeTruthy();
    expect(await messagesOf(CONVERSATION)).toBe(1);
  });

  it("DOES NOT receive a message from a service-role caller from another org", async () => {
    await expect(sendMessageHandler(db, ctxOfTokenOf(), text(CONVERSATION_B))).rejects.toMatchObject({
      status: 404,
      code: "not_found",
    });
  });

  it("and the victim's bank is still without a line - refusing after recording does not count", async () => {
    expect(await messagesOf(CONVERSATION_B)).toBe(0);
  });
});
