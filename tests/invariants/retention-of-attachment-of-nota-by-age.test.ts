import { beforeEach, describe, expect, it } from "vitest";

import { GOV_CONV_UNASSIGNED, GOV_ORG, lastLine, seedGov, sql } from "./gov-helpers";

const CONVERSATION = GOV_CONV_UNASSIGNED;
const ORG = GOV_ORG;

const NOTE_EXPIRED = "43870000-0000-4000-8000-000000000001";
const NOTE_NEW = "43870000-0000-4000-8000-000000000002";
const NOTE_WITHOUT_FILE = "43870000-0000-4000-8000-000000000003";
const NOTE_OUT_OF_FLOOR = "43870000-0000-4000-8000-000000000004";

const ATTACHMENT_WON = `${ORG}/${CONVERSATION}/note-vencido.png`;
const ATTACHMENT_NEW = `${ORG}/${CONVERSATION}/note-novo.png`;
const ATTACHMENT_MISSING = `${ORG}/${CONVERSATION}/note-sumido.png`;
const ATTACHMENT_INSIDE_OF_FLOOR = `${ORG}/${CONVERSATION}/note-piso.png`;

const account = (q: string) => Number(lastLine(sql(q)));


const inQueue = (bucket: string, path: string) =>
  account(
    `select count(*) from storage_redaction_queue where bucket = '${bucket}' and object_path = '${path}'`,
  );


const pointer = (id: string) =>
  lastLine(sql(`select coalesce(media_storage_path, 'NULL') from conversation_notes where id = '${id}';`));

function object(bucket: string, name: string, ageDays: number): string {
  return `insert into storage.objects (bucket_id, name, metadata, created_at)
          values ('${bucket}', '${name}', '{"size": 1000}'::jsonb, now() - interval '${ageDays} days');`;
}


function note(id: string, path: string | null, ageDays: number): string {
  return `insert into conversation_notes (id, organization_id, conversation_id, body, media_storage_path,
                                           media_mime, media_size_bytes, created_at)
          values ('${id}', '${ORG}', '${CONVERSATION}', 'anotação viva', ${path === null ? "null" : `'${path}'`},
                  ${path === null ? "null" : "'image/png'"}, ${path === null ? "null" : "1000"},
                  now() - interval '${ageDays} days');`;
}

const wheel = () => JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500)::text`)));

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
    update organizations set media_retention_days = 60 where id = '${ORG}';
  `);
});

