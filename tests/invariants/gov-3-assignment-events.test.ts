import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_MANAGER,
  GOV_ORG,
  GOV_SESSION,
  countAs,
  lastLine,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";



const CAE_CONTACT = "dddddddd-3333-4000-8000-000000000001";
const CAE_CONV = "dddddddd-4444-4000-8000-000000000001";

function eventCount(where: string, reader: string = GOV_MANAGER): number {
  return countAs(
    reader,
    `select count(*) from public.conversation_assignment_events
      where conversation_id = '${CAE_CONV}' and ${where}`,
  );
}

function assign(userId: string, args: string): number {
  return countAs(
    userId,
    `select count(*) from public.fn_conversation_assign(
       '${GOV_ORG}'::uuid, '${CAE_CONV}'::uuid, ${args})`,
  );
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values ('${CAE_CONTACT}', '${GOV_ORG}', 'Gov Invariant Contact CAE')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CAE_CONV}', '${GOV_ORG}', '${CAE_CONTACT}', '${GOV_SESSION}', 'open')
      on conflict do nothing;
  `);
});

describe("axis 3 — G3-01: attribution events", () => {
  it("claim via fn_conversation_assign assigns AND writes reason='claim' event in the same transaction", () => {
    const rows = assign(GOV_AGENT_A, `'${GOV_AGENT_A}'::uuid, 'claim', null::uuid, true`);
    expect(rows).toBe(1);

    expect(
      eventCount(
        `reason = 'claim' and from_user_id is null
         and to_user_id = '${GOV_AGENT_A}' and changed_by = '${GOV_AGENT_A}'`,
      ),
    ).toBe(1);
  });

  it("duplicate claim: optimistic lock loses (0 rows → route 409) and ZERO duplicate event", () => {
    const rows = assign(GOV_AGENT_B, `'${GOV_AGENT_B}'::uuid, 'claim', null::uuid, true`);
    expect(rows).toBe(0);


    expect(eventCount(`reason = 'claim'`)).toBe(1);
  });

  it("transfer is immediate (G1-06d), records from→to event and resets unread_count_for_assignee", () => {

    sql(`update public.conversations set unread_count_for_assignee = 5 where id = '${CAE_CONV}';`);

    const rows = assign(GOV_AGENT_A, `'${GOV_AGENT_B}'::uuid, 'transfer', null::uuid, false`);
    expect(rows).toBe(1);

    expect(
      eventCount(
        `reason = 'transfer' and from_user_id = '${GOV_AGENT_A}'
         and to_user_id = '${GOV_AGENT_B}' and changed_by = '${GOV_AGENT_A}'`,
      ),
    ).toBe(1);

    const state = lastLine(
      sql(
        `select unread_count_for_assignee || '|' || assigned_to_user_id
           from public.conversations where id = '${CAE_CONV}';`,
      ),
    );
    expect(state).toBe(`0|${GOV_AGENT_B}`);
  });

  it("release writes event reason='release' and returns the conversation to the queue", () => {
    const rows = assign(GOV_AGENT_B, `null::uuid, 'release', '${GOV_AGENT_B}'::uuid, true`);
    expect(rows).toBe(1);

    expect(
      eventCount(`reason = 'release' and from_user_id = '${GOV_AGENT_B}' and to_user_id is null`),
    ).toBe(1);

    const state = lastLine(
      sql(
        `select status || '|' || coalesce(assigned_to_user_id::text, 'null')
           from public.conversations where id = '${CAE_CONV}';`,
      ),
    );
    expect(state).toBe("open|null");
  });

  it("the history inherits the scope of the conversation: anyone who doesn't see it doesn't read its audit (0173)", () => {
    expect(assign(GOV_AGENT_B, `'${GOV_AGENT_B}'::uuid, 'claim', null::uuid, true`)).toBe(1);

    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.conversations where id = '${CAE_CONV}'`),
    ).toBe(0);
    expect(
      countAs(GOV_AGENT_B, `select count(*) from public.conversations where id = '${CAE_CONV}'`),
    ).toBe(1);


    const total = eventCount("true", GOV_MANAGER);
    expect(total).toBeGreaterThan(0);


    expect(eventCount("true", GOV_AGENT_A)).toBe(0);
    expect(eventCount("true", GOV_AGENT_B)).toBe(total);
  });

  function writeBlocked(dml: string): number {
    try {
      return writeCountAs(GOV_MANAGER, dml);
    } catch (err) {
      const reason = `${err instanceof Error ? err.message : String(err)}${
        (err as { stderr?: unknown }).stderr ?? ""
      }`;
      if (reason.includes("permission denied for table conversation_assignment_events")) return 0;
      throw err;
    }
  }

  it("append-only: UPDATE and DELETE in conversation_assignment_events are denied (privilege since 0279; RLS before it)", () => {
    expect(
      countAs(GOV_MANAGER, `select count(*) from public.conversations where id = '${CAE_CONV}'`),
    ).toBe(1);

    const updated = writeBlocked(
      `update public.conversation_assignment_events set reason = 'routing'
        where conversation_id = '${CAE_CONV}'`,
    );
    expect(updated).toBe(0);

    const deleted = writeBlocked(
      `delete from public.conversation_assignment_events
        where conversation_id = '${CAE_CONV}'`,
    );
    expect(deleted).toBe(0);

    expect(eventCount("true")).toBe(4);
  });
});
