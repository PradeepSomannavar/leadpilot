import { beforeEach, describe, expect, it } from "vitest";

import { GOV_CONV_UNASSIGNED, GOV_ORG, lastLine, seedGov, sql } from "./gov-helpers";

const CONVERSATION = GOV_CONV_UNASSIGNED;
const ORG = GOV_ORG;

const NOTE = "43870000-0000-4000-8000-0000000000b1";
const ORDER_LGPD = "43870000-0000-4000-8000-0000000000b2";
const ATTACHMENT = `${ORG}/${CONVERSATION}/note-trava.png`;

const inQueue = () =>
  Number(
    lastLine(
      sql(`select count(*) from storage_redaction_queue where bucket = 'internal-media' and object_path = '${ATTACHMENT}'`),
    ),
  );

const pointer = () =>
  lastLine(sql(`select coalesce(media_storage_path, 'NULL') from conversation_notes where id = '${NOTE}';`));

const wheel = () => JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500)::text`)));

beforeEach(() => {
  seedGov();
  sql(`
    insert into storage.buckets (id, name, public, file_size_limit)
      values ('internal-media', 'internal-media', false, 52428800)
      on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
    delete from storage_redaction_queue where organization_id = '${ORG}';
    delete from storage.objects where name like '${ORG}/%';
    delete from conversation_notes where organization_id = '${ORG}';
    delete from lgpd_requests where organization_id = '${ORG}';
    update organizations set media_retention_days = 60, media_retention_enforced = true where id = '${ORG}';
    insert into conversation_notes (id, organization_id, conversation_id, body, media_storage_path,
                                    media_mime, media_size_bytes, created_at)
      values ('${NOTE}', '${ORG}', '${CONVERSATION}', 'anotação viva', '${ATTACHMENT}', 'image/png', 1000,
              now() - interval '400 days');
    insert into storage.objects (bucket_id, name, metadata, created_at)
      values ('internal-media', '${ATTACHMENT}', '{"size": 1000}'::jsonb, now() - interval '400 days');
  `);
});

describe("internal note attachment — LGPD switch and pause (0572, decision A of #2309)", () => {
  it("organization with cleaning OFF does not lose note attachment; turned on, it goes out", () => {
    sql(`update organizations set media_retention_enforced = false where id = '${ORG}'`);

    const r = wheel();

    expect(inQueue(), "interruptor desligado: o arquivo fica").toBe(0);
    expect(pointer(), "interruptor desligado: o ponteiro fica").toBe(ATTACHMENT);
    expect(r.vencidas).toBe(0);

    sql(`update organizations set media_retention_enforced = true where id = '${ORG}'`);
    wheel();
    expect(inQueue(), "religado, o anexo vencido sai").toBe(1);
    expect(pointer()).toBe("NULL");
  });

  it("LGPD request in progress pauses note attachment retention; finished, she comes back", () => {
    sql(`insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
           values ('${ORDER_LGPD}', '${ORG}', 'data_request', 'manual', 'tenant', now() + interval '7 days');`);

    const r = wheel();

    expect(inQueue(), "pedido em curso: o arquivo fica").toBe(0);
    expect(pointer(), "pedido em curso: o ponteiro fica").toBe(ATTACHMENT);
    expect(r.vencidas).toBe(0);

    sql(`update lgpd_requests set status = 'completed', completed_at = now() where id = '${ORDER_LGPD}';`);
    wheel();
    expect(inQueue(), "pedido concluído, o anexo vencido sai").toBe(1);
    expect(pointer()).toBe("NULL");
  });
});