describe("internal note attachment — age retention (0571, #1887)", () => {
  it("note above the knob goes to the queue with the right bucket and hands reset", () => {
    sql(`${note(NOTE_EXPIRED, ATTACHMENT_WON, 400)}${object("internal-media", ATTACHMENT_WON, 400)}`);

    const r = wheel();


    expect(r.vencidas, "o anexo vencido conta como vencida — a chave não muda de nome").toBeGreaterThanOrEqual(1);
    expect(inQueue("internal-media", ATTACHMENT_WON), "anexo de nota viva acima do knob enfileirado").toBe(1);


    expect(inQueue("whatsapp-media", ATTACHMENT_WON), "nunca vira mídia de conversa").toBe(0);

    expect(
      lastLine(sql(`select count(*) from storage_redaction_queue
                     where bucket = 'internal-media' and object_path = '${ATTACHMENT_WON}'
                       and request_id is null and status = 'pending';`)),
      "fila de retenção, não linha de pedido do titular",
    ).toBe("1");


    expect(pointer(NOTE_EXPIRED), "os três ponteiros zerados").toBe("NULL");
    expect(lastLine(sql(`select body from conversation_notes where id = '${NOTE_EXPIRED}';`))).toBe(
      "anotação viva",
    );
    expect(
      lastLine(sql(`select count(*) from conversation_notes
                     where id = '${NOTE_EXPIRED}' and media_mime is null and media_size_bytes is null;`)),
      "mime e tamanho zerados junto (mesmo que o passo 6d da 0483)",
    ).toBe("1");
  });

  it("note INSIDE the knob is not played — the live note attachment that the issue tells you not to delete", () => {
    sql(`${note(NOTE_NEW, ATTACHMENT_NEW, 10)}${object("internal-media", ATTACHMENT_NEW, 10)}`);

    const r = wheel();

    expect(inQueue("internal-media", ATTACHMENT_NEW), "dentro da retenção, o arquivo fica").toBe(0);
    expect(pointer(NOTE_NEW), "o ponteiro também fica").toBe(ATTACHMENT_NEW);
    expect(r.vencidas, "nada vencido nesta rodada").toBe(0);
  });

  it("the age is that of the NOTE, not that of the object: new note with old file does not come out", () => {
    sql(`${note(NOTE_NEW, ATTACHMENT_NEW, 10)}${object("internal-media", ATTACHMENT_NEW, 400)}`);

    wheel();

    expect(inQueue("internal-media", ATTACHMENT_NEW), "nota nova segura o arquivo").toBe(0);
    expect(pointer(NOTE_NEW)).toBe(ATTACHMENT_NEW);
  });

  it("the knob is the ORGANIZATION knob: with 60 days, the one with 100 leaves and the one with 40 stays", () => {
    sql(`
      ${note(NOTE_EXPIRED, ATTACHMENT_WON, 100)}
      ${note(NOTE_NEW, ATTACHMENT_NEW, 40)}
      ${object("internal-media", ATTACHMENT_WON, 100)}
      ${object("internal-media", ATTACHMENT_NEW, 40)}
    `);

    const r = wheel();

    expect(inQueue("internal-media", ATTACHMENT_WON), "100 dias > knob de 60").toBe(1);
    expect(inQueue("internal-media", ATTACHMENT_NEW), "40 dias < knob de 60").toBe(0);
    expect(pointer(NOTE_EXPIRED), "a vencida perde o ponteiro").toBe("NULL");
    expect(pointer(NOTE_NEW), "a de 40 dias mantém").toBe(ATTACHMENT_NEW);
    expect(r.vencidas).toBeGreaterThanOrEqual(1);
  });

  it("the 30-day floor holds the note even with the organization knob set to 5", () => {
    sql(`${note(NOTE_OUT_OF_FLOOR, ATTACHMENT_INSIDE_OF_FLOOR, 20)}${object("internal-media", ATTACHMENT_INSIDE_OF_FLOOR, 20)}`);
    sql(`update organizations set media_retention_days = 5 where id = '${ORG}'`);
    expect(
      lastLine(sql(`select media_retention_days from organizations where id = '${ORG}';`)),
      "fixture: o knob está mesmo em 5",
    ).toBe("5");

    const r = wheel();

    expect(inQueue("internal-media", ATTACHMENT_INSIDE_OF_FLOOR), "20 dias não passa do piso de 30").toBe(0);
    expect(pointer(NOTE_OUT_OF_FLOOR), "o ponteiro fica").toBe(ATTACHMENT_INSIDE_OF_FLOOR);
    expect(r.vencidas).toBe(0);
  });

  it("file already removed by hand does not break the round", () => {
    sql(note(NOTE_EXPIRED, ATTACHMENT_MISSING, 400));

    const r = wheel();

    expect(r.vencidas, "a rodada termina e conta o enfileiramento").toBeGreaterThanOrEqual(1);
    expect(inQueue("internal-media", ATTACHMENT_MISSING)).toBe(1);
    expect(pointer(NOTE_EXPIRED)).toBe("NULL");
  });

  it("the second round does not queue again (idempotence)", () => {
    sql(`${note(NOTE_EXPIRED, ATTACHMENT_WON, 400)}${object("internal-media", ATTACHMENT_WON, 400)}`);
    wheel();

    const after = wheel();

    expect(after.vencidas, "ponteiro zerado na primeira rodada — nada sobra").toBe(0);
    expect(inQueue("internal-media", ATTACHMENT_WON)).toBe(1);
    expect(
      lastLine(sql(`select count(*) from storage_redaction_queue
                     where bucket = 'internal-media' and object_path = '${ATTACHMENT_WON}';`)),
      "uma linha só, não duas",
    ).toBe("1");
    expect(pointer(NOTE_EXPIRED)).toBe("NULL");
  });

  it("note without attachment and note with text only do not generate any queue", () => {
    sql(note(NOTE_WITHOUT_FILE, null, 400));

    const r = wheel();

    expect(inQueue("internal-media", ATTACHMENT_WON)).toBe(0);
    expect(r.vencidas).toBe(0);
    expect(lastLine(sql(`select count(*) from storage_redaction_queue;`))).toBe("0");
  });
});
