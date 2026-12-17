import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});


const ORG = "3015aaaa-0000-4000-8000-000000000001";
const CHANNEL = "3015aaaa-2222-4000-8000-000000000001";
const CHANNEL_B = "3015aaaa-2222-4000-8000-000000000002";
const CONTACT = "3015aaaa-3333-4000-8000-000000000001";
const ATTENDANT = "3015aaaa-1111-4000-8000-000000000001";

async function createChannel(id: string, name: string) {
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, status, phone_number, display_name)
     values ($1,$2,$3,'\\x00'::bytea,'WORKING',$4,$5)
     on conflict (id) do nothing`,
    [id, ORG, name, `+5511${name.slice(-4)}`, name],
  );
}

async function conversation(sessionId: string) {
  const { rows } = await pool.query<{ id: string }>(
    "select fn_upsert_wa_conversation($1,$2,$3) as id",
    [ORG, CONTACT, sessionId],
  );
  return rows[0]!.id;
}


async function inbound(
  conversationId: string,
  sessionId: string,
  externalId: string,
  sentAt: string | Date,
) {
  const { rows } = await pool.query<{ id: string }>(
    `insert into messages (organization_id, conversation_id, channel_session_id, contact_id,
                           external_id, type, direction, status, sent_via, body, sent_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered','external_device','mensagem do cliente',$6)
     returning id`,
    [ORG, conversationId, sessionId, CONTACT, externalId, sentAt],
  );
  return rows[0]!.id;
}


async function state(conversationId: string) {
  const { rows } = await pool.query<{
    status: string;
    assigned_to_user_id: string | null;
    service_revision: string;
    service_closed_at: Date | null;
    service_started_at: Date | null;
    comando_da_conversa: string;
  }>(
    `select c.status, c.assigned_to_user_id, c.service_revision,
            c.service_closed_at, c.service_started_at, c.comando_da_conversa
       from public.conversations c where c.id = $1`,
    [conversationId],
  );
  return rows[0]!;
}

async function close(conversationId: string) {
  const before = await state(conversationId);
  await pool.query("select fn_service_status($1,$2,'closed',$3)", [
    ORG,
    conversationId,
    before.service_revision,
  ]);
  return state(conversationId);
}

const stampOfMessage = async (messageId: string) =>
  (
    await pool.query<{ service_revision: string | null }>(
      "select service_revision from messages where id = $1",
      [messageId],
    )
  ).rows[0]!.service_revision;

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'org-3015','Org 3015','Org 3015') on conflict (id) do nothing`,
    [ORG],
  );
  await createChannel(CHANNEL, "sessao-natalia");
  await createChannel(CHANNEL_B, "sessao-ana");
  await pool.query("insert into auth.users (id,email) values ($1,'atendente@t3015.test')", [
    ATTENDANT,
  ]);
  await pool.query(
    `insert into user_organizations (organization_id,user_id,role) values ($1,$2,'agent')`,
    [ORG, ATTENDANT],
  );
  await pool.query(
    `insert into contacts (id, organization_id, display_name) values ($1,$2,'Cliente 3015')`,
    [CONTACT, ORG],
  );


  const b = await conversation(CHANNEL_B);
  await inbound(b, CHANNEL_B, "wamid.B0", new Date());
  await close(b);
  expect((await state(b)).status, "pré-condição: o par do canal B começa fechado").toBe("closed");

  await pool.query("update contacts set force_human = true where id = $1 and organization_id = $2", [
    CONTACT,
    ORG,
  ]);
});

afterAll(async () => {
  await pool.end();
});

