import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createPgAdminClient } from "@/lib/followup/turn-bridge";

import { GOV_ORG, GOV_SESSION, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 3,
});

beforeAll(() => seedGov());
afterAll(async () => pool.end());


async function conversationClosed() {
  const contact = randomUUID();
  const conversation = randomUUID();
  const target = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,'Reação')", [
    contact,
    GOV_ORG,
  ]);
  await pool.query(
    "insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')",
    [conversation, GOV_ORG, contact, GOV_SESSION],
  );

  await pool.query(
    `insert into messages
       (id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body,sent_at)
     values($1,$2,$3,$4,$5,'text','inbound','received','ai','Fechado, obrigado!',clock_timestamp())`,
    [target, GOV_ORG, conversation, GOV_SESSION, contact],
  );
  await pool.query("select * from fn_service_status($1,$2,'closed',null)", [GOV_ORG, conversation]);
  return { contact, conversation, alvo: target };
}


async function react(args: {
  conversation: string;
  contact: string;
  alvo: string;
  direction?: "inbound" | "outbound";
}) {
  const id = randomUUID();
  await pool.query(
    `insert into messages
       (id,organization_id,conversation_id,channel_session_id,contact_id,external_id,type,direction,status,body,sent_at,reply_to_message_id,metadata)
     values($1,$2,$3,$4,$5,$6,'reaction',$7,'delivered',null,clock_timestamp(),$8,$9::jsonb)`,
    [
      id,
      GOV_ORG,
      args.conversation,
      GOV_SESSION,
      args.contact,
      `reacao-${id}`,
      args.direction ?? "inbound",
      args.alvo,
      JSON.stringify({
        reaction: { emoji: "👍", target_external_id: `wa-${args.alvo}`, author: "5511900000000" },
      }),
    ],
  );
  return id;
}


async function customerWrites(conversation: string, contact: string) {
  const id = randomUUID();
  await pool.query(
    `insert into messages
       (id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body,sent_at)
     values($1,$2,$3,$4,$5,'text','inbound','received','ai','Ainda estou aqui',clock_timestamp())`,
    [id, GOV_ORG, conversation, GOV_SESSION, contact],
  );
  return id;
}

async function state(conversation: string) {
  const { rows } = await pool.query(
    "select status, reply_context_revision, service_revision from conversations where id=$1 and organization_id=$2",
    [conversation, GOV_ORG],
  );
  return rows[0] as { status: string; reply_context_revision: number; service_revision: number };
}


async function eventsOf(messageId: string): Promise<string[]> {
  const { rows } = await pool.query(
    "select event_type from event_log where organization_id=$1 and entity_id=$2 order by event_type",
    [GOV_ORG, messageId],
  );
  return rows.map((r) => r.event_type as string);
}

describe("the reaction is not message received", () => {
  it("do not reopen the closed conversation", async () => {
    const { contact, conversation, alvo: target } = await conversationClosed();
    expect((await state(conversation)).status, "pré-condição: a conversa começa fechada").toBe(
      "closed",
    );

    await react({ conversation, contact, alvo: target });

    const after = await state(conversation);
    expect(
      after.status,
      "o 👍 reabriu a conversa — é o defeito da issue #2797: a reação passou por fn_service_inbound",
    ).toBe("closed");
  });

  it("does not emit `message.received` (nor any other event)", async () => {
    const { contact, conversation, alvo: target } = await conversationClosed();
    const reaction = await react({ conversation, contact, alvo: target });

    expect(
      await eventsOf(reaction),
      "a reação emitiu evento — chega à push, ao webhook de saída, à campanha e ao follow-up, que não filtram o tipo",
    ).toEqual([]);
  });

  it("do not change the context review", async () => {
    const { contact, conversation, alvo: target } = await conversationClosed();
    const before = (await state(conversation)).reply_context_revision;

    await react({ conversation, contact, alvo: target });

    expect(
      (await state(conversation)).reply_context_revision,
      "o 👍 invalidou o rascunho de resposta da tela à toa",
    ).toBe(before);
  });

  it("the reaction line CONTINUES recorded — and without `service_revision`", async () => {
    const { contact, conversation, alvo: target } = await conversationClosed();
    const reaction = await react({ conversation, contact, alvo: target });

    const { rows } = await pool.query(
      "select type, direction, body, reply_to_message_id, service_revision, metadata->'reaction'->>'emoji' as emoji from messages where id=$1",
      [reaction],
    );
    expect(rows, "a reação não foi gravada — o corte não pode recusar a escrita").toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "reaction",
      direction: "inbound",
      body: null,
      reply_to_message_id: target,
      service_revision: null,
      emoji: "👍",
    });
  });

  it("control: the client's real speech STILL reopens and STILL emits `message.received`", async () => {
    const { contact, conversation } = await conversationClosed();

    const speech = await customerWrites(conversation, contact);

    expect((await state(conversation)).status, "o corte passou do ponto: a mensagem real não reabriu").toBe(
      "open",
    );
    expect(await eventsOf(speech), "o corte passou do ponto: a mensagem real não emitiu evento").toContain(
      "message.received",
    );
  });

  it("control: the OPERATOR's reaction also does not invent an event", async () => {
    const { contact, conversation, alvo: target } = await conversationClosed();
    const reaction = await react({ conversation, contact, alvo: target, direction: "outbound" });

    expect(
      await eventsOf(reaction),
      "a reação de saída emitiu `message.outbound` — reação não é mensagem de saída tampouco",
    ).toEqual([]);
  });

  it("the follow-up reads the customer's last SAY, not the 👍 that came after", async () => {
    const { contact, conversation } = await conversationClosed();
    const yes = randomUUID();
    await pool.query(
      `insert into messages
         (id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body,sent_at)
       values($1,$2,$3,$4,$5,'text','inbound','received','ai','SIM',clock_timestamp())`,
      [yes, GOV_ORG, conversation, GOV_SESSION, contact],
    );
    await react({ conversation, contact, alvo: yes });

    expect(
      await createPgAdminClient(pool).loadLastInboundBody(GOV_ORG, contact, conversation),
      "o 👍 (body nulo) escondeu o SIM — o match_reply do follow-up não casaria a resposta",
    ).toBe("SIM");
  });
});
