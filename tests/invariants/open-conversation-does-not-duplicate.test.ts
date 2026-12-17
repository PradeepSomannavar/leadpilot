import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "c3483000-0000-4000-8000-000000000001";
const SESSION = "c3483000-2222-4000-8000-000000000001";
const SESSIONB = "c3483000-2222-4000-8000-000000000002";
const CONTACT = "c3483000-3333-4000-8000-000000000001";
const CONTACTWITHOUTHISTORICO = "c3483000-3333-4000-8000-000000000002";


function open(contact: string, session: string): string {
  const output = sql(`
    set role service_role;
    select public.fn_service_begin(
      '${ORG}'::uuid, '${contact}'::uuid, '${session}'::uuid);
  `);
  return (JSON.parse(lastLine(output)) as { conversation_id: string }).conversation_id;
}


function conversationsOf(contact: string): number {
  return Number(
    lastLine(
      sql(`select count(*) from public.conversations
           where organization_id = '${ORG}' and contact_id = '${contact}' and not is_group;`),
    ),
  );
}

function statusOf(conversationId: string): string {
  return lastLine(sql(`select status from public.conversations where id = '${conversationId}';`));
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'abrir-3483', 'Abrir 3483', 'Abrir 3483')
      on conflict do nothing;

    do $s$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'abrir-3483-a', '\\x00'::bytea),
               ('${SESSIONB}', '${ORG}', 'abrir-3483-b', '\\x00'::bytea);
    exception when unique_violation then null; end $s$;

    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${CONTACT}', '${ORG}', 'Contato 3483', '+5531900003481'),
             ('${CONTACTWITHOUTHISTORICO}', '${ORG}', 'Contato 3483 B', '+5531900003482')
      on conflict do nothing;
  `);
});

describe("opening the conversation again returns the existing one, never a second one (#3483)", () => {
  it("⭐ two openings of the SAME contact on the SAME channel: one id, one line", () => {
    const first = open(CONTACT, SESSION);
    const second = open(CONTACT, SESSION);

    expect(second).toBe(first);
    expect(conversationsOf(CONTACT)).toBe(1);
  });

  it("closed conversation is REOPENED, not duplicated", () => {


    const conversation = open(CONTACT, SESSION);
    sql(`update public.conversations set status = 'closed' where id = '${conversation}';`);
    expect(statusOf(conversation)).toBe("closed");

    const reopened = open(CONTACT, SESSION);

    expect(reopened).toBe(conversation);
    expect(statusOf(reopened)).toBe("open");
    expect(conversationsOf(CONTACT)).toBe(1);
  });

  it("negative control: ANOTHER session is ANOTHER conversation", () => {
    const conversation = open(CONTACTWITHOUTHISTORICO, SESSION);
    const other = open(CONTACTWITHOUTHISTORICO, SESSIONB);

    expect(other).not.toBe(conversation);
    expect(conversationsOf(CONTACTWITHOUTHISTORICO)).toBe(2);
  });
});
