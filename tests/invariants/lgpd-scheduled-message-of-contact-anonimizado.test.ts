import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "9336a000-0000-4000-8000-00000000000a";
const SESS = "9336a000-5555-4000-8000-000000000001";
const TARGET = "9336a000-2222-4000-8000-000000000001";
const NEIGHBOR = "9336a000-2222-4000-8000-000000000002";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'agendada-lgpd', 'Agendada LGPD', 'Agendada LGPD') on conflict (id) do nothing;
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESS}', '${ORG}', 'agendada-lgpd', '\\x00'::bytea) on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name) values
      ('${TARGET}',    '${ORG}', 'Maria Silva'),
      ('${NEIGHBOR}', '${ORG}', 'Joao Pereira')
      on conflict (id) do nothing;
  `);
  for (const contact of [TARGET, NEIGHBOR]) {
    sql(`
      with conv as (
        insert into public.conversations (organization_id, contact_id, channel_session_id)
        select '${ORG}', '${contact}', '${SESS}'
         where not exists (select 1 from public.conversations where contact_id = '${contact}')
        returning id
      ), c as (
        select id from conv union all select id from public.conversations where contact_id = '${contact}'
      )
      insert into public.mensagens_agendadas
        (organization_id, conversation_id, contact_id, channel_session_id, title, body, scheduled_at, status)
      select '${ORG}', (select id from c limit 1), '${contact}', '${SESS}', t.title, t.body, t.quando, t.status
        from (values
          ('Lembrete', 'Oi ' || (select name from public.contacts where id = '${contact}') || ', lembrete da consulta', now() + interval '1 day', 'agendada'),
          ('Saiu', 'Oi ' || (select name from public.contacts where id = '${contact}') || ', obrigado', now() - interval '1 day', 'encaminhada')
        ) as t(title, body, quando, status)
       where not exists (select 1 from public.mensagens_agendadas where contact_id = '${contact}');
    `);
  }
});


function row(contact: string, pending: boolean): string {
  return sql(`select coalesce(title, '<null>') || '|' || body || '|' || status
                from public.mensagens_agendadas
               where contact_id = '${contact}' and scheduled_at ${pending ? ">" : "<"} now();`);
}

describe("LGPD anonymization reaches contact's scheduled messages", () => {
  it("BEFORE: name is legible in scheduled text (positive control)", () => {

    expect(row(TARGET, true)).toBe("Lembrete|Oi Maria Silva, lembrete da consulta|agendada");
    expect(row(TARGET, false)).toBe("Saiu|Oi Maria Silva, obrigado|encaminhada");
  });

  it("anonymize using the real cascade erases the text and cancels what has not yet been published", () => {


    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`);
    expect(row(TARGET, true)).toBe("<null>|[redigido]|cancelada");
    expect(sql(`select motivo from public.mensagens_agendadas where contact_id = '${TARGET}' and status = 'cancelada';`)).toBe(
      "contato_anonimizado",
    );
  });

  it("...and what has already come out has the status it had, just without the text", () => {
    expect(row(TARGET, false)).toBe("<null>|[redigido]|encaminhada");
  });

  it("the scheduling of ANOTHER contact is not touched", () => {
    expect(row(NEIGHBOR, true)).toBe("Lembrete|Oi Joao Pereira, lembrete da consulta|agendada");
  });
});
