import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 3,
});

beforeAll(() => seedGov());
afterAll(async () => pool.end());

const IMPORTADA = { historico_importado: "true" };

async function newContact(name = "History") {
  const contact = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,$3)", [
    contact,
    GOV_ORG,
    name,
  ]);
  return contact;
}


async function conversationClosed() {
  const contact = await newContact();
  const conversation = randomUUID();
  await pool.query(
    "insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')",
    [conversation, GOV_ORG, contact, GOV_SESSION],
  );
  await pool.query(
    `insert into messages
       (id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body,sent_at)
     values($1,$2,$3,$4,$5,'text','inbound','received','ai','Oi',clock_timestamp())`,
    [randomUUID(), GOV_ORG, conversation, GOV_SESSION, contact],
  );
  await pool.query("select * from fn_service_status($1,$2,'closed',null)", [GOV_ORG, conversation]);
  return { contact, conversation };
}

async function store(args: {
  conversation: string;
  contact: string;
  direction?: "inbound" | "outbound";
  metadata?: Record<string, unknown>;
}) {
  const id = randomUUID();
  const direction = args.direction ?? "inbound";
  await pool.query(
    `insert into messages
       (id,organization_id,conversation_id,channel_session_id,contact_id,external_id,type,direction,status,sent_via,body,sent_at,metadata)
     values($1,$2,$3,$4,$5,$6,'text',$7,$8,$9,'Mensagem do histórico',clock_timestamp(),$10::jsonb)`,
    [
      id,
      GOV_ORG,
      args.conversation,
      GOV_SESSION,
      args.contact,
      `hist-${id}`,
      direction,
      direction === "inbound" ? "received" : "sent",
      direction === "inbound" ? "ai" : "external_device",
      JSON.stringify(args.metadata ?? {}),
    ],
  );
  return id;
}

async function state(conversation: string) {
  const { rows } = await pool.query(
    "select status, reply_context_revision, assigned_to_user_id from conversations where id=$1 and organization_id=$2",
    [conversation, GOV_ORG],
  );
  return rows[0] as {
    status: string;
    reply_context_revision: number;
    assigned_to_user_id: string | null;
  };
}

async function eventsOfOrg(): Promise<number> {
  const { rows } = await pool.query(
    "select count(*)::int as n from event_log where organization_id=$1",
    [GOV_ORG],
  );
  return rows[0].n as number;
}

async function eventsOf(entityId: string): Promise<string[]> {
  const { rows } = await pool.query(
    "select event_type from event_log where organization_id=$1 and entity_id=$2 order by event_type",
    [GOV_ORG, entityId],
  );
  return rows.map((r) => r.event_type as string);
}

async function requestsOf(contact: string): Promise<number> {
  const { rows } = await pool.query(
    "select count(*)::int as n from demandas where organization_id=$1 and contact_id=$2",
    [GOV_ORG, contact],
  );
  return rows[0].n as number;
}

