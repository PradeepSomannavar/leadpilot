import { beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "17390000-0000-4000-8000-000000000001";
const CONTACT = "17390000-0000-4000-8000-000000000002";
const SESSION = "17390000-0000-4000-8000-000000000003";
const CONVERSATION = "17390000-0000-4000-8000-000000000004";
const MSG = "17390000-0000-4000-8000-000000000010";


const MESSAGE = `${ORG}/${CONVERSATION}/reenfileirada.mp4`;

const AVATAR_SKIPPED = `${ORG}/avatars/pulado.jpg`;
const AVATAR_PENDING = `${ORG}/avatars/pendente.jpg`;
const AVATAR_FALHO = `${ORG}/avatars/falho.jpg`;

const OLD = `${ORG}/avatars/expurgo-antigo.jpg`;
const RECENT = `${ORG}/avatars/expurgo-recente.jpg`;
const PENDING_OLD = `${ORG}/avatars/pendente-velha.jpg`;

const account = (q: string) => Number(lastLine(sql(q)));
const inQueue = (p: string) =>
  account(
    `select count(*) from storage_redaction_queue where bucket = 'whatsapp-media' and object_path = '${p}'`,
  );

const state = (p: string) =>
  lastLine(
    sql(
      `select coalesce(status, 'NULA') || '|' || attempts || '|' || coalesce(processed_at::text, 'NULO') || '|' || coalesce(error_message, 'NULO')
         from storage_redaction_queue where bucket = 'whatsapp-media' and object_path = '${p}'`,
    ),
  );
const run = () => JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500)::text`)));

function object(name: string, ageDays: number): string {
  return `insert into storage.objects (bucket_id, name, metadata, created_at)
          values ('whatsapp-media', '${name}', '{"size": 1000}'::jsonb, now() - interval '${ageDays} days');`;
}


function rowQueue(
  path: string,
  status: string,
  o: { attempts?: number; enqueuedDias?: number; processadaDias?: number | null; erro?: string | null } = {},
): string {
  const processed =
    o.processadaDias === undefined || o.processadaDias === null
      ? "null"
      : `now() - interval '${o.processadaDias} days'`;
  const error = o.erro === undefined || o.erro === null ? "null" : `'${o.erro}'`;
  return `insert into storage_redaction_queue (organization_id, bucket, object_path, status, attempts, enqueued_at, processed_at, error_message)
          values ('${ORG}', 'whatsapp-media', '${path}', '${status}', ${o.attempts ?? 0},
                  now() - interval '${o.enqueuedDias ?? 1} days', ${processed}, ${error});`;
}

beforeEach(() => {
  sql(`
    insert into storage.buckets (id, name) values ('whatsapp-media', 'whatsapp-media') on conflict (id) do nothing;
    delete from storage_redaction_queue where organization_id = '${ORG}';
    delete from storage.objects where name like '${ORG}/%';
    delete from messages where organization_id = '${ORG}';
    delete from conversations where organization_id = '${ORG}';
    delete from channel_sessions where organization_id = '${ORG}';
    delete from contacts where organization_id = '${ORG}';
    insert into organizations (id, slug, legal_name, display_name, media_retention_days)
      values ('${ORG}', 'org-midia-1739', 'Org Midia 1739 LTDA', 'Org Midia 1739', 60)
      on conflict (id) do update set media_retention_days = 60;
    insert into contacts (id, organization_id, name, phone_number)
      values ('${CONTACT}', '${ORG}', 'Cliente', '+5511900001739');
    insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
      values ('${SESSION}', '${ORG}', 'midia-1739', 'WORKING', '\\x00'::bytea);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open', false);
    insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                          type, direction, status, body, sent_via, sent_at, created_at, media_storage_path)
      values ('${MSG}', '${ORG}', '${CONVERSATION}', '${SESSION}', '${CONTACT}', 'video', 'inbound', 'delivered',
              'a mensagem que já perdeu o arquivo', 'external_device', now() - interval '100 days', now() - interval '100 days', '${MESSAGE}');
    ${object(MESSAGE, 100)}
  `);
});

describe("fn_enfileirar_midia_vancida — requeuing (0434)", () => {
  it("deleted reopens via VINIDA: the new request returns to pending and the message loses the file", () => {
    sql(rowQueue(MESSAGE, "deleted", { attempts: 1, enqueuedDias: 40, processadaDias: 30 }));

    const r = run();

    expect(r.vencidas).toBeGreaterThanOrEqual(1);
    expect(inQueue(MESSAGE)).toBe(1);
    expect(state(MESSAGE)).toBe("pending|0|NULO|NULO");
    expect(lastLine(sql(`select coalesce(media_storage_path, 'NULO') from messages where id = '${MSG}'`))).toBe("NULO");
  });

  it("skipped reopens via ORPHÃO: the reused avatar returns to the queue", () => {
    sql(object(AVATAR_SKIPPED, 50));
    sql(rowQueue(AVATAR_SKIPPED, "skipped", { attempts: 1, enqueuedDias: 20, processadaDias: 20 }));

    const r = run();

    expect(r.orfas).toBeGreaterThanOrEqual(1);
    expect(inQueue(AVATAR_SKIPPED)).toBe(1);
    expect(state(AVATAR_SKIPPED)).toBe("pending|0|NULO|NULO");
  });

  it("pending and failed in progress are not touched — the where do of the update is the guarantee", () => {
    sql(object(AVATAR_PENDING, 50));
    sql(object(AVATAR_FALHO, 50));
    sql(rowQueue(AVATAR_PENDING, "pending", { attempts: 2, enqueuedDias: 2, erro: "storage_remove_failed" }));
    sql(rowQueue(AVATAR_FALHO, "failed", { attempts: 3, enqueuedDias: 6, processadaDias: 4, erro: "storage_remove_failed" }));

    const r = run();

    expect(r).toEqual({ vencidas: 1, orfas: 0, expurgadas: 0 });
    expect(state(AVATAR_PENDING)).toBe("pending|2|NULO|storage_remove_failed");
    expect(state(AVATAR_FALHO)).toMatch(/^failed\|3\|[^N]/);
    expect(state(AVATAR_FALHO).endsWith("|storage_remove_failed")).toBe(true);
    expect(inQueue(AVATAR_PENDING)).toBe(1);
    expect(inQueue(AVATAR_FALHO)).toBe(1);
  });

  it("deleted with more than 90 days is purged; the recent and the old pending remain", () => {
    sql(rowQueue(OLD, "deleted", { attempts: 1, enqueuedDias: 100, processadaDias: 100 }));
    sql(rowQueue(RECENT, "deleted", { attempts: 1, enqueuedDias: 10, processadaDias: 10 }));
    sql(rowQueue(PENDING_OLD, "pending", { attempts: 1, enqueuedDias: 200 }));

    run();

    expect(inQueue(OLD)).toBe(0);
    expect(inQueue(RECENT)).toBe(1);
    expect(inQueue(PENDING_OLD)).toBe(1);
  });

  it("the next round remains idempotent: reopen does not queue twice", () => {
    sql(rowQueue(MESSAGE, "deleted", { attempts: 1, enqueuedDias: 40, processadaDias: 30 }));
    run();

    const second = run();

    expect(second).toEqual({ vencidas: 0, orfas: 0, expurgadas: 0 });
    expect(inQueue(MESSAGE)).toBe(1);
    expect(state(MESSAGE)).toBe("pending|0|NULO|NULO");
  });
});
