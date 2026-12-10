import { beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "17390000-0000-4000-8000-000000000101";
const ORDER = "17390000-0000-4000-8000-000000000120";
const OF_ORDER = `${ORG}/avatars/lgpd-antigo.jpg`;
const OF_RETENTION = `${ORG}/avatars/retencao-antigo.jpg`;

const inQueue = (p: string) =>
  Number(lastLine(sql(`select count(*) from storage_redaction_queue where object_path = '${p}'`)));

function deletadaAgo100Days(path: string, order: string | null): string {
  return `insert into storage_redaction_queue (organization_id, bucket, object_path, status, attempts, enqueued_at, processed_at, request_id)
          values ('${ORG}', 'whatsapp-media', '${path}', 'deleted', 1,
                  now() - interval '100 days', now() - interval '100 days', ${order ? `'${order}'` : "null"});`;
}

beforeEach(() => {
  sql(`
    delete from storage_redaction_queue where organization_id = '${ORG}';
    delete from lgpd_requests where organization_id = '${ORG}';
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'org-midia-1739-lgpd', 'Org Midia 1739 LGPD LTDA', 'Org Midia 1739 LGPD')
      on conflict (id) do nothing;
    insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
      values ('${ORDER}', '${ORG}', 'redact', 'manual', 'contact', now() + interval '15 days');
  `);
});

describe("fn_enfileirar_midia_vencida — purge preserves LGPD trail (0434)", () => {
  it("deleted from LGPD request even after more than 90 days; the retention one comes out", () => {
    sql(deletadaAgo100Days(OF_ORDER, ORDER));
    sql(deletadaAgo100Days(OF_RETENTION, null));

    sql(`select public.fn_enfileirar_midia_vencida(500)`);

    expect(inQueue(OF_ORDER)).toBe(1);
    expect(inQueue(OF_RETENTION)).toBe(0);
  });
});
