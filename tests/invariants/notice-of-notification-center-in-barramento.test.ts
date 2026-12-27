import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "d0439000-0000-4000-8000-000000000001";

beforeAll(() => {
  sql(`insert into organizations (id, slug, legal_name, display_name)
       values ('${ORG}', 'org-0442-avisos', 'Avisos LTDA', 'Avisos') on conflict (id) do nothing;`);
});

afterAll(() => {
  sql(`delete from organizations where id = '${ORG}';`);
});

describe("warning from Central → bus", () => {
  it("The organization's notice becomes a central event.aviso_created with kind and ref", () => {
    const row = lastLine(
      sql(`with novo as (
             insert into agent_inbox_items (organization_id, kind, severity, title, ref_kind, ref_id)
             values ('${ORG}', 'handoff', 'critical', 'Passagem', 'conversation', gen_random_uuid())
             returning id
           )
           select id from novo;`),
    );
    expect(row).toMatch(/^[0-9a-f-]{36}$/);
    const events = lastLine(
      sql(`select count(*)::text || '|' ||
                  coalesce(max(payload->>'item_id'), '') || '|' ||
                  coalesce(max(payload->>'kind'), '') || '|' ||
                  coalesce(max(payload->>'ref_kind'), '')
             from event_log
            where organization_id = '${ORG}'
              and event_type = 'central.aviso_criado'
              and entity_id = '${row}';`),
    );
    expect(events).toBe(`1|${row}|handoff|conversation`);
  });

  it("platform warning (null organization) does not advertise", () => {
    const id = lastLine(
      sql(`with novo as (
             insert into agent_inbox_items (organization_id, kind, severity, title)
             values (null, 'other', 'warn', 'Plataforma') returning id
           )
           select id from novo;`),
    );
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const events = lastLine(
      sql(`select count(*) from event_log where event_type = 'central.aviso_criado' and entity_id = '${id}';`),
    );
    expect(events).toBe("0");
    sql(`delete from agent_inbox_items where id = '${id}';`);
  });

  it("the trigger function is not executable by anon nor authenticated", () => {
    const privileges = lastLine(
      sql(`select has_function_privilege('anon', 'public.fn_emit_aviso_da_central()', 'execute')::text || '|' ||
                  has_function_privilege('authenticated', 'public.fn_emit_aviso_da_central()', 'execute')::text;`),
    );
    expect(privileges).toBe("false|false");
  });
});
