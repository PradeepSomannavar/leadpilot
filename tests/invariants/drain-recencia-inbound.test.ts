import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, it, expect, beforeAll } from "vitest";

import { GOV_ORG, GOV_SESSION, GOV_CONV_UNASSIGNED, GOV_CONTACT_1, seedGov, sql } from "./gov-helpers";

const CV = GOV_CONV_UNASSIGNED;
const CT = GOV_CONTACT_1;



const MSG_OLD = "aaaaaaaa-0000-4000-8000-0000000000f9";
const MSG_NEW = "aaaaaaaa-0000-4000-8000-0000000000a1";


const ORDER_BY = "order by coalesce(sent_at, created_at) desc, created_at desc, id desc";

function lastInbound(): string {
  return sql(`select id from public.messages
     where organization_id = '${GOV_ORG}' and conversation_id = '${CV}' and direction = 'inbound'
     ${ORDER_BY}
     limit 1;`).trim();
}

beforeAll(() => {
  seedGov();
  sql(`delete from public.messages where conversation_id = '${CV}';`);

  sql(`insert into public.messages
        (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, sent_via, body, sent_at, created_at)
       values
        ('${MSG_OLD}', '${GOV_ORG}', '${CV}', '${GOV_SESSION}', '${CT}',
         'text', 'inbound', 'received', 'ai', 'primeira', timestamptz '2026-08-27 10:00:00Z', timestamptz '2026-08-27 10:00:00Z'),
        ('${MSG_NEW}', '${GOV_ORG}', '${CV}', '${GOV_SESSION}', '${CT}',
         'text', 'inbound', 'received', 'ai', 'segunda',  timestamptz '2026-08-27 10:00:00Z', timestamptz '2026-08-27 10:10:00Z');`);
});

describe("R7 · anti-backlog: the last inbound is the most RECENT, not the one with the highest uuid", () => {
  it("sent_at tied → whoever has the youngest created_at wins", () => {
    expect(lastInbound()).toBe(MSG_NEW);
  });

  it("the clause is NOT the old one (`nulls last` + `id desc` alone)", () => {
    expect(ORDER_BY).not.toContain("nulls last");

    const onlyById = sql(`select id from public.messages
       where organization_id = '${GOV_ORG}' and conversation_id = '${CV}' and direction = 'inbound'
       order by id desc limit 1;`).trim();
    expect(onlyById).toBe(MSG_OLD);
  });

  it("drain.ts uses exactly this clause (guards against inline SQL drift)", () => {
    const source = readFileSync(
      resolve(__dirname, "../../lib/agent-engine/edge/crm/drain.ts"),
      "utf-8",
    );
    expect(source).toContain(ORDER_BY);
    expect(source).not.toContain("order by sent_at desc nulls last");
  });
});
