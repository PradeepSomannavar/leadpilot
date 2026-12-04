import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_CONV_AGENT_B,
  GOV_CONV_UNASSIGNED,
  GOV_LEAD,
  GOV_MANAGER,
  GOV_ORG,
  countAs,
  seedGov,
  sql,
} from "./gov-helpers";

const EVCONVERSATIONB = "e0e0e0e0-0685-4000-8000-000000000001";
const EVCONVERSATIONLIVRE = "e0e0e0e0-0685-4000-8000-000000000002";
const EV_LEAD = "e0e0e0e0-0685-4000-8000-000000000003";
const EVWITHOUTENTIDADE = "e0e0e0e0-0685-4000-8000-000000000004";

const count = (id: string) => `select count(*) from public.event_log where id = '${id}';`;
const mode = (m: string) =>
  sql(`update public.organizations set settings = jsonb_set(coalesce(settings,'{}'), '{visibility_mode}', '"${m}"') where id = '${GOV_ORG}';`);

beforeAll(() => {
  seedGov();
  sql(`
    update public.conversations set assigned_to_user_id = '${GOV_AGENT_B}', assignee_kind = 'user', status = 'claimed'
     where id = '${GOV_CONV_AGENT_B}';
    insert into public.event_log (id, organization_id, event_type, entity_kind, entity_id, payload, status) values
      ('${EVCONVERSATIONB}',     '${GOV_ORG}', 'conversation.transferred', 'conversation', '${GOV_CONV_AGENT_B}',   jsonb_build_object('assigned_to_user_id', '${GOV_AGENT_B}'), 'done'),
      ('${EVCONVERSATIONLIVRE}', '${GOV_ORG}', 'conversation.claimed',     'conversation', '${GOV_CONV_UNASSIGNED}', '{}'::jsonb, 'done'),
      ('${EV_LEAD}',           '${GOV_ORG}', 'lead.stage_changed',       'lead',         '${GOV_LEAD}',            '{}'::jsonb, 'done'),
      ('${EVWITHOUTENTIDADE}',   '${GOV_ORG}', 'conversation.claimed',     'conversation', null,                     '{}'::jsonb, 'done')
      on conflict (id) do nothing;
  `);
});

beforeEach(() => mode("own"));

describe("0685 — conversation event follows conversation visibility", () => {
  it("conversation owner reads her event (positive control)", () => {
    expect(countAs(GOV_AGENT_B, count(EVCONVERSATIONB))).toBe(1);
  });

  it("attendant in own mode does not read event from a colleague's conversation", () => {
    expect(countAs(GOV_AGENT_A, `select count(*) from public.conversations where id = '${GOV_CONV_AGENT_B}';`)).toBe(0);
    expect(countAs(GOV_AGENT_A, count(EVCONVERSATIONB))).toBe(0);
    expect(countAs(GOV_AGENT_A, count(EVCONVERSATIONLIVRE))).toBe(0);
  });

  it("own_and_unassigned: conversation without owner becomes readable again, colleague's does not", () => {
    mode("own_and_unassigned");
    expect(countAs(GOV_AGENT_A, count(EVCONVERSATIONLIVRE))).toBe(1);
    expect(countAs(GOV_AGENT_A, count(EVCONVERSATIONB))).toBe(0);
  });

  it.each([GOV_MANAGER, GOV_ADMIN])("management reads the events of the entire operation (%s)", (who) => {
    expect(countAs(who, count(EVCONVERSATIONB))).toBe(1);
    expect(countAs(who, count(EVCONVERSATIONLIVRE))).toBe(1);
  });

  it("events without solvable conversation follow only belonging to the organization", () => {
    expect(countAs(GOV_AGENT_A, count(EV_LEAD))).toBe(1);
    expect(countAs(GOV_AGENT_A, count(EVWITHOUTENTIDADE))).toBe(1);
  });

  it("Those who are not part of the organization don't read anything", () => {
    const outside = "e0e0e0e0-0685-4000-8000-0000000000ff";
    sql(`insert into auth.users (id, email) values ('${outside}', 'fora-0685@invariant.test') on conflict do nothing;`);
    expect(countAs(outside, count(EV_LEAD))).toBe(0);
    expect(countAs(outside, count(EVCONVERSATIONB))).toBe(0);
  });
});
