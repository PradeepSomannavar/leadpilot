import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, columnExists, seedGov, sql } from "./gov-helpers";

const ATENDENTECOMNAME = "cccccccc-1160-4000-8000-000000000001";
const NAMEESPERADO = "Ana Invariante da Silva";
const CONTACT = "cccccccc-3060-4000-8000-000000000001";
const CONV = "cccccccc-4060-4000-8000-000000000001";

function nameOfAttendantInConversation(id: string): string | null {
  const out = sql(
    `select assigned_to_user_name from public.conversations where id = '${id}';`,
  );
  return out === "" ? null : out;
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into auth.users (id, email, raw_user_meta_data)
      values ('${ATENDENTECOMNAME}', 'gov-atendente-com-nome@invariant.test',
              '{"full_name": "${NAMEESPERADO}"}'::jsonb)
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${ATENDENTECOMNAME}', '${GOV_ORG}', 'agent', now())
      on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${GOV_ORG}', 'Gov Assigned Name Contact')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV}', '${GOV_ORG}', '${CONTACT}', '${GOV_SESSION}', 'open')
      on conflict do nothing;
  `);
});

describe("G-0202 — column exists (migration applied)", () => {
  it("public.conversations.assigned_to_user_name exists", () => {
    expect(columnExists("conversations", "assigned_to_user_name")).toBe(true);
  });
});

describe("G-0202 — fn_conversation_assign writes name along with id (claim)", () => {
  it("before assign: no owner, no name", () => {
    expect(nameOfAttendantInConversation(CONV)).toBeNull();
  });

  it("after fn_conversation_assign(...): assigned_to_user_name = full_name of the attendant", () => {
    sql(
      `select 1 from public.fn_conversation_assign('${GOV_ORG}', '${CONV}', '${ATENDENTECOMNAME}', 'claim', null, false);`,
    );
    expect(nameOfAttendantInConversation(CONV)).toBe(NAMEESPERADO);
  });
});

describe("G-0202 — fn_conversation_assign resets the name along with the id (release)", () => {
  it("after release (p_to_user_id = null): assigned_to_user_name returns to NULL", () => {
    sql(
      `select 1 from public.fn_conversation_assign('${GOV_ORG}', '${CONV}', null, 'release', '${ATENDENTECOMNAME}', true);`,
    );
    const assignee = sql(
      `select assigned_to_user_id is null from public.conversations where id = '${CONV}';`,
    );
    expect(assignee).toBe("t");
    expect(nameOfAttendantInConversation(CONV)).toBeNull();
  });
});
