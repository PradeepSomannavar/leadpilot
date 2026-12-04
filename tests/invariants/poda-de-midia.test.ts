import { beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "42700000-0000-4000-8000-000000000001";
const CONTACT = "42700000-0000-4000-8000-000000000002";
const SESSION = "42700000-0000-4000-8000-000000000003";
const CONVERSATION = "42700000-0000-4000-8000-000000000004";
const CONVERSATION_DELETED = "42700000-0000-4000-8000-00000000dead";
const MSG_OLD = "42700000-0000-4000-8000-000000000010";
const MSG_NEW = "42700000-0000-4000-8000-000000000011";

const path = (rest: string) => `${ORG}/${rest}`;
const OLD = path(`${CONVERSATION}/velho.mp4`);
const NEW = path(`${CONVERSATION}/novo.jpg`);
const ORPHAN = path(`${CONVERSATION_DELETED}/video.mp4`);
const ORPHAN_RECENT = path(`${CONVERSATION_DELETED}/recente.ogg`);
const AVATAR_IN_USE = path("avatars/em-uso.jpg");
const AVATAR_ORPHAN = path("avatars/orfao.jpg");
const TEMPLATE = path("templates/cabecalho.png");

const account = (q: string) => Number(lastLine(sql(q)));
const inQueue = (p: string) =>
  account(`select count(*) from storage_redaction_queue where bucket = 'whatsapp-media' and object_path = '${p}'`);

function object(name: string, ageDays: number): string {
  return `insert into storage.objects (bucket_id, name, metadata, created_at)
          values ('whatsapp-media', '${name}', '{"size": 1000}'::jsonb, now() - interval '${ageDays} days');`;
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
      values ('${ORG}', 'org-midia-427', 'Org Midia LTDA', 'Org Midia', 60)
      on conflict (id) do update set media_retention_days = 60;
    insert into contacts (id, organization_id, name, phone_number, avatar_storage_path)
      values ('${CONTACT}', '${ORG}', 'Cliente', '+5511900000427', '${AVATAR_IN_USE}');
    insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
      values ('${SESSION}', '${ORG}', 'midia-427', 'WORKING', '\\x00'::bytea);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open', false);
    insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                          type, direction, status, body, sent_via, sent_at, created_at, media_storage_path)
      values ('${MSG_OLD}', '${ORG}', '${CONVERSATION}', '${SESSION}', '${CONTACT}', 'video', 'inbound', 'delivered',
              'olha este vídeo', 'external_device', now() - interval '100 days', now() - interval '100 days', '${OLD}'),
             ('${MSG_NEW}', '${ORG}', '${CONVERSATION}', '${SESSION}', '${CONTACT}', 'image', 'inbound', 'delivered',
              null, 'external_device', now() - interval '10 days', now() - interval '10 days', '${NEW}');
    ${object(OLD, 100)}
    ${object(NEW, 10)}
    ${object(ORPHAN, 5)}
    ${object(ORPHAN_RECENT, 0)}
    ${object(AVATAR_IN_USE, 50)}
    ${object(AVATAR_ORPHAN, 50)}
    ${object(TEMPLATE, 200)}
  `);
});

describe("fn_queue_expired_media", () => {
  it("losers and orphans join the queue; the rest stays where it is", () => {
    const r = JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500)::text`)));

    expect(r.vencidas).toBeGreaterThanOrEqual(1);

    expect(inQueue(OLD)).toBe(1);
    expect(inQueue(ORPHAN)).toBe(1);
    expect(inQueue(AVATAR_ORPHAN)).toBe(1);

    expect(inQueue(NEW)).toBe(0);
    expect(inQueue(ORPHAN_RECENT)).toBe(0);
    expect(inQueue(AVATAR_IN_USE)).toBe(0);
    expect(inQueue(TEMPLATE)).toBe(0);
  });

  it("the expired message only loses the file — text and time remain", () => {
    sql(`select public.fn_enfileirar_midia_vencida(500)`);
    expect(lastLine(sql(`select coalesce(media_storage_path, 'NULO') || '|' || body from messages where id = '${MSG_OLD}'`)))
      .toBe("NULO|olha este vídeo");
    expect(lastLine(sql(`select media_storage_path from messages where id = '${MSG_NEW}'`))).toBe(NEW);
  });

  it("the second round does not queue again", () => {
    sql(`select public.fn_enfileirar_midia_vencida(500)`);
    const r = JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500)::text`)));
    expect(r).toEqual({ vencidas: 0, orfas: 0, expurgadas: 0 });
  });

  it("retention below 30 days is worth 30 — the form's minimum", () => {
    sql(`update organizations set media_retention_days = 1 where id = '${ORG}';`);
    sql(`select public.fn_enfileirar_midia_vencida(500)`);
    expect(inQueue(NEW)).toBe(0);
  });

  it("only the service_role executes", () => {
    for (const role of ["anon", "authenticated"]) {
      expect(lastLine(sql(`select has_function_privilege('${role}', 'public.fn_enfileirar_midia_vencida(integer)', 'execute')`)))
        .toBe("f");
    }
  });
});
