import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});

const ORG = "29370000-0000-4000-8000-000000002937";

const SESSION = "29370000-1111-4000-8000-000000002937";

type Send = { campanha: string; mensagem: string };

async function buildSend(label: string): Promise<Send> {
  const contact = randomUUID();
  const conversation = randomUUID();
  const campaign = randomUUID();
  const message = randomUUID();

  await pool.query("insert into contacts (id, organization_id, display_name) values ($1, $2, $3)", [
    contact,
    ORG,
    label,
  ]);
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status)
     values ($1, $2, $3, $4, 'open')`,
    [conversation, ORG, contact, SESSION],
  );
  await pool.query(
    `insert into campaigns (id, organization_id, name, channel_session_id, base_legal, status)
     values ($1, $2, $3, $4, 'consent', 'running')`,
    [campaign, ORG, label, SESSION],
  );
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                           type, direction, status, sent_via, sent_at)
     values ($1, $2, $3, $4, $5, 'text', 'outbound', 'sent', 'user', now())`,
    [message, ORG, conversation, SESSION, contact],
  );
  await pool.query(
    `insert into campaign_recipients (organization_id, campaign_id, contact_id, status, eligibility_status, message_id)
     values ($1, $2, $3, 'sending', 'eligible', $4)`,
    [ORG, campaign, contact, message],
  );

  return { campanha: campaign, mensagem: message };
}

type recipient = {
  status: string;
  entregue: boolean;
  lido: boolean;
  codigo: string | null;
  detalhe: string | null;
  atualizado: string;
};

async function recipientOf(campaign: string): Promise<recipient> {
  const { rows } = await pool.query<recipient>(
    `select status,
            delivered_at is not null as entregue,
            read_at is not null as lido,
            last_error_code as codigo,
            last_error_detail as detalhe,
            updated_at::text as atualizado
       from campaign_recipients where campaign_id = $1`,
    [campaign],
  );
  const row = rows[0];
  if (!row) throw new Error(`campanha ${campaign} ficou sem destinatário`);
  return row;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-ack-2937', 'Ack 2937 LTDA', 'Ack 2937') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
     values ($1, $2, 'ack-2937', '\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("#2937 — campaign ad reaches recipient", () => {
  it("delivered and read from the OFFICIAL API, with `messages.status` unchanged, reach the recipient", async () => {
    const { campanha: campaign, mensagem: message } = await buildSend("Ack pela API oficial");



    await pool.query("update messages set status = 'sent' where id = $1", [message]);


    await pool.query("update messages set status = 'sent', delivered_at = now() where id = $1", [message]);

    let destination = await recipientOf(campaign);
    expect(destination.entregue).toBe(true);
    expect(destination.status).toBe("delivered");


    await pool.query(
      "update messages set status = 'sent', delivered_at = coalesce(delivered_at, now()), read_at = now() where id = $1",
      [message],
    );

    destination = await recipientOf(campaign);
    expect(destination.lido).toBe(true);
    expect(destination.status).toBe("read");
  });

  it("`read` without `delivered` before delivering TWO stamps (Meta does not guarantee the order)", async () => {
    const { campanha: campaign, mensagem: message } = await buildSend("Lido sem entregue");

    await pool.query("update messages set status = 'sent', read_at = now() where id = $1", [message]);

    const destination = await recipientOf(campaign);
    expect(destination.lido).toBe(true);

    expect(destination.entregue).toBe(true);
    expect(destination.status).toBe("read");
  });

  it("the path of the UNofficial channel remains the same: the `status` transition resolves itself", async () => {
    const { campanha: campaign, mensagem: message } = await buildSend("Ack pelo canal não oficial");

    await pool.query("update messages set status = 'delivered', delivered_at = now(), ack = 2 where id = $1", [
      message,
    ]);
    let destination = await recipientOf(campaign);
    expect(destination.entregue).toBe(true);
    expect(destination.status).toBe("delivered");

    await pool.query("update messages set status = 'read', read_at = now(), ack = 3 where id = $1", [message]);
    destination = await recipientOf(campaign);
    expect(destination.lido).toBe(true);
    expect(destination.status).toBe("read");
  });

  it("analytical status does not roll back: a late stamp does not undo the reading", async () => {
    const { campanha: campaign, mensagem: message } = await buildSend("Carimbo atrasado");

    await pool.query("update messages set status = 'sent', read_at = now() where id = $1", [message]);
    const read = await recipientOf(campaign);
    expect(read.status).toBe("read");


    await pool.query("update messages set status = 'sent', delivered_at = now() where id = $1", [message]);
    const after = await recipientOf(campaign);
    expect(after.status).toBe("read");
    expect(after.lido).toBe(true);
  });

  it("the fault continues recording the code and detail that the operator reads", async () => {
    const { campanha: campaign, mensagem: message } = await buildSend("Falha da API oficial");

    await pool.query(
      `update messages set status = 'failed', error_code = '131026', error_message = 'Message undeliverable'
        where id = $1`,
      [message],
    );

    const destination = await recipientOf(campaign);
    expect(destination.status).toBe("failed");
    expect(destination.codigo).toBe("131026");
    expect(destination.detalhe).toBe("Message undeliverable");
    expect(destination.entregue).toBe(false);
  });

  it("a `update` that does not touch `status`, `delivered_at` or `read_at` does not synchronize anything", async () => {
    const { campanha: campaign, mensagem: message } = await buildSend("Ruído na mensagem");



    const before = await recipientOf(campaign);
    await pool.query("select pg_sleep(0.05)");

    await pool.query("update messages set body = 'corpo reescrito', updated_at = now() where id = $1", [message]);

    const after = await recipientOf(campaign);
    expect(after.atualizado).toBe(before.atualizado);
    expect(after.status).toBe("sending");



    await pool.query("select pg_sleep(0.05)");
    await pool.query("update messages set status = 'sent' where id = $1", [message]);

    const third = await recipientOf(campaign);
    expect(third.atualizado).toBe(before.atualizado);
    expect(third.status).toBe("sending");
  });
});
