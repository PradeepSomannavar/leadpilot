import { beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "17650000-0000-4000-8000-000000000001";
const CONTACT = "17650000-0000-4000-8000-000000000002";
const SESSION = "17650000-0000-4000-8000-000000000003";
const CONVERSATION = "17650000-0000-4000-8000-000000000004";
const MSG = "17650000-0000-4000-8000-000000000010";
const ORDER = "17650000-0000-4000-8000-000000000120";


const MESSAGE = `${ORG}/${CONVERSATION}/contagem.mp4`;

const OLD_1 = `${ORG}/avatars/expurgo-1.jpg`;
const OLD_2 = `${ORG}/avatars/expurgo-2.jpg`;
const OLD_3 = `${ORG}/avatars/expurgo-3.jpg`;
const RECENT = `${ORG}/avatars/expurgo-recente.jpg`;
const OF_ORDER_LGPD = `${ORG}/avatars/expurgo-lgpd.jpg`;

const account = (q: string) => Number(lastLine(sql(q)));
const inQueue = (p: string) =>
  account(`select count(*) from storage_redaction_queue where object_path = '${p}'`);
const run = () =>
  JSON.parse(lastLine(sql(`select public.fn_enfileirar_midia_vencida(500)::text`))) as {
    vencidas: number;
    orfas: number;
    expurgadas: number;
  };


function deletadaAgo(path: string, days: number, order: string | null = null): string {
  return `insert into storage_redaction_queue (organization_id, bucket, object_path, status, attempts, enqueued_at, processed_at, request_id)
          values ('${ORG}', 'whatsapp-media', '${path}', 'deleted', 1,
                  now() - interval '${days} days', now() - interval '${days} days', ${order ? `'${order}'` : "null"});`;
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
    delete from lgpd_requests where organization_id = '${ORG}';
    insert into organizations (id, slug, legal_name, display_name, media_retention_days)
      values ('${ORG}', 'org-midia-1765', 'Org Midia 1765 LTDA', 'Org Midia 1765', 60)
      on conflict (id) do update set media_retention_days = 60;
    insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
      values ('${ORDER}', '${ORG}', 'redact', 'manual', 'contact', now() + interval '15 days')
      on conflict (id) do nothing;
    insert into contacts (id, organization_id, name, phone_number)
      values ('${CONTACT}', '${ORG}', 'Cliente', '+551900001765');
    insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
      values ('${SESSION}', '${ORG}', 'midia-1765', 'WORKING', '\\x00'::bytea);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open', false);
    insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                          type, direction, status, body, sent_via, sent_at, created_at, media_storage_path)
      values ('${MSG}', '${ORG}', '${CONVERSATION}', '${SESSION}', '${CONTACT}', 'video', 'inbound', 'delivered',
              'a mensagem que já perdeu o arquivo', 'external_device', now() - interval '100 days', now() - interval '100 days', '${MESSAGE}');
  `);
});

describe("fn_enfileirar_midia_vencida — the purge count (0435)", () => {
  it("purged matches the lines that left the queue — in value, not in presence", () => {
    sql(deletadaAgo(OLD_1, 100));
    sql(deletadaAgo(OLD_2, 120));
    sql(deletadaAgo(OLD_3, 91));
    sql(deletadaAgo(RECENT, 10));

    const r = run();


    expect(r.expurgadas).toBe(3);
    expect(inQueue(OLD_1)).toBe(0);
    expect(inQueue(OLD_2)).toBe(0);
    expect(inQueue(OLD_3)).toBe(0);
    expect(inQueue(RECENT)).toBe(1);
  });

  it("the round that ONLY purged returns expired and orphaned rounds to zero with purged > 0", () => {
    sql(`update messages set media_storage_path = null where id = '${MSG}';`);
    sql(deletadaAgo(OLD_1, 100));
    sql(deletadaAgo(OLD_2, 100));

    const r = run();

    expect(r.vencidas).toBe(0);
    expect(r.orfas).toBe(0);
    expect(r.expurgadas).toBe(2);
  });

  it("the LGPD order deleted line does not count — it is not purged", () => {
    sql(deletadaAgo(OF_ORDER_LGPD, 100, ORDER));
    sql(deletadaAgo(OLD_1, 100));

    const r = run();

    expect(r.expurgadas).toBe(1);
    expect(inQueue(OF_ORDER_LGPD)).toBe(1);
  });

  it("the second call purges 0: the count is from this call, not from the entire queue", () => {
    sql(deletadaAgo(OLD_1, 100));
    sql(deletadaAgo(OLD_2, 100));

    expect(run().expurgadas).toBe(2);
    expect(run().expurgadas).toBe(0);
  });

  it("the return has the three fields, and the frozen law remains satisfied", () => {
    run();
    const second = run();



    expect(second).toEqual({ vencidas: 0, orfas: 0, expurgadas: 0 });

    expect({ vencidas: second.vencidas, orfas: second.orfas }).toEqual({
      vencidas: 0,
      orfas: 0,
    });
  });
});