describe("the imported history message does not trigger", () => {
  it("imported entry: 0 events, 0 demands, same review, closed conversation remains closed", async () => {
    const { contact, conversation } = await conversationClosed();
    const before = await state(conversation);
    expect(before.status, "pré-condição: a conversa começa fechada").toBe("closed");
    const eventsBefore = await eventsOfOrg();
    const requestsBefore = await requestsOf(contact);

    const msg = await store({ conversation, contact, metadata: IMPORTADA });

    const after = await state(conversation);
    expect(
      await eventsOf(msg),
      "a mensagem importada emitiu evento — a IA responderia o passado",
    ).toEqual([]);
    expect(await eventsOfOrg(), "nasceu linha em event_log por causa da mensagem importada").toBe(
      eventsBefore,
    );
    expect(await requestsOf(contact), "a mensagem importada abriu demanda").toBe(requestsBefore);
    expect(after.reply_context_revision, "a mensagem importada mexeu na revisão de contexto").toBe(
      before.reply_context_revision,
    );
    expect(after.status, "a mensagem importada REABRIU a conversa fechada").toBe("closed");
  });

  it("the imported line continues to be recorded, without `service_revision`", async () => {
    const { contact, conversation } = await conversationClosed();
    const msg = await store({ conversation, contact, metadata: IMPORTADA });
    const { rows } = await pool.query(
      "select direction, service_revision, metadata->>'historico_importado' as h from messages where id=$1",
      [msg],
    );
    expect(rows, "o corte não pode recusar a escrita").toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: "inbound", service_revision: null, h: "true" });
  });

  it("imported output also does not emit event", async () => {
    const { contact, conversation } = await conversationClosed();
    const msg = await store({ conversation, contact, direction: "outbound", metadata: IMPORTADA });
    expect(await eventsOf(msg), "a saída importada emitiu `message.*`").toEqual([]);
  });

  it("control: the SAME message without the key issues 1 `message.received` and reopens", async () => {
    const { contact, conversation } = await conversationClosed();
    const msg = await store({ conversation, contact });
    expect(
      await eventsOf(msg),
      "o corte passou do ponto: a mensagem normal não emitiu evento",
    ).toEqual(["message.received"]);
    expect(
      (await state(conversation)).status,
      "o corte passou do ponto: a mensagem normal não reabriu",
    ).toBe("open");
  });

  it("control: `historico_importado` other than 'true' does not cut", async () => {
    const { contact, conversation } = await conversationClosed();
    const msg = await store({ conversation, contact, metadata: { historico_importado: "false" } });
    expect(await eventsOf(msg)).toEqual(["message.received"]);
  });
});


const LAST_OF_CHANNEL = "2026-08-14T13:05:00.000Z";

async function lastOf(conversation: string) {
  const { rows } = await pool.query(
    "select last_message_at from conversations where id=$1 and organization_id=$2",
    [conversation, GOV_ORG],
  );
  const v = rows[0]?.last_message_at as Date | null | undefined;
  return { last_message_at: v ? v.toISOString() : null };
}

