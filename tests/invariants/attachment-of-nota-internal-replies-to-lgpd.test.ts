import { beforeEach, describe, expect, it } from "vitest";

import { GOV_CONTACT_1, GOV_CONV_UNASSIGNED, GOV_ORG, columnExists, lastLine, seedGov, sql } from "./gov-helpers";

const CONVERSATION = GOV_CONV_UNASSIGNED;
const CONTACT = GOV_CONTACT_1;
const ORG = GOV_ORG;

const NOTE_WITH_ATTACHMENT = "43830000-0000-4000-8000-000000000001";
const NOTE_IN_USE = "43830000-0000-4000-8000-000000000002";
const REQUEST = "43830000-0000-4000-8000-00000000000f";

const ATTACHMENT = `${ORG}/${CONVERSATION}/note-print.png`;
const ATTACHMENT_IN_USE = `${ORG}/${CONVERSATION}/note-em-uso.png`;
const ATTACHMENT_ORPHAN = `${ORG}/${CONVERSATION}/note-orfaa.png`;
const MSG_ORPHAN = `${ORG}/${CONVERSATION}/msg-orfaa.png`;

const account = (q: string) => Number(lastLine(sql(q)));


const inQueue = (bucket: string, path: string) =>
  account(
    `select count(*) from storage_redaction_queue where bucket = '${bucket}' and object_path = '${path}'`,
  );

function object(bucket: string, name: string, ageDays: number): string {
  return `insert into storage.objects (bucket_id, name, metadata, created_at)
          values ('${bucket}', '${name}', '{"size": 1000}'::jsonb, now() - interval '${ageDays} days');`;
}

function note(id: string, path: string, text: string): string {
  return `insert into conversation_notes (id, organization_id, conversation_id, body, media_storage_path, media_mime, media_size_bytes)
          values ('${id}', '${ORG}', '${CONVERSATION}', '${text}', '${path}', 'image/png', 1000);`;
}

beforeEach(() => {
  seedGov();
  sql(`
    insert into storage.buckets (id, name) values ('whatsapp-media', 'whatsapp-media')
      on conflict (id) do nothing;
    insert into storage.buckets (id, name, public, file_size_limit)
      values ('internal-media', 'internal-media', false, 52428800)
      on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
    delete from storage_redaction_queue where organization_id = '${ORG}';
    delete from storage.objects where name like '${ORG}/%';
    delete from conversation_notes where organization_id = '${ORG}';
    -- O pedido de LGPD é o dono da linha da fila: storage_redaction_queue tem
    -- FK para lgpd_requests, e a 6d enfileira sob o p_request_id que a
    -- cascata recebe. Sem esta linha a RPC estoura em request_id_fkey —
    -- medido, é o erro que os dois casos de redação devolviam.
    insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
      values ('${REQUEST}', '${ORG}', 'redact', 'manual', 'contact', now() + interval '15 days')
      on conflict (id) do nothing;
    -- a cascata é irreversível em contacts; sem este reset o segundo caso
    -- desta suíte encurtaria em already_anonymized e mediria nada.
    update contacts set is_anonymized = false, anonymized_at = null
      where id = '${CONTACT}' and organization_id = '${ORG}';
  `);
});

describe("internal note attachment — columns and bucket (0483)", () => {
  it("conversation_notes has the three media columns", () => {
    expect(columnExists("conversation_notes", "media_storage_path")).toBe(true);
    expect(columnExists("conversation_notes", "media_mime")).toBe(true);
    expect(columnExists("conversation_notes", "media_size_bytes")).toBe(true);
  });

  it("the internal-media bucket exists, is private and limits 50 MB", () => {

    expect(sql(`select public::text || '|' || file_size_limit from storage.buckets where id = 'internal-media';`)).toBe(
      "false|52428800",
    );
  });

  it("whatsapp-media remains intact next to it", () => {
    expect(
      lastLine(sql(`select count(*) from storage.buckets where id in ('whatsapp-media', 'internal-media');`)),
    ).toBe("2");
  });
});

