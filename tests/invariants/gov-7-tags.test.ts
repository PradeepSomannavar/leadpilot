import { beforeAll, describe, expect, it } from "vitest";

import {
  columnExists,
  indexExists,
  seedGov,
  sql,
  GOV_ORG,
  GOV_CONV_UNASSIGNED,
  GOV_CONV_AGENT_B,
} from "./gov-helpers";

beforeAll(() => {
  seedGov();
});

describe("eixo 7 — tags", () => {
  it("contacts.tags and crm_leads.tags exist with GIN index (filterable pattern)", () => {
    expect(columnExists("contacts", "tags")).toBe(true);
    expect(columnExists("crm_leads", "tags")).toBe(true);
    expect(indexExists("idx_contacts_tags_gin")).toBe(true);
    expect(indexExists("idx_crm_leads_tags_gin")).toBe(true);
  });



  it("conversations.tags text[] exists (spec 13 §3)", () => {
    expect(columnExists("conversations", "tags")).toBe(true);
    expect(indexExists("idx_conversations_tags_gin")).toBe(true);
  });



  it("filter by tag is org-scoped — tags && array[...] does not leak between orgs", () => {
    const ORG_2 = "cccccccc-0000-4000-8000-000000000002";
    const S_2 = "cccccccc-2222-4000-8000-000000000002";
    const C_2 = "cccccccc-3333-4000-8000-000000000005";
    const CONV_2 = "cccccccc-4444-4000-8000-000000000005";

    sql(`
      -- org 1: marca UMA conversa; a outra (GOV_CONV_AGENT_B) fica sem tag ('{}').
      update public.conversations set tags = array['reclamacao']
        where id = '${GOV_CONV_UNASSIGNED}';
      -- org 2 com a MESMA tag (prova de não-vazamento).
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG_2}', 'gov-inv-2', 'Gov Invariant Org 2', 'Gov Inv 2')
        on conflict do nothing;
      do $g$ begin
        insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
          values ('${S_2}', '${ORG_2}', 'gov-inv-2', '\\x00'::bytea);
      exception when unique_violation then null; end $g$;
      insert into public.contacts (id, organization_id, display_name)
        values ('${C_2}', '${ORG_2}', 'Gov Invariant Contact Org2') on conflict do nothing;
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, tags)
        values ('${CONV_2}', '${ORG_2}', '${C_2}', '${S_2}', 'open', array['reclamacao'])
        on conflict (id) do update set tags = excluded.tags;
    `);

    const count = (q: string) => Number(sql(q).trim());


    expect(
      count(`select count(*) from public.conversations
        where organization_id = '${GOV_ORG}' and tags && array['reclamacao'];`),
    ).toBe(1);


    expect(
      count(`select count(*) from public.conversations
        where organization_id = '${GOV_ORG}' and tags && array['reclamacao']
          and id = '${GOV_CONV_AGENT_B}';`),
    ).toBe(0);


    expect(
      count(`select count(*) from public.conversations where tags && array['reclamacao'];`),
    ).toBeGreaterThanOrEqual(2);


    expect(
      count(`select count(*) from public.conversations
        where organization_id = '${ORG_2}' and tags && array['reclamacao'];`),
    ).toBe(1);
  });
});