describe("fn_upsert_wa_conversation_importada", () => {
  it("NEW conversation starts with `last_message_at` of the channel, so the inbox can sort it by date", async () => {
    const contact = await newContact();
    const { rows } = await pool.query(
      "select public.fn_upsert_wa_conversation_importada($1,$2,$3,$4) as id",
      [GOV_ORG, contact, GOV_SESSION, LAST_OF_CHANNEL],
    );
    expect(await lastOf(rows[0].id as string)).toEqual({ last_message_at: LAST_OF_CHANNEL });
  });

  it("EXISTING conversation does not change: neither `last_message_at` nor `updated_at`", async () => {
    const contact = await newContact();
    const existing = randomUUID();
    await pool.query(
      `insert into conversations(id,organization_id,contact_id,channel_session_id,status,last_message_at,updated_at)
       values($1,$2,$3,$4,'open','2026-10-01T10:00:00Z','2026-10-01T10:00:00Z')`,
      [existing, GOV_ORG, contact, GOV_SESSION],
    );
    const before = await pool.query("select last_message_at, updated_at from conversations where id=$1", [existing]);

    const { rows } = await pool.query(
      "select public.fn_upsert_wa_conversation_importada($1,$2,$3,$4) as id",
      [GOV_ORG, contact, GOV_SESSION, LAST_OF_CHANNEL],
    );

    expect(rows[0].id).toBe(existing);
    const after = await pool.query("select last_message_at, updated_at from conversations where id=$1", [existing]);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it("no channel date (`null`): new conversation is born without `last_message_at`, as before", async () => {
    const contact = await newContact();
    const { rows } = await pool.query(
      "select public.fn_upsert_wa_conversation_importada($1,$2,$3,$4) as id",
      [GOV_ORG, contact, GOV_SESSION, null],
    );
    expect(await lastOf(rows[0].id as string)).toEqual({ last_message_at: null });
  });

  it("contact without conversation: creates `closed`, without owner, without `conversation.routing_requested`", async () => {
    const contact = await newContact();
    const eventsBefore = await eventsOfOrg();

    const { rows } = await pool.query(
      "select public.fn_upsert_wa_conversation_importada($1,$2,$3,$4) as id",
      [GOV_ORG, contact, GOV_SESSION, LAST_OF_CHANNEL],
    );
    const conv = rows[0].id as string;

    expect(conv).toBeTruthy();
    const e = await state(conv);
    expect(e.status).toBe("closed");
    expect(e.assigned_to_user_id).toBeNull();
    expect(await eventsOf(conv), "a conversa importada entrou na fila do roteamento").toEqual([]);
    expect(await eventsOfOrg(), "a criação da conversa importada gravou evento").toBe(
      eventsBefore,
    );
  });

  it("contact with conversation `open`: returns the same, status unchanged", async () => {
    const contact = await newContact();
    const open = randomUUID();
    await pool.query(
      "insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')",
      [open, GOV_ORG, contact, GOV_SESSION],
    );
    const before = await state(open);

    const { rows } = await pool.query(
      "select public.fn_upsert_wa_conversation_importada($1,$2,$3,$4) as id",
      [GOV_ORG, contact, GOV_SESSION, LAST_OF_CHANNEL],
    );

    expect(rows[0].id).toBe(open);
    const after = await state(open);
    expect(after.status).toBe("open");
    expect(after.reply_context_revision).toBe(before.reply_context_revision);
  });

  it("repeated call is idempotent: same conversation, continues `closed`", async () => {
    const contact = await newContact();
    const q = "select public.fn_upsert_wa_conversation_importada($1,$2,$3,$4) as id";
    const a = (await pool.query(q, [GOV_ORG, contact, GOV_SESSION, LAST_OF_CHANNEL])).rows[0].id as string;
    const b = (await pool.query(q, [GOV_ORG, contact, GOV_SESSION, new Date().toISOString()])).rows[0].id as string;
    expect(b).toBe(a);
    expect((await state(a)).status).toBe("closed");

    expect(await lastOf(a)).toEqual({ last_message_at: new Date(LAST_OF_CHANNEL).toISOString() });
  });

  it("same permission as sister: only service_role executes", async () => {
    const { rows } = await pool.query(
      `select r.rolname,
              has_function_privilege(r.rolname, 'public.fn_upsert_wa_conversation_importada(uuid,uuid,uuid,timestamptz)', 'execute') as nova,
              has_function_privilege(r.rolname, 'public.fn_upsert_wa_conversation(uuid,uuid,uuid)', 'execute') as irma
         from pg_roles r where r.rolname in ('anon','authenticated','service_role') order by r.rolname`,
    );
    for (const r of rows) expect(r.nova, `privilégio de ${r.rolname} difere da irmã`).toBe(r.irma);
    expect(rows.find((r) => r.rolname === "service_role")?.nova).toBe(true);
  });
});

describe("Focus 1 — does the contact upsert trigger something?", () => {
  it("new contact by fn_upsert_wa_contact: 0 lines in event_log, 0 in crm_leads", async () => {
    const eventsBefore = await eventsOfOrg();
    const phone = `+55119${String(Date.now()).slice(-8)}`;

    const { rows } = await pool.query(
      "select public.fn_upsert_wa_contact($1,'phone',$2,null,null,'Fulano') as id",
      [GOV_ORG, phone],
    );
    const contact = rows[0].id as string;
    expect(contact).toBeTruthy();

    const eventsAfter = await eventsOfOrg();
    const leads = await pool.query(
      "select count(*)::int as n from crm_leads where organization_id=$1 and contact_id=$2",
      [GOV_ORG, contact],
    );

    console.info(
      `[foco-1] event_log novos=${eventsAfter - eventsBefore} crm_leads do contato=${leads.rows[0].n} eventos do contato=${JSON.stringify(await eventsOf(contact))}`,
    );
    expect(eventsAfter - eventsBefore, "o upsert do contato gravou evento").toBe(0);
    expect(leads.rows[0].n, "o upsert do contato criou negócio").toBe(0);
  });
});
