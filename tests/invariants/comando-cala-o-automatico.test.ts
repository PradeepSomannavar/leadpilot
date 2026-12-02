import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_ORG,
  GOV_SESSION,
  countAs,
  lastLine,
  seedGov,
  sql,
} from "./gov-helpers";

const CMD_CONTACT = "dddddddd-3333-4000-8000-000000000009";
const CMD_CONV = "dddddddd-4444-4000-8000-000000000009";


function silenceOfConversation(): string {
  return lastLine(
    sql(
      `select coalesce(bot_silenced_until::text, '(null)')
         from public.conversations where id = '${CMD_CONV}';`,
    ),
  );
}

function assign(userId: string, args: string): number {
  return countAs(
    userId,
    `select count(*) from public.fn_conversation_assign(
       '${GOV_ORG}'::uuid, '${CMD_CONV}'::uuid, ${args})`,
  );
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values ('${CMD_CONTACT}', '${GOV_ORG}', 'Contato do comando')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CMD_CONV}', '${GOV_ORG}', '${CMD_CONTACT}', '${GOV_SESSION}', 'open')
      on conflict do nothing;
  `);
});

describe("0173 — the conversation command changes the automatic silence", () => {
  it("the starting point is automatic ACTIVE (control)", () => {


    expect(silenceOfConversation()).toBe("(null)");
  });

  it("claim SHUTS down the automatic: bot_silenced_until becomes 'infinity'", () => {
    expect(assign(GOV_AGENT_A, `'${GOV_AGENT_A}'::uuid, 'claim', null::uuid, true`)).toBe(1);
    expect(silenceOfConversation()).toBe("infinity");
  });

  it("transfer KEEP the automatic silent: whoever receives it is also in control", () => {
    expect(
      assign(GOV_AGENT_A, `'${GOV_AGENT_B}'::uuid, 'transfer', null::uuid, false`),
    ).toBe(1);
    expect(silenceOfConversation()).toBe("infinity");
  });

  it("release RETURN the command: silence is cleared", () => {
    expect(
      assign(GOV_AGENT_B, `null::uuid, 'release', '${GOV_AGENT_B}'::uuid, true`),
    ).toBe(1);
    expect(silenceOfConversation()).toBe("(null)");
  });

  it("routing DOES NOT interfere with silence — distributing is not assuming", () => {
    expect(silenceOfConversation()).toBe("(null)");
    expect(
      assign(GOV_AGENT_A, `'${GOV_AGENT_A}'::uuid, 'routing', null::uuid, false`),
    ).toBe(1);
    expect(silenceOfConversation()).toBe("(null)");
  });

  it("release DOES NOT undo an ESCALATION — it only releases the silence that a human placed", () => {
    sql(`update public.conversations
            set bot_silenced_until = 'infinity',
                last_handoff_at = now(),
                last_handoff_reason = 'legal_mention',
                assigned_to_user_id = null,
                assignee_kind = null,
                status = 'pending'
          where id = '${CMD_CONV}';`);


    expect(assign(GOV_AGENT_A, `'${GOV_AGENT_A}'::uuid, 'claim', null::uuid, false`)).toBe(1);
    expect(silenceOfConversation()).toBe("infinity");


    expect(
      assign(GOV_AGENT_A, `null::uuid, 'release', '${GOV_AGENT_A}'::uuid, true`),
    ).toBe(1);
    expect(silenceOfConversation()).toBe("infinity");



    sql(`update public.conversations
            set last_handoff_at = null, last_handoff_reason = null
          where id = '${CMD_CONV}';`);
    expect(assign(GOV_AGENT_A, `'${GOV_AGENT_A}'::uuid, 'claim', null::uuid, false`)).toBe(1);
    expect(
      assign(GOV_AGENT_A, `null::uuid, 'release', '${GOV_AGENT_A}'::uuid, true`),
    ).toBe(1);
    expect(silenceOfConversation()).toBe("(null)");
  });

  it("routing also does not CLEAR a silence that already existed", () => {
    sql(`update public.conversations
            set bot_silenced_until = 'infinity'
          where id = '${CMD_CONV}';`);
    expect(
      assign(GOV_AGENT_A, `'${GOV_AGENT_B}'::uuid, 'routing', null::uuid, false`),
    ).toBe(1);
    expect(silenceOfConversation()).toBe("infinity");
  });
});
