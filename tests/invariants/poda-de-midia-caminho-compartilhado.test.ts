import { beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "43200000-0000-4000-8000-000000000001";
const CONTACT = "43200000-0000-4000-8000-000000000002";
const SESSION = "43200000-0000-4000-8000-000000000003";
const CONVERSATION = "43200000-0000-4000-8000-000000000004";
const MSG_OLD = "43200000-0000-4000-8000-000000000010";
const MSG_RECENT = "43200000-0000-4000-8000-000000000011";

const PHOTO = `${ORG}/${CONVERSATION}/catalogo-camiseta.jpg`;

const inQueue = (p: string) =>
  Number(
    lastLine(
      sql(`select count(*) from storage_redaction_queue where bucket = 'whatsapp-media' and object_path = '${p}'`),
    ),
  );
const pathOf = (id: string) =>
  lastLine(sql(`select coalesce(media_storage_path, 'NULO') from messages where id = '${id}'`));

function message(id: string, ageDays: number): string {
  return `('${id}', '${ORG}', '${CONVERSATION}', '${SESSION}', '${CONTACT}', 'image', 'outbound', 'delivered',
           null, 'external_device', now() - interval '${ageDays} days', now() - interval '${ageDays} days', '${PHOTO}')`;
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
      values ('${ORG}', 'org-midia-432', 'Org Midia 432 LTDA', 'Org Midia 432', 30)
      on conflict (id) do update set media_retention_days = 30;
    insert into contacts (id, organization_id, name, phone_number)
      values ('${CONTACT}', '${ORG}', 'Cliente', '+5511900000432');
    insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
      values ('${SESSION}', '${ORG}', 'midia-432', 'WORKING', '\\x00'::bytea);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open', false);
    insert into storage.objects (bucket_id, name, metadata, created_at)
      values ('whatsapp-media', '${PHOTO}', '{"size": 1000}'::jsonb, now() - interval '100 days');
  `);
});

describe("fn_enfileirar_midia_vencida with shared path", () => {
  it("control: alone, the expired message takes the file to the queue", () => {
    sql(`
      insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                            type, direction, status, body, sent_via, sent_at, created_at, media_storage_path)
        values ${message(MSG_OLD, 100)};
    `);
    sql(`select public.fn_enfileirar_midia_vencida(500)`);
    expect(inQueue(PHOTO)).toBe(1);
    expect(pathOf(MSG_OLD)).toBe("NULO");
  });

  it("with another message still on hold, the file remains and only the expired one loses the reference", () => {
    sql(`
      insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                            type, direction, status, body, sent_via, sent_at, created_at, media_storage_path)
        values ${message(MSG_OLD, 100)}, ${message(MSG_RECENT, 10)};
    `);
    sql(`select public.fn_enfileirar_midia_vencida(500)`);
    expect(inQueue(PHOTO)).toBe(0);
    expect(pathOf(MSG_OLD)).toBe("NULO");
    expect(pathOf(MSG_RECENT)).toBe(PHOTO);
  });
});