describe("internal note attachment — writing waterfall", () => {
  it("redacts the text, resets the pointer and enqueues it with the internal-media bucket", () => {
    sql(`${note(NOTE_WITH_ATTACHMENT, ATTACHMENT, "print do erro")}${object("internal-media", ATTACHMENT, 5)}`);

    const output = lastLine(sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${CONTACT}', '${REQUEST}');`));
    expect(JSON.parse(output).already_anonymized).toBe(false);


    expect(
      sql(`select body || '|' || coalesce(media_storage_path, 'NULL') from conversation_notes where id = '${NOTE_WITH_ATTACHMENT}';`),
    ).toBe("[nota interna anonimizada]|NULL");


    expect(
      lastLine(sql(`select count(*) from storage_redaction_queue
                     where bucket = 'internal-media' and object_path = '${ATTACHMENT}'
                       and request_id = '${REQUEST}' and status = 'pending';`)),
    ).toBe("1");



    expect(inQueue("whatsapp-media", ATTACHMENT)).toBe(0);
  });

  it("the queue remains with the note path even after the pointer is reset", () => {
    sql(`${note(NOTE_WITH_ATTACHMENT, ATTACHMENT, "print do erro")}${object("internal-media", ATTACHMENT, 5)}`);
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${CONTACT}', '${REQUEST}');`);

    expect(
      lastLine(sql(`select count(*) from storage_redaction_queue where bucket = 'internal-media' and object_path = '${ATTACHMENT}';`)),
    ).toBe("1");
    expect(lastLine(sql(`select count(*) from conversation_notes where media_storage_path is not null;`))).toBe("0");
  });

  it("note without attachment does not generate a queue — just text is not a file", () => {
    sql(note(NOTE_WITH_ATTACHMENT, "ignored", "só texto"));
    sql(`update conversation_notes set media_storage_path = null where id = '${NOTE_WITH_ATTACHMENT}';`);
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${CONTACT}', '${REQUEST}');`);

    expect(lastLine(sql(`select count(*) from storage_redaction_queue;`))).toBe("0");
    expect(
      lastLine(sql(`select body from conversation_notes where id = '${NOTE_WITH_ATTACHMENT}';`)),
    ).toBe("[nota interna anonimizada]");
  });
});

describe("internal note attachment — purge queue (0435)", () => {
  it("internal-media orphan exits via the same trigger, with the right bucket", () => {


    sql(`
      ${note(NOTE_IN_USE, ATTACHMENT_IN_USE, "in use")}
      ${object("internal-media", ATTACHMENT_IN_USE, 5)}
      ${object("internal-media", ATTACHMENT_ORPHAN, 5)}
      ${object("whatsapp-media", MSG_ORPHAN, 5)}
    `);

    const r = JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500);`)));

    expect(r.orfas, "os dois órfãos contam — é a mesma categoria de fila").toBeGreaterThanOrEqual(2);
    expect(inQueue("internal-media", ATTACHMENT_ORPHAN), "órfão de nota").toBe(1);
    expect(inQueue("whatsapp-media", MSG_ORPHAN), "órfão de mensagem não mudou de lugar").toBe(1);
    expect(inQueue("whatsapp-media", ATTACHMENT_ORPHAN), "órfão de nota NÃO vira whatsapp-media").toBe(0);
    expect(inQueue("internal-media", ATTACHMENT_IN_USE), "arquivo referenciado pela nota fica").toBe(0);
    expect(
      lastLine(sql(`select count(*) from conversation_notes where media_storage_path is not null;`)),
      "o ponteiro da nota também fica",
    ).toBe("1");
  });

  it("the second round does not queue again (idempotence)", () => {
    sql(`${object("internal-media", ATTACHMENT_ORPHAN, 5)}`);
    sql(`select public.fn_enfileirar_midia_vencida(500);`);
    const after = JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500);`)));

    expect(after.orfas).toBe(0);
    expect(inQueue("internal-media", ATTACHMENT_ORPHAN)).toBe(1);
  });
});