describe("#3015 — out of order message no longer loses the customer", () => {
  it("1 · out of order in a closed conversation REOPENS and returns to the Queue (the defect)", async () => {
    const b = (await pool.query<{ id: string }>(
      "select id from conversations where organization_id=$1 and channel_session_id=$2",
      [ORG, CHANNEL_B],
    )).rows[0]!.id;


    const before = await state(b);
    expect({ status: before.status, comando: before.comando_da_conversa }).toEqual({
      status: "closed",
      comando: "encerrada",
    });



    const sentIn = new Date(before.service_closed_at!.getTime() - 60 * 60 * 1000);
    const msg = await inbound(b, CHANNEL_B, "wamid.B1_ATRASADA", sentIn);

    const after = await state(b);
    expect(after.status, "a conversa encerrada reabre").toBe("open");
    expect(after.comando_da_conversa, "a aba Fila pede exatamente este comando").toBe("aguardando");
    expect(after.assigned_to_user_id).toBeNull();
    expect(Number(after.service_revision)).toBe(Number(before.service_revision) + 1);
    expect(
      after.service_started_at?.toISOString(),
      "o episódio novo não começa antes do fim do anterior",
    ).toBe(before.service_closed_at!.toISOString());
    expect(
      await stampOfMessage(msg),
      "a mensagem entra no episódio novo (sem carimbo ela sai da memória do atendimento)",
    ).not.toBeNull();
    expect(
      (
        await pool.query<{ n: number }>(
          `select count(*)::int n from conversations c
            where c.organization_id=$1 and c.comando_da_conversa = 'aguardando'`,
          [ORG],
        )
      ).rows[0]!.n,
      "a conversa aparece na Fila do Inbox",
    ).toBe(1);
  });

  it("2 · the second delay of the same episode DOES NOT reopen again (which the guard protected)", async () => {
    const b = (await pool.query<{ id: string }>(
      "select id from conversations where organization_id=$1 and channel_session_id=$2",
      [ORG, CHANNEL_B],
    )).rows[0]!.id;
    const before = await state(b);
    expect(before.status).toBe("open");

    await inbound(b, CHANNEL_B, "wamid.B2_ANTIGA", new Date(Date.now() - 3 * 60 * 60 * 1000));

    const after = await state(b);
    expect(after.status, "não há reabertura dupla pelo mesmo atraso").toBe("open");
    expect(
      Number(after.service_revision),
      "a revisão de serviço não soma duas vezes por causa da mesma rajada",
    ).toBe(Number(before.service_revision));
  });

  it("3 · control: NEW message on channel B with channel A open and assigned is born `open` and appears", async () => {

    const a = await conversation(CHANNEL);
    await pool.query(
      "update conversations set assigned_to_user_id=$1, status='claimed', assigned_at=now() where id=$2",
      [ATTENDANT, a],
    );
    await inbound(a, CHANNEL, "wamid.A1", new Date());



    const newValue = await conversation(CHANNEL_B);
    const msgNew = await inbound(newValue, CHANNEL_B, `wamid.B_${randomUUID()}`, new Date());

    const b = await state(newValue);
    expect(b.status).toBe("open");
    expect(b.comando_da_conversa).toBe("aguardando");
    expect(await stampOfMessage(msgNew)).not.toBeNull();
  });

  it("4 · control: message IN ORDER after closing continues reopening", async () => {
    const b = (await pool.query<{ id: string }>(
      "select id from conversations where organization_id=$1 and channel_session_id=$2",
      [ORG, CHANNEL_B],
    )).rows[0]!.id;
    const closed = await close(b);
    expect(closed.status).toBe("closed");

    await inbound(b, CHANNEL_B, "wamid.B3_EM_ORDEM", new Date());

    const after = await state(b);
    expect(after.status).toBe("open");
    expect(after.comando_da_conversa).toBe("aguardando");
    expect(Number(after.service_revision)).toBe(Number(closed.service_revision) + 1);
  });

  it("5 · control: redelivery of the SAME message does not duplicate or reopen by mistake", async () => {
    const b = (await pool.query<{ id: string }>(
      "select id from conversations where organization_id=$1 and channel_session_id=$2",
      [ORG, CHANNEL_B],
    )).rows[0]!.id;
    const closed = await close(b);
    const before = (
      await pool.query<{ n: number }>(
        "select count(*)::int n from messages where conversation_id=$1",
        [b],
      )
    ).rows[0]!.n;



    await expect(inbound(b, CHANNEL_B, "wamid.B3_EM_ORDEM", new Date())).rejects.toMatchObject({
      code: "23505",
    });

    const after = await state(b);
    expect(after.status, "a reentrega não reabre o atendimento encerrado").toBe("closed");
    expect(Number(after.service_revision)).toBe(Number(closed.service_revision));
    expect(
      (
        await pool.query<{ n: number }>(
          "select count(*)::int n from messages where conversation_id=$1",
          [b],
        )
      ).rows[0]!.n,
      "nenhuma mensagem duplicada",
    ).toBe(before);
  });

  it("6 · control: the conversation on channel A does not change when a message arrives on channel B", async () => {
    const a = (await pool.query<{ id: string }>(
      "select id from conversations where organization_id=$1 and channel_session_id=$2",
      [ORG, CHANNEL],
    )).rows[0]!.id;
    const beforeLocal = await state(a);
    expect(beforeLocal.assigned_to_user_id, "pré-condição: o canal A está com a atendente").toBe(
      ATTENDANT,
    );

    const b = (await pool.query<{ id: string }>(
      "select id from conversations where organization_id=$1 and channel_session_id=$2",
      [ORG, CHANNEL_B],
    )).rows[0]!.id;
    await inbound(b, CHANNEL_B, `wamid.B_${randomUUID()}`, new Date(Date.now() - 5 * 60 * 1000));

    const afterLocal = await state(a);
    expect(
      {
        status: afterLocal.status,
        dono: afterLocal.assigned_to_user_id,
        revisao: Number(afterLocal.service_revision),
        comando: afterLocal.comando_da_conversa,
      },
      "o recorte por par (contato, canal) não vaza para outra conversa do contato",
    ).toEqual({
      status: beforeLocal.status,
      dono: beforeLocal.assigned_to_user_id,
      revisao: Number(beforeLocal.service_revision),
      comando: beforeLocal.comando_da_conversa,
    });
  });
});
