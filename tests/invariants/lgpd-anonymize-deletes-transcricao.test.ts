import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
});
afterAll(() => pool.end());
const q = (text: string, args: unknown[] = []) => pool.query(text, args);

const ORG = randomUUID();
const SESSION = randomUUID();
const TARGET = randomUUID();
const BY_ORDER = randomUUID();
const NEIGHBOR = randomUUID();
const ALREADY_ANONIMIZADO = randomUUID();
const GROUP = randomUUID();
const PHONE_OF_TARGET = "+5511987650497";

const conversationOf = new Map<string, string>();
const TRANSCRIPTION = "oi, aqui é a Maria Souza, meu CPF é 52998224725";

async function audio(contact: string, body: string | null = null, metadata: object = {}) {
  const id = randomUUID();
  await q(
    `insert into messages(id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,
                          sent_via,body,media_storage_path,media_derived_text,media_derived_status,sent_at,metadata)
     values($1,$2,$3,$4,$5,'audio','inbound','delivered','external_device',$6,$7,$8,'ready',now(),$9::jsonb)`,
    [id, ORG, conversationOf.get(contact), SESSION, contact, body, `${ORG}/${id}.ogg`, TRANSCRIPTION, JSON.stringify(metadata)],
  );
  return id;
}

async function transcription(id: string): Promise<string | null> {
  return (await q("select media_derived_text from messages where id=$1", [id])).rows[0].media_derived_text;
}

let ofTarget: string;
let ofGroup: string;
let ofOrder: string;
let ofNeighbor: string;
let residuo: string;
let ofWhoReturned: string;

beforeAll(async () => {
  await q("insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Transcrição LGPD','Transcrição LGPD')", [ORG]);
  await q(
    "insert into channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted) values($1::uuid,$2,$1::text,'\\x00'::bytea)",
    [SESSION, ORG],
  );
  for (const [id, name, phone] of [
    [TARGET, "Alvo", PHONE_OF_TARGET],
    [BY_ORDER, "Pelo Pedido", "+5521911110497"],
    [NEIGHBOR, "Vizinho", "+5531922220497"],
  ] as const) {
    await q("insert into contacts(id,organization_id,name,display_name,phone_number) values($1,$2,$3,$3,$4)", [id, ORG, name, phone]);
  }

  await q(
    "insert into contacts(id,organization_id,name,display_name,is_anonymized,anonymized_at) values($1,$2,'Cliente Anonimizado','Cliente Anonimizado',true,now())",
    [ALREADY_ANONIMIZADO, ORG],
  );
  await q(
    "insert into contacts(id,organization_id,name,display_name,kind,source,source_metadata) values($1,$2,'Grupo','Grupo','whatsapp_group','whatsapp_group',jsonb_build_object('group_chat_id','120363000000000497@g.us'))",
    [GROUP, ORG],
  );
  for (const contact of [TARGET, BY_ORDER, NEIGHBOR, ALREADY_ANONIMIZADO, GROUP]) {
    const conversation = randomUUID();
    conversationOf.set(contact, conversation);
    await q(
      "insert into conversations(id,organization_id,contact_id,channel_session_id,status,is_group) values($1,$2,$3,$4,'open',$5)",
      [conversation, ORG, contact, SESSION, contact === GROUP],
    );
  }

  ofTarget = await audio(TARGET);
  ofGroup = await audio(GROUP, null, { group_sender: { name: "Alvo", phone: PHONE_OF_TARGET, lid: null } });
  ofOrder = await audio(BY_ORDER);
  ofNeighbor = await audio(NEIGHBOR);

  residuo = await audio(ALREADY_ANONIMIZADO, "[mensagem anonimizada]");

  ofWhoReturned = await audio(ALREADY_ANONIMIZADO, "voltei, quero o orçamento");
});

describe("LGPD: anonymize deletes the media transcript (0497)", () => {
  it("before: all messages keep the transcription — the experiment has mass", async () => {
    for (const id of [ofTarget, ofGroup, ofOrder, ofNeighbor, residuo, ofWhoReturned]) {
      expect(await transcription(id)).toBe(TRANSCRIPTION);
    }
  });

  it("⭐ the is_anonymized flip resets the transcription of the contact's conversation AND their group message", async () => {
    await q(
      `update contacts set name=null, display_name='Contato Anonimizado', phone_number=null,
         is_anonymized=true, anonymized_at=now(), updated_at=now()
       where organization_id=$1 and id=$2`,
      [ORG, TARGET],
    );
    expect(await transcription(ofTarget)).toBeNull();
    expect(await transcription(ofGroup)).toBeNull();
    const m = (await q("select body, media_derived_status from messages where id=$1", [ofTarget])).rows[0];
    expect(m.body).toBe("[mensagem anonimizada]");

    expect(m.media_derived_status).toBe("ready");
  });

  it("⭐ the formal request (fn_lgpd_cascade_redact_contact) reaches the same state", async () => {
    await q("select public.fn_lgpd_cascade_redact_contact($1,$2,null)", [ORG, BY_ORDER]);
    expect(await transcription(ofOrder)).toBeNull();
  });

  it("⭐ message from ANOTHER contact from the same org is not played", async () => {
    expect(await transcription(ofNeighbor)).toBe(TRANSCRIPTION);
  });

  it("⭐ appendix cure reaches those who were already anonymized and spares those who returned", async () => {
    const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
    const block = baseline.slice(baseline.indexOf("(migration 0497) ----"));
    const cure = /update public\.messages set\s+media_derived_text = null,[\s\S]*?where body = '\[mensagem anonimizada\]'[\s\S]*?;/.exec(
      block.slice(0, block.indexOf("\n-- ---- ")),
    )?.[0];
    expect(cure, "a cura da 0497 não foi achada no apêndice do baseline").toBeTruthy();

    await q(cure!);

    expect(await transcription(residuo)).toBeNull();
    expect(await transcription(ofWhoReturned)).toBe(TRANSCRIPTION);
    expect(await transcription(ofNeighbor)).toBe(TRANSCRIPTION);
  });

  it("⭐ every UPDATE of messages that the body writes resets the transcription, in BOTH installed bodies", async () => {
    for (const functionValue of ["fn_lgpd_cascade_redact_contact", "fn_redigir_conversas_ao_anonimizar"]) {
      const { rows } = await q(
        "select pg_get_functiondef(p.oid) def from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace",
        [functionValue],
      );
      expect(rows, `função ${functionValue} não existe (ou existe em dobro) em public`).toHaveLength(1);
      const blocks = [...(rows[0].def as string).matchAll(/update\s+(?:public\.)?messages\s+set([\s\S]*?)\bwhere\b/gi)].map(
        (m) => m[1] ?? "",
      );
      expect(blocks.length, `nenhum UPDATE de messages em ${functionValue} — a sonda ficou cega`).toBeGreaterThan(0);
      for (const block of blocks) {
        expect(block, `${functionValue}: UPDATE de messages que redige o body e deixa a transcrição`).toContain(
          "[mensagem anonimizada]",
        );
        expect(block, `${functionValue}: UPDATE de messages sem media_derived_text = null`).toMatch(
          /media_derived_text\s*=\s*null/,
        );
      }
    }
  });
});
