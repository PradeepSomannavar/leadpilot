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

const ORG = "7a5f0000-0000-4000-8000-00000000041a";
const SESSION = "7a5f0000-5555-4000-8000-000000000419";
const TARGET = "7a5f0000-2222-4000-8000-000000000419";
const NEIGHBOR = "7a5f0000-2222-4000-8000-00000000041b";
const CONV_TARGET = "7a5f0000-4444-4000-8000-000000000419";
const CONVNEIGHBOR = "7a5f0000-4444-4000-8000-00000000041b";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'rascunho-lgpd', 'Rascunho LGPD', 'Rascunho LGPD') on conflict (id) do nothing;
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESSION}', '${ORG}', 'rascunho-lgpd', '\\x00'::bytea) on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name) values
      ('${TARGET}',    '${ORG}', 'Maria Silva'),
      ('${NEIGHBOR}', '${ORG}', 'Joao Pereira')
      on conflict (id) do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONV_TARGET}',    '${ORG}', '${TARGET}',    '${SESSION}', 'open'),
      ('${CONVNEIGHBOR}', '${ORG}', '${NEIGHBOR}', '${SESSION}', 'open')
      on conflict (id) do nothing;
    insert into public.conversation_drafts (organization_id, conversation_id, body, source, expires_at)
    select '${ORG}', c.id, 'Oi ' || ct.name || ', seu boleto venceu', 'erp', now() + interval '24 hours'
      from public.conversations c join public.contacts ct on ct.id = c.contact_id
     where c.id in ('${CONV_TARGET}', '${CONVNEIGHBOR}')
       and not exists (select 1 from public.conversation_drafts d where d.conversation_id = c.id);
  `);
});

function drafts(conversation: string): string {
  return sql(`select coalesce(string_agg(body, '|'), '<vazio>') from public.conversation_drafts
               where conversation_id = '${conversation}';`);
}

describe("LGPD anonymization achieves suggested contact drafts", () => {
  it("BEFORE: name is legible on draft (positive control)", () => {
    expect(drafts(CONV_TARGET)).toContain("Maria");
  });

  it("anonymizing the contact deletes drafts of their conversations", () => {


    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`);
    expect(drafts(CONV_TARGET)).toBe("<vazio>");
  });

  it("ANOTHER contact's conversation draft is not touched", () => {
    expect(drafts(CONVNEIGHBOR)).toContain("Joao");
  });
});
