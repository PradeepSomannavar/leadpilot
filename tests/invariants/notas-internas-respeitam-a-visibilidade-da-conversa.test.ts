import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_CONTACT_1,
  GOV_CONV_AGENT_B,
  GOV_CONV_UNASSIGNED,
  GOV_MANAGER,
  GOV_ORG,
  GOV_SESSION,
  GOV_VIEWER,
  countAs,
  seedGov,
  sql,
} from "./gov-helpers";

const NOTE_B = "d0d0d0d0-0478-4000-8000-000000000001";
const NOTE_FREE = "d0d0d0d0-0478-4000-8000-000000000002";
const NOTAOTHER = "d0d0d0d0-0478-4000-8000-000000000003";

const ORG_2 = "d0d0d0d0-0478-4000-8000-000000000010";
const CONV_2 = "d0d0d0d0-0478-4000-8000-000000000011";

const count = (id: string) =>
  `select count(*) from public.conversation_notes where id = '${id}';`;

beforeAll(() => {
  seedGov();


  sql(`
    insert into public.organizations (id, slug, display_name, legal_name)
      values ('${ORG_2}', 'org-2-0478', 'outra org', 'outra org')
      on conflict (id) do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV_2}', '${ORG_2}', '${GOV_CONTACT_1}', '${GOV_SESSION}', 'open')
      on conflict (id) do nothing;

    insert into public.conversation_notes
      (id, organization_id, conversation_id, body, created_by_name) values
      ('${NOTE_B}',    '${GOV_ORG}', '${GOV_CONV_AGENT_B}',   'nota na conversa do B', 'seed'),
      ('${NOTE_FREE}', '${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'nota em conversa livre', 'seed'),
      ('${NOTAOTHER}', '${ORG_2}',   '${CONV_2}',             'nota de outra org',     'seed')
      on conflict (id) do nothing;
  `);
});

describe("0478 — the note tracks the visibility of the conversation", () => {
  it("POSITIVE CONTROL: the owner of the conversation reads her note", () => {
    expect(countAs(GOV_AGENT_B, count(NOTE_B))).toBe(1);
  });

  it("F2: the agent from the SAME org that is not the owner DOES NOT read the note", () => {

    expect(countAs(GOV_AGENT_A, count(NOTE_B))).toBe(0);
  });

  it("own_and_unassigned pattern: conversation WITHOUT owner remains readable", () => {
    expect(countAs(GOV_AGENT_A, count(NOTE_FREE))).toBe(1);
  });

  it("viewer/manager/admin continue to see (fn already returns true)", () => {
    expect(countAs(GOV_VIEWER, count(NOTE_B))).toBe(1);
    expect(countAs(GOV_MANAGER, count(NOTE_B))).toBe(1);
    expect(countAs(GOV_ADMIN, count(NOTE_B))).toBe(1);
  });

  it("note from ANOTHER organization does not leak", () => {
    expect(countAs(GOV_AGENT_A, count(NOTAOTHER))).toBe(0);
    expect(countAs(GOV_MANAGER, count(NOTAOTHER))).toBe(0);
  });
});

describe("0478 — the table is in publication (F1)", () => {
  it("conversation_notes published in supabase_realtime", () => {
    const out = sql(`
      select count(*) from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename = 'conversation_notes';
    `);
    const row = out.trim().split("\n").pop() ?? "";
    expect(row).toBe("1");
  });

  it("the note policy mentions fn_can_view_conversation", () => {
    const out = sql(`
      select count(*) from pg_policies
      where schemaname = 'public' and tablename = 'conversation_notes'
        and policyname = 'conversation_notes_select'
        and qual like '%fn_can_view_conversation%';
    `);
    const row = out.trim().split("\n").pop() ?? "";
    expect(row).toBe("1");
  });
});
