import { beforeAll, describe, expect, it } from "vitest";

import { countAs, lastLine, sql } from "./gov-helpers";

const ORG = "b3479000-0000-4000-8000-000000000001";
const OTHER_ORG = "b3479000-0000-4000-8000-000000000002";
const AGENT = "b3479000-1111-4000-8000-000000000001";
const AGENT_B = "b3479000-1111-4000-8000-000000000002";
const MANAGER = "b3479000-1111-4000-8000-000000000003";
const SESSION = "b3479000-2222-4000-8000-000000000001";
const SESSIONOTHER = "b3479000-2222-4000-8000-000000000002";

const CONTACTLIVRE = "b3479000-3333-4000-8000-000000000001";
const CONTACTDOCOLEGA = "b3479000-3333-4000-8000-000000000002";
const CONTACTDEOTHERORG = "b3479000-3333-4000-8000-000000000003";

const CONTACTDECONTROLE = "b3479000-3333-4000-8000-000000000004";


let CONVERSATIONLIVRE = "";
let CONVERSATIONDOCOLEGA = "";
let CONVERSATIONOTHERORG = "";
let CONVERSATIONDECONTROLE = "";

function idOf(scriptOfServiceBegin: string): string {
  const output = sql(`
    set role service_role;
    ${scriptOfServiceBegin};
  `);
  return (JSON.parse(lastLine(output)) as { conversation_id: string }).conversation_id;
}


function assign(userId: string, args: string, conversationId: string): number {
  return countAs(
    userId,
    `select count(*) from public.fn_conversation_assign(
       '${ORG}'::uuid, '${conversationId}'::uuid, ${args})`,
  );
}

