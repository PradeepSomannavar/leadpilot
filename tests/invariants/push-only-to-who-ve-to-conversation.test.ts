import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_CONV_AGENT_B,
  GOV_CONV_UNASSIGNED,
  GOV_MANAGER,
  GOV_ORG,
  GOV_SESSION,
  lastLine,
  seedGov,
  sql,
} from "./gov-helpers";


const REPEALED = "abab0611-1111-4000-8000-000000000001";
const OTHER_ORG = "abab0611-0000-4000-8000-000000000001";
const CONTACT_GROUP_WITHOUT_OWNER = "abab0611-3333-4000-8000-000000000001";
const CONTACT_GROUP_OF = "abab0611-3333-4000-8000-000000000002";
const GROUP_WITHOUT_OWNER = "abab0611-4444-4000-8000-000000000001";
const GROUP_OF = "abab0611-4444-4000-8000-000000000002";

const SUB = {
  a: "https://push.invariant.test/agente-a",
  b: "https://push.invariant.test/agente-b",
  manager: "https://push.invariant.test/manager",
  revogado: "https://push.invariant.test/revogado",
};

function enrollmentsThatSee(org: string, conversation: string): string[] {
  const out = sql(
    `select coalesce(string_agg(endpoint, ',' order by endpoint), '')
       from public.fn_push_inscricoes_que_veem_a_conversa('${org}', '${conversation}');`,
  );
  const row = lastLine(out);
  return row ? row.split(",") : [];
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into auth.users (id, email) values ('${REPEALED}', 'push-revogado@invariant.test') on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at, revoked_at)
      values ('${REPEALED}', '${GOV_ORG}', 'agent', now(), now()) on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${OTHER_ORG}', 'push-outra', 'Push Outra Org', 'Push Outra') on conflict do nothing;
    insert into public.push_subscriptions (organization_id, user_id, endpoint, p256dh, auth) values
      ('${GOV_ORG}', '${GOV_AGENT_A}', '${SUB.a}', 'k', 'a'),
      ('${GOV_ORG}', '${GOV_AGENT_B}', '${SUB.b}', 'k', 'a'),
      ('${GOV_ORG}', '${GOV_MANAGER}', '${SUB.manager}', 'k', 'a'),
      ('${GOV_ORG}', '${REPEALED}', '${SUB.revogado}', 'k', 'a')
    on conflict (endpoint) do nothing;
    insert into public.contacts (id, organization_id, display_name, kind, source) values
      ('${CONTACT_GROUP_WITHOUT_OWNER}', '${GOV_ORG}', 'Push Grupo Sem Dono', 'whatsapp_group', 'whatsapp_group'),
      ('${CONTACT_GROUP_OF}', '${GOV_ORG}', 'Push Grupo do A', 'whatsapp_group', 'whatsapp_group')
    on conflict do nothing;
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, is_group, group_chat_id, assigned_to_user_id)
    values
      ('${GROUP_WITHOUT_OWNER}', '${GOV_ORG}', '${CONTACT_GROUP_WITHOUT_OWNER}', '${GOV_SESSION}', 'open', true, 'push-sem-dono@g.us', null),
      ('${GROUP_OF}', '${GOV_ORG}', '${CONTACT_GROUP_OF}', '${GOV_SESSION}', 'claimed', true, 'push-do-a@g.us', '${GOV_AGENT_A}')
    on conflict do nothing;
  `);
});

describe("received message push: only to those who can see the conversation", () => {
  it("agent B's conversation: B and the manager receive; agent A does not", () => {
    expect(enrollmentsThatSee(GOV_ORG, GOV_CONV_AGENT_B).sort()).toEqual([SUB.b, SUB.manager].sort());
  });

  it("ownerless conversation in own_and_unassigned: the two agents and the manager; bond never revoked", () => {
    expect(enrollmentsThatSee(GOV_ORG, GOV_CONV_UNASSIGNED).sort()).toEqual(
      [SUB.a, SUB.b, SUB.manager].sort(),
    );
  });

  it("conversation requested by another organization: no one", () => {
    expect(enrollmentsThatSee(OTHER_ORG, GOV_CONV_AGENT_B)).toEqual([]);
  });

  it("returns the caller's claims intact", () => {
    const out = sql(`
      begin;
      select set_config('request.jwt.claims', '{"sub":"${GOV_AGENT_A}"}', true);
      select count(*) from public.fn_push_inscricoes_que_veem_a_conversa('${GOV_ORG}', '${GOV_CONV_AGENT_B}');
      select current_setting('request.jwt.claims') || '|' || auth.uid()::text;
    `);
    expect(lastLine(out)).toBe(`{"sub":"${GOV_AGENT_A}"}|${GOV_AGENT_A}`);
  });

  it("only the service role executes", () => {
    const out = sql(`
      select string_agg(r, ',' order by r) from unnest(array['anon','authenticated','service_role']) r
       where has_function_privilege(r, 'public.fn_push_inscricoes_que_veem_a_conversa(uuid, uuid)', 'execute');
    `);
    expect(lastLine(out)).toBe("service_role");
  });

  it("ownerless group in own_and_unassigned: the two agents and the manager", () => {
    expect(enrollmentsThatSee(GOV_ORG, GROUP_WITHOUT_OWNER).sort()).toEqual([SUB.a, SUB.b, SUB.manager].sort());
  });



  it("conversation without owner in 'own': only the manager", () => {
    setModo("own");
    expect(enrollmentsThatSee(GOV_ORG, GOV_CONV_UNASSIGNED)).toEqual([SUB.manager]);
  });

  it("group in 'own': the agent without access does not receive; the owner and manager receive", () => {
    setModo("own");
    expect(enrollmentsThatSee(GOV_ORG, GROUP_WITHOUT_OWNER)).toEqual([SUB.manager]);
    expect(enrollmentsThatSee(GOV_ORG, GROUP_OF).sort()).toEqual([SUB.a, SUB.manager].sort());
  });

  it("another agent's conversation in 'all': all active members; bond never revoked", () => {
    setModo("all");
    expect(enrollmentsThatSee(GOV_ORG, GOV_CONV_AGENT_B).sort()).toEqual([SUB.a, SUB.b, SUB.manager].sort());
  });
});

function setModo(modo: "own" | "all"): void {
  sql(`update public.organizations set settings = coalesce(settings, '{}'::jsonb) || '{"visibility_mode":"${modo}"}'
        where id = '${GOV_ORG}';`);
}
