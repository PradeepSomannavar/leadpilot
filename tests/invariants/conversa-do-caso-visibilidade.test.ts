import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "02810000-0000-4000-8000-000000000001";

const ATTENDANT = "02810000-1111-4000-8000-000000000001";

const ATTENDANT_B = "02810000-1111-4000-8000-000000000002";
const MANAGER = "02810000-1111-4000-8000-000000000003";
const READER = "02810000-1111-4000-8000-000000000004";
const SESSION = "02810000-2222-4000-8000-000000000001";
const CONTACT = "02810000-3333-4000-8000-000000000001";
const CONVERSATION = "02810000-4444-4000-8000-000000000001";
const CASE = "02810000-5555-4000-8000-000000000001";
const SHIFT = "02810000-6666-4000-8000-000000000001";

function member(userId: string): string {
  return `set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);`;
}

function accountMember(userId: string, query: string): number {
  const output = sql(`${member(userId)}\n${query};`).trim();
  const last = output.split("\n").at(-1) ?? "";
  if (!/^\d+$/.test(last)) throw new Error(`saída inesperada do psql: ${output}`);
  return Number(last);
}

const HOWMANY_ROWS_OF_CASE = `select count(*) from public.agent_case_chat_messages
   where organization_id = '${ORG}' and case_id = '${CASE}'`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ATTENDANT}', 'chat-0281-a@invariant.test'),
      ('${ATTENDANT_B}', 'chat-0281-b@invariant.test'),
      ('${MANAGER}',      'chat-0281-gestor@invariant.test'),
      ('${READER}',      'chat-0281-leitor@invariant.test')
      on conflict do nothing;

    -- visibility_mode = 'own' é o modo mais estrito, e é o único em que o
    -- recorte por atendente aparece: em 'all' todo mundo lê, e em
    -- 'own_and_unassigned' (o default) uma conversa SEM dono é visível a todos.
    -- Medir no default seria medir o caso em que a policy não faz diferença.
    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'chat-0281', 'Chat 0281 Invariant', 'Chat 0281',
              '{"visibility_mode":"own"}'::jsonb)
      on conflict (id) do update set settings = excluded.settings;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ATTENDANT}', '${ORG}', 'agent',   now()),
      ('${ATTENDANT_B}', '${ORG}', 'agent',   now()),
      ('${MANAGER}',      '${ORG}', 'manager', now()),
      ('${READER}',      '${ORG}', 'viewer',  now())
      on conflict do nothing;

    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'chat-0281', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;

    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG}', 'Chat 0281 Contato')
      on conflict do nothing;

    -- A conversa tem DONO, e é isso que faz a medição existir.
    insert into public.conversations
        (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open', '${ATTENDANT}')
      on conflict (id) do update set assigned_to_user_id = excluded.assigned_to_user_id;

    insert into public.agent_cases (id, organization_id, conversation_id, title, summary, blocker)
      values ('${CASE}', '${ORG}', '${CONVERSATION}', 'Desconto acima da política',
              'O cliente pede 20%', 'A política permite 10%')
      on conflict do nothing;

    insert into public.agent_case_chat_messages
        (organization_id, case_id, conversation_id, contact_id, turn_id, author_kind, body)
      select '${ORG}', '${CASE}', '${CONVERSATION}', '${CONTACT}', '${SHIFT}', 'human',
             'Por que a IA não resolveu sozinha?'
       where not exists (select 1 from public.agent_case_chat_messages
                          where organization_id = '${ORG}' and turn_id = '${SHIFT}');
  `);
});

describe("0281 — case chat respects conversation visibility", () => {
  it("VACUITY CONTROL: the line exists in the bank", () => {
    const total = sql(HOWMANY_ROWS_OF_CASE + ";").trim().split("\n").at(-1);
    expect(Number(total), "a semente do chat do caso não entrou").toBe(1);
  });

  it("the OWNER of the conversation reads what the team asked (positive control)", () => {
    expect(accountMember(ATTENDANT, HOWMANY_ROWS_OF_CASE)).toBe(1);
  });

  it("the COLLEAGUE who does not see the conversation DOES NOT read the case conversation", () => {
    expect(
      accountMember(ATTENDANT_B, HOWMANY_ROWS_OF_CASE),
      "um atendente leu a deliberação sobre uma conversa que a RLS lhe esconde",
    ).toBe(0);
  });

  it("the MANAGER reads — by design, not by accident", () => {
    expect(accountMember(MANAGER, HOWMANY_ROWS_OF_CASE)).toBe(1);
  });

  it("the READER does not read — the policy requires paper `agent` or above", () => {
    expect(accountMember(READER, HOWMANY_ROWS_OF_CASE)).toBe(0);
  });

  it("none of the four writes to the table — the server writes", () => {
    for (const who of [ATTENDANT, ATTENDANT_B, MANAGER, READER]) {
      let error: string | null = null;
      try {
        sql(`${member(who)}
          insert into public.agent_case_chat_messages
            (organization_id, case_id, conversation_id, contact_id, turn_id, author_kind, body)
          values ('${ORG}', '${CASE}', '${CONVERSATION}', '${CONTACT}', gen_random_uuid(), 'human', 'forjado');`);
      } catch (err) {
        error = `${err instanceof Error ? err.message : String(err)}${
          typeof (err as { stderr?: unknown }).stderr === "string"
            ? (err as { stderr: string }).stderr
            : ""
        }`;
      }
      expect(error, `${who} inseriu na tabela SEM erro — a escrita está exposta`).not.toBeNull();
      expect(error).toContain("permission denied");
    }
  });
});
