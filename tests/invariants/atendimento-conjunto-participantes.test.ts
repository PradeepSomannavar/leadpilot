import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "25420000-0000-4000-8000-000000000001";
const ORG_B = "25420000-0000-4000-8000-000000000002";

const ATTENDANT = "25420000-1111-4000-8000-000000000001";

const ATTENDANT_B = "25420000-1111-4000-8000-000000000002";
const MANAGER = "25420000-1111-4000-8000-000000000003";

const ATTENDANT_B_ORG = "25420000-1111-4000-8000-000000000004";
const SESSIONA = "25420000-2222-4000-8000-000000000001";
const CONTACT = "25420000-3333-4000-8000-000000000001";
const CONVERSATION = "25420000-4444-4000-8000-000000000001";
const MESSAGEA = "25420000-5555-4000-8000-000000000001";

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

const CONVERSATIONS_THAT_SEEN = `select count(*) from public.conversations
   where organization_id = '${ORG}' and id = '${CONVERSATION}'`;
const MESSAGES_THAT_SEEN = `select count(*) from public.messages
   where organization_id = '${ORG}' and id = '${MESSAGEA}'`;
const MY_PARTICIPATION = `select count(*) from public.conversation_participants
   where organization_id = '${ORG}' and user_id = auth.uid()`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ATTENDANT}',     'conjunto-2542-a@invariant.test'),
      ('${ATTENDANT_B}',     'conjunto-2542-b@invariant.test'),
      ('${MANAGER}',          'conjunto-2542-gestor@invariant.test'),
      ('${ATTENDANT_B_ORG}', 'conjunto-2542-b-org@invariant.test')
      on conflict do nothing;

    -- visibility_mode = 'own': o modo mais estrito, e o único em que o recorte
    -- por atendente aparece (ver o cabeçalho).
    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'conjunto-2542-a', 'Conjunto 2542 A', 'Conjunto A',
              '{"visibility_mode":"own"}'::jsonb),
             ('${ORG_B}', 'conjunto-2542-b', 'Conjunto 2542 B', 'Conjunto B',
              '{"visibility_mode":"own"}'::jsonb)
      on conflict (id) do update set settings = excluded.settings;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ATTENDANT}',     '${ORG}', 'agent',   now()),
      ('${ATTENDANT_B}',     '${ORG}', 'agent',   now()),
      ('${MANAGER}',          '${ORG}', 'manager', now()),
      ('${ATTENDANT_B_ORG}', '${ORG_B}', 'agent',   now())
      on conflict do nothing;

    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONA}', '${ORG}', 'conjunto-2542', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;

    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG}', 'Conjunto 2542 Contato')
      on conflict do nothing;

    -- A conversa tem DONO, e é isso que faz a medição existir.
    insert into public.conversations
        (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSIONA}', 'open', '${ATTENDANT}')
      on conflict (id) do update set assigned_to_user_id = excluded.assigned_to_user_id;

    insert into public.messages
        (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, body)
      values ('${MESSAGEA}', '${ORG}', '${CONVERSATION}', '${SESSIONA}', '${CONTACT}',
              'text', 'inbound', 'conjunto 2542 probe')
      on conflict (id) do nothing;

    -- A participação ATIVA do colega: é ela que faz o convidado ver a conversa.
    insert into public.conversation_participants
        (organization_id, conversation_id, user_id, invited_by, joined_at, left_at)
      values ('${ORG}', '${CONVERSATION}', '${ATTENDANT_B}', '${ATTENDANT}', now(), null)
      on conflict (conversation_id, user_id) do update set left_at = null;
  `);
});

describe("0661 — joint service: the guest sees, the owner does not change", () => {
  it("VACUUM CONTROL: conversation and participation exist in the bank", () => {


    const conv = sql(`select count(*) from public.conversations where id = '${CONVERSATION}';`)
      .trim()
      .split("\n")
      .at(-1);
    const part = sql(
      `select count(*) from public.conversation_participants
        where conversation_id = '${CONVERSATION}' and user_id = '${ATTENDANT_B}';`,
    )
      .trim()
      .split("\n")
      .at(-1);
    expect(Number(conv), "a semente da conversa não entrou").toBe(1);
    expect(Number(part), "a semente da participação não entrou").toBe(1);
  });

  it("the OWNER sees the conversation (the positive control that the feature cannot break)", () => {
    expect(accountMember(ATTENDANT, CONVERSATIONS_THAT_SEEN)).toBe(1);
  });

  it("the GUEST sees the conversation — the participant branch of the policy", () => {
    expect(
      accountMember(ATTENDANT_B, CONVERSATIONS_THAT_SEEN),
      "o convidado não vê a conversa para a qual foi convidado",
    ).toBe(1);
  });

  it("the GUEST sees the MESSAGES of the conversation (inherited by the conversations policy)", () => {
    expect(
      accountMember(ATTENDANT_B, MESSAGES_THAT_SEEN),
      "o convidado vê a conversa mas não as mensagens dela",
    ).toBe(1);
  });

  it("the MANAGER sees the conversation — by design, not by accident", () => {


    expect(accountMember(MANAGER, CONVERSATIONS_THAT_SEEN)).toBe(1);
  });

  it("REMOVE the participant takes away access (left_at)", () => {


    sql(`update public.conversation_participants set left_at = now()
          where conversation_id = '${CONVERSATION}' and user_id = '${ATTENDANT_B}';
         select pg_sleep(0);`);
    expect(
      accountMember(ATTENDANT_B, CONVERSATIONS_THAT_SEEN),
      "o acesso sobrevive à remoção do participante",
    ).toBe(0);

    sql(`update public.conversation_participants set left_at = null
          where conversation_id = '${CONVERSATION}' and user_id = '${ATTENDANT_B}';`);
    expect(accountMember(ATTENDANT_B, CONVERSATIONS_THAT_SEEN)).toBe(1);
  });

  it("REVOKED member with active participation stops seeing the conversation", () => {
    sql(`update public.user_organizations set revoked_at = now()
          where user_id = '${ATTENDANT_B}' and organization_id = '${ORG}';`);
    try {
      expect(
        accountMember(ATTENDANT_B, CONVERSATIONS_THAT_SEEN),
        "o membro revogado continua vendo a conversa pela participação",
      ).toBe(0);
    } finally {
      sql(`update public.user_organizations set revoked_at = null
            where user_id = '${ATTENDANT_B}' and organization_id = '${ORG}';`);
    }
    expect(accountMember(ATTENDANT_B, CONVERSATIONS_THAT_SEEN)).toBe(1);
  });

  it("member DEMOTED the viewer does not read their own participation", () => {


    sql(`update public.user_organizations set role = 'viewer'
          where user_id = '${ATTENDANT_B}' and organization_id = '${ORG}';`);
    try {
      expect(
        accountMember(ATTENDANT_B, MY_PARTICIPATION),
        "o viewer lê o vínculo de participação",
      ).toBe(0);
    } finally {
      sql(`update public.user_organizations set role = 'agent'
            where user_id = '${ATTENDANT_B}' and organization_id = '${ORG}';`);
    }
    expect(accountMember(ATTENDANT_B, MY_PARTICIPATION)).toBe(1);
  });

  it("INVITE does not change the OWNER of the conversation (entering is not assuming)", () => {


    const owner = sql(
      `select assigned_to_user_id from public.conversations where id = '${CONVERSATION}';`,
    )
      .trim()
      .split("\n")
      .at(-1);
    expect(owner, "o dono da conversa mudou ao convidar").toBe(ATTENDANT);
  });

  it("GUEST reads OWN participation line", () => {
    expect(accountMember(ATTENDANT_B, MY_PARTICIPATION)).toBe(1);
  });

  it("the OWNER does not read someone else's participation line via RLS (the screen uses the server)", () => {
    expect(accountMember(ATTENDANT, MY_PARTICIPATION)).toBe(0);
  });

  it("the NEIGHBOR organization does not see the conversation or participation", () => {
    expect(accountMember(ATTENDANT_B_ORG, CONVERSATIONS_THAT_SEEN)).toBe(0);
    expect(
      accountMember(ATTENDANT_B_ORG, MY_PARTICIPATION),
      "um membro de outra organização leu o vínculo de participação",
    ).toBe(0);
  });

  it("no member INSERTS into the participants table — the server writes", () => {
    for (const who of [ATTENDANT, ATTENDANT_B, MANAGER]) {
      let error: string | null = null;
      try {
        sql(`${member(who)}
          insert into public.conversation_participants
            (organization_id, conversation_id, user_id, invited_by)
          values ('${ORG}', '${CONVERSATION}', '${who}', '${ATTENDANT}');`);
      } catch (err) {
        error = motivoDoErro(err);
      }
      expect(error, `${who} inseriu na tabela SEM erro — a escrita está exposta`).not.toBeNull();
      expect(error).toContain("permission denied");
    }
  });
});
