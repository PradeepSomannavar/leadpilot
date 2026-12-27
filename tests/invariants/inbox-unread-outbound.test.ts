import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";

const CONV = "cccccccc-4061-4000-8000-000000000001";
const CONTACT = "cccccccc-3061-4000-8000-000000000001";

function unreadOf(id: string): number {
  return Number(
    sql(`select unread_count_for_assignee from public.conversations where id = '${id}';`),
  );
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${GOV_ORG}', 'Unread Outbound Contact')
      on conflict do nothing;

    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, unread_count_for_assignee)
      values ('${CONV}', '${GOV_ORG}', '${CONTACT}', '${GOV_SESSION}', 'open', 0)
      on conflict do nothing;
  `);
});

describe("fn_mark_conversation_message — unread reflects actual pending", () => {
  it("three inbound in a row ⇒ unread = 3", () => {
    for (let i = 0; i < 3; i++) {
      sql(
        `select public.fn_mark_conversation_message('${CONV}', 'inbound', 'msg ${i}', now());`,
      );
    }
    expect(unreadOf(CONV)).toBe(3);
  });

  it("outbound resets the counter (answer given)", () => {
    sql(
      `select public.fn_mark_conversation_message('${CONV}', 'outbound', 'resposta', now());`,
    );
    expect(unreadOf(CONV)).toBe(0);
  });

  it("new inbound after response ⇒ unread = 1 (does not inherit previous accumulation)", () => {
    sql(
      `select public.fn_mark_conversation_message('${CONV}', 'inbound', 'obrigada', now());`,
    );
    expect(unreadOf(CONV)).toBe(1);
  });

  it("inbound carimba contacts.last_activity_at", () => {
    const before = sql(
      `select last_activity_at from public.contacts where id = '${CONTACT}';`,
    );
    sql(
      `select public.fn_mark_conversation_message('${CONV}', 'inbound', 'ping', now());`,
    );
    const after = sql(
      `select last_activity_at from public.contacts where id = '${CONTACT}';`,
    );
    expect(after).not.toBe("");
    expect(after).not.toBe(before);
  });
});