function ownerOf(conversationId: string): string {
  return sql(
    `select coalesce(assigned_to_user_id::text, 'NULL') from public.conversations where id = '${conversationId}';`,
  );
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT}', 'assumir3479-a@invariant.test'),
      ('${AGENT_B}', 'assumir3479-b@invariant.test'),
      ('${MANAGER}', 'assumir3479-g@invariant.test')
      on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'assumir-3479', 'Assumir 3479', 'Assumir 3479',
              jsonb_build_object('visibility_mode', 'own')),
             ('${OTHER_ORG}', 'assumir-3479-b', 'Assumir 3479 B', 'Assumir 3479 B',
              jsonb_build_object('visibility_mode', 'own'))
      on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${AGENT}', '${ORG}', 'agent', now()),
             ('${AGENT_B}', '${ORG}', 'agent', now()),
             ('${MANAGER}', '${ORG}', 'manager', now()),
             ('${AGENT}', '${OTHER_ORG}', 'agent', now())
      on conflict do nothing;

    do $s$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'assumir-3479', '\\x00'::bytea),
               ('${SESSIONOTHER}', '${OTHER_ORG}', 'assumir-3479-b', '\\x00'::bytea);
    exception when unique_violation then null; end $s$;

    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${CONTACTLIVRE}', '${ORG}', 'Contato Novo 3479', '+5511999993471'),
             ('${CONTACTDOCOLEGA}', '${ORG}', 'Contato do Colega 3479', '+5511999993472'),
             ('${CONTACTDEOTHERORG}', '${OTHER_ORG}', 'Contato Outra Org 3479', '+5511999993473'),
             ('${CONTACTDECONTROLE}', '${ORG}', 'Contato de Controle 3479', '+5511999993474')
      on conflict do nothing;
  `);

  CONVERSATIONLIVRE = idOf(
    `select public.fn_service_begin('${ORG}'::uuid, '${CONTACTLIVRE}'::uuid, '${SESSION}'::uuid)`,
  );
  CONVERSATIONDOCOLEGA = idOf(
    `select public.fn_service_begin('${ORG}'::uuid, '${CONTACTDOCOLEGA}'::uuid, '${SESSION}'::uuid)`,
  );
  CONVERSATIONOTHERORG = idOf(
    `select public.fn_service_begin('${OTHER_ORG}'::uuid, '${CONTACTDEOTHERORG}'::uuid, '${SESSIONOTHER}'::uuid)`,
  );
  CONVERSATIONDECONTROLE = idOf(
    `select public.fn_service_begin('${ORG}'::uuid, '${CONTACTDECONTROLE}'::uuid, '${SESSION}'::uuid)`,
  );


  sql(`update public.conversations
          set assigned_to_user_id = '${AGENT_B}', assignee_kind = 'user',
              status = 'claimed', assigned_at = now()
        where id = '${CONVERSATIONDOCOLEGA}';`);
});

describe("#3479 — take over unowned conversation in \"Only yours\" mode", () => {
  it("control: the registration conversation is born WITHOUT an owner (part 1 of the cause)", () => {
    expect(ownerOf(CONVERSATIONLIVRE)).toBe("NULL");
    expect(ownerOf(CONVERSATIONOTHERORG)).toBe("NULL");
  });

  it("control: 'Only yours' mode continues to hide the Attendant's unowned conversation", () => {
    expect(countAs(AGENT, `select count(*) from public.conversations where id = '${CONVERSATIONLIVRE}'`)).toBe(0);
  });

  it("⭐ the Attendant TAKES OVER the conversation without an owner, and starts to see it (the red of the issue)", () => {
    expect(assign(AGENT, `'${AGENT}'::uuid, 'claim', null, true`, CONVERSATIONLIVRE)).toBe(1);
    expect(ownerOf(CONVERSATIONLIVRE)).toBe(AGENT);


    expect(countAs(AGENT, `select count(*) from public.conversations where id = '${CONVERSATIONLIVRE}'`)).toBe(1);
  });

  it("the Attendant DOES NOT take over his colleague's conversation (the 0685 guard is still standing)", () => {
    expect(assign(AGENT, `'${AGENT}'::uuid, 'claim', null, true`, CONVERSATIONDOCOLEGA)).toBe(0);
    expect(ownerOf(CONVERSATIONDOCOLEGA)).toBe(AGENT_B);
    expect(countAs(AGENT, `select count(*) from public.conversations where id = '${CONVERSATIONDOCOLEGA}'`)).toBe(0);
  });

  it("the exception does not become a TRANSFER: new third party owner continues to have zero lines", () => {
    expect(ownerOf(CONVERSATIONDECONTROLE)).toBe("NULL");
    expect(assign(AGENT, `'${AGENT_B}'::uuid, 'transfer'`, CONVERSATIONDECONTROLE)).toBe(0);
    expect(ownerOf(CONVERSATIONDECONTROLE)).toBe("NULL");
  });

  it("the exception does not become RELEASE: releasing still requires seeing the conversation", () => {
    expect(assign(AGENT, `null, 'release'`, CONVERSATIONDECONTROLE)).toBe(0);
    expect(assign(AGENT, `null, 'release'`, CONVERSATIONDOCOLEGA)).toBe(0);
    expect(ownerOf(CONVERSATIONDOCOLEGA)).toBe(AGENT_B);
  });

  it("other organization is still out: organization_id filter has not loosened", () => {
    expect(assign(AGENT, `'${AGENT}'::uuid, 'claim', null, true`, CONVERSATIONOTHERORG)).toBe(0);
    expect(ownerOf(CONVERSATIONOTHERORG)).toBe("NULL");
  });

  it("control: the service role (worker, routing) assumes free conversation as before", () => {
    const free = idOf(
      `select public.fn_service_begin('${ORG}'::uuid, '${CONTACTLIVRE}'::uuid, '${SESSION}'::uuid)`,
    );
    sql(`update public.conversations set assigned_to_user_id = null, assignee_kind = null,
                assigned_at = null, status = 'open' where id = '${free}';`);
    expect(ownerOf(free)).toBe("NULL");
    const rows = sql(
      `select count(*) from public.fn_conversation_assign(
         '${ORG}'::uuid, '${free}'::uuid, '${MANAGER}'::uuid, 'claim', null, true);`,
    );
    expect(rows).toBe("1");
    expect(ownerOf(free)).toBe(MANAGER);
  });

  it("the manager assumes the same free conversation (broad role did not regress)", () => {
    const free = idOf(
      `select public.fn_service_begin('${ORG}'::uuid, '${CONTACTLIVRE}'::uuid, '${SESSION}'::uuid)`,
    );
    sql(`update public.conversations set assigned_to_user_id = null, assignee_kind = null,
                assigned_at = null, status = 'open' where id = '${free}';`);
    expect(assign(MANAGER, `'${MANAGER}'::uuid, 'claim', null, true`, free)).toBe(1);
    expect(ownerOf(free)).toBe(MANAGER);
  });
});
