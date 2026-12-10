import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_CONV_UNASSIGNED,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

const READ = "d0d0d0d0-0419-4000-8000-000000000001";
const BODY = "d0d0d0d0-0419-4000-8000-000000000002";
const OTHER = "d0d0d0d0-0419-4000-8000-000000000003";
const CONSUMPTION = "d0d0d0d0-0419-4000-8000-000000000004";

const count = (id: string) => `select count(*) from public.conversation_drafts where id = '${id}';`;

function insert(withToken = false): string {
  return `insert into public.conversation_drafts
    (organization_id, conversation_id, body, source, expires_at${withToken ? ", created_by_api_token_id" : ""})
    values ('${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'sugerido', 'erp', now() + interval '1 hour'${withToken ? ", gen_random_uuid()" : ""})`;
}

function consume(id: string, by: string): string {
  return `update public.conversation_drafts
     set consumed_at = now(), consumed_by_user_id = '${by}'
   where id = '${id}'`;
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.conversation_drafts (id, organization_id, conversation_id, body, source, expires_at) values
      ('${READ}',    '${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'a', 'erp', now() + interval '1 hour'),
      ('${BODY}',   '${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'b', 'erp', now() + interval '1 hour'),
      ('${OTHER}',   '${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'c', 'erp', now() + interval '1 hour'),
      ('${CONSUMPTION}', '${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', 'd', 'erp', now() + interval '1 hour')
      on conflict (id) do nothing;
  `);
});

describe("0419 — conversation_drafts: role per operation", () => {
  it("viewer DOES NOT read the draft", () => {
    expect(countAs(GOV_VIEWER, count(READ))).toBe(0);
  });

  it("POSITIVE CONTROL: agent, manager and admin read", () => {
    expect(countAs(GOV_AGENT_A, count(READ))).toBe(1);
    expect(countAs(GOV_MANAGER, count(READ))).toBe(1);
    expect(countAs(GOV_ADMIN, count(READ))).toBe(1);
  });

  it("viewer DOES NOT create draft", () => {
    expect(writeCountAs(GOV_VIEWER, insert())).toBe(0);
  });

  it("POSITIVE CONTROL: agent creates draft across the session", () => {
    expect(writeCountAs(GOV_AGENT_A, insert())).toBe(1);
  });

  it("agent does NOT forge token origin", () => {
    expect(writeCountAs(GOV_AGENT_A, insert(true))).toBe(0);
  });

  it("agent DOES NOT edit the body without consuming", () => {
    expect(
      writeCountAs(GOV_AGENT_A, `update public.conversation_drafts set body = 'forjado' where id = '${BODY}'`),
    ).toBe(0);
    expect(sql(`select body from public.conversation_drafts where id = '${BODY}';`)).toBe("b");
  });

  it("agent DOES NOT consume on behalf of another agent", () => {
    expect(writeCountAs(GOV_AGENT_A, consume(OTHER, GOV_AGENT_B))).toBe(0);
  });

  it("viewer DOES NOT consume", () => {
    expect(writeCountAs(GOV_VIEWER, consume(CONSUMPTION, GOV_VIEWER))).toBe(0);
  });

  it("POSITIVE CONTROL: agent consumes as himself — and only once", () => {
    expect(writeCountAs(GOV_AGENT_A, `${consume(CONSUMPTION, GOV_AGENT_A)} and consumed_at is null`)).toBe(1);
    expect(writeCountAs(GOV_AGENT_A, consume(CONSUMPTION, GOV_AGENT_A))).toBe(0);
  });

  it("no one deletes through the session — not even admin (without DELETE GRANT)", () => {
    expect(() =>
      writeCountAs(GOV_ADMIN, `delete from public.conversation_drafts where id = '${BODY}'`),
    ).toThrow(/permission denied/);
    expect(sql(count(BODY))).toBe("1");
  });
});
