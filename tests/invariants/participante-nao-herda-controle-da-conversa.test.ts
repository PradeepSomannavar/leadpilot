import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "2542abcd-0000-4000-8000-000000000001";
const ORG_B = "2542abcd-0000-4000-8000-000000000002";
const OWNER = "2542abcd-1111-4000-8000-000000000001";
const CONVIDADA = "2542abcd-1111-4000-8000-000000000002";
const VIEWER = "2542abcd-1111-4000-8000-000000000003";
const NEIGHBOR = "2542abcd-1111-4000-8000-000000000004";
const WITHOUTCONVITE = "2542abcd-1111-4000-8000-000000000005";
const MANAGER = "2542abcd-1111-4000-8000-000000000006";
const SESSIONA = "2542abcd-2222-4000-8000-000000000001";
const SESSIONB = "2542abcd-2222-4000-8000-000000000002";
const CONTACT = "2542abcd-3333-4000-8000-000000000001";
const CONTACT_B = "2542abcd-3333-4000-8000-000000000002";
const CONVERSATIONLocal = "2542abcd-4444-4000-8000-000000000001";
const CONVERSATION_B = "2542abcd-4444-4000-8000-000000000002";
const MESSAGEA = "2542abcd-5555-4000-8000-000000000001";
const RESPONSE = "2542abcd-5555-4000-8000-000000000002";

const CONVERSATION = `select count(*) from public.conversations
  where organization_id = '${ORG}' and id = '${CONVERSATIONLocal}'`;
const MESSAGE = `select count(*) from public.messages
  where organization_id = '${ORG}' and id = '${MESSAGEA}'`;
const PARTICIPATION = `select count(*) from public.conversation_participants
  where organization_id = '${ORG}' and conversation_id = '${CONVERSATIONLocal}'
    and user_id = '${CONVIDADA}'`;

function as(who: string): string {
  return `set local role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${who}"}', true);`;
}


function number(output: string): number {
  const rows = output.split("\n").filter((row) => row.startsWith("SONDA="));
  if (rows.length !== 1 || !/^SONDA=\d+$/.test(rows[0] ?? "")) {
    throw new Error(`sonda sem resultado numérico único: ${output}`);
  }
  return Number(rows[0]!.slice("SONDA=".length));
}

function count(who: string, query: string, preparar = ""): number {
  return number(sql(`begin;
    ${preparar}
    ${as(who)}
    select 'SONDA=' || (${query})::text;
    rollback;`));
}


function affect(who: string, command: string, preparar = ""): number {
  try {
    return number(sql(`begin;
      ${preparar}
      ${as(who)}
      with afetadas as (${command} returning id)
      select 'SONDA=' || count(*)::text from afetadas;
      rollback;`));
  } catch (err) {
    const reason = motivoDoErro(err);

    if (!/permission denied|row-level security/i.test(reason)) throw err;
    return 0;
  }
}

const REOPEN_PARTICIPATION = `insert into public.conversation_participants
  (organization_id, conversation_id, user_id, invited_by, joined_at, left_at)
  values ('${ORG}', '${CONVERSATIONLocal}', '${CONVIDADA}', '${OWNER}', now(), null)
  on conflict (conversation_id, user_id) do update set left_at = null`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${OWNER}', 'controle-conjunto-dono@invariant.test'),
      ('${CONVIDADA}', 'controle-conjunto-convidada@invariant.test'),
      ('${VIEWER}', 'controle-conjunto-viewer@invariant.test'),
      ('${NEIGHBOR}', 'controle-conjunto-vizinho@invariant.test'),
      ('${WITHOUTCONVITE}', 'controle-conjunto-sem-convite@invariant.test'),
      ('${MANAGER}', 'controle-conjunto-gestor@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'controle-conjunto-a', 'Controle Conjunto A', 'Conjunto A',
              '{"visibility_mode":"own"}'::jsonb),
             ('${ORG_B}', 'controle-conjunto-b', 'Controle Conjunto B', 'Conjunto B',
              '{"visibility_mode":"own"}'::jsonb)
      on conflict (id) do update set settings = excluded.settings;

    insert into public.user_organizations
      (user_id, organization_id, role, accepted_at, revoked_at) values
      ('${OWNER}', '${ORG}', 'agent', now(), null),
      ('${CONVIDADA}', '${ORG}', 'agent', now(), null),
      ('${VIEWER}', '${ORG}', 'viewer', now(), null),
      ('${WITHOUTCONVITE}', '${ORG}', 'agent', now(), null),
      ('${MANAGER}', '${ORG}', 'manager', now(), null),
      ('${NEIGHBOR}', '${ORG_B}', 'agent', now(), null)
      on conflict (user_id, organization_id) do update
        set role = excluded.role, accepted_at = excluded.accepted_at, revoked_at = null;

    -- Arbiter explícito: a outra unique de channel_sessions é DEFERRABLE.
    insert into public.channel_sessions
      (id, organization_id, waha_session_name, webhook_secret_encrypted) values
      ('${SESSIONA}', '${ORG}', 'controle-conjunto-a', '\\x00'::bytea),
      ('${SESSIONB}', '${ORG_B}', 'controle-conjunto-b', '\\x00'::bytea)
      on conflict (id) do nothing;

    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACT}', '${ORG}', 'Contato Sintético A'),
      ('${CONTACT_B}', '${ORG_B}', 'Contato Sintético B')
      on conflict (id) do nothing;

    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status,
       assigned_to_user_id, assignee_kind) values
      ('${CONVERSATIONLocal}', '${ORG}', '${CONTACT}', '${SESSIONA}', 'open', '${OWNER}', 'user'),
      ('${CONVERSATION_B}', '${ORG_B}', '${CONTACT_B}', '${SESSIONB}', 'open', '${NEIGHBOR}', 'user')
      on conflict (id) do update
        set status = 'open', assigned_to_user_id = excluded.assigned_to_user_id,
            assignee_kind = 'user';

    insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, body) values
      ('${MESSAGEA}', '${ORG}', '${CONVERSATIONLocal}', '${SESSIONA}', '${CONTACT}',
       'text', 'inbound', 'Mensagem sintética de controle')
      on conflict (id) do nothing;

    ${REOPEN_PARTICIPATION};
  `);
});

describe("participation does not inherit control of the conversation", () => {
  it("CONTROL: conversation, message and bond exist, and the owner reads the conversation", () => {
    expect(number(sql(`select 'SONDA=' || (${CONVERSATION})::text;`))).toBe(1);
    expect(number(sql(`select 'SONDA=' || (${MESSAGE})::text;`))).toBe(1);
    expect(number(sql(`select 'SONDA=' || (${PARTICIPATION})::text;`))).toBe(1);
    expect(count(OWNER, CONVERSATION)).toBe(1);
  });

  it("before the invitation, the attendant does not read the conversation or the message", () => {
    const withoutBond = `delete from public.conversation_participants
      where organization_id = '${ORG}' and conversation_id = '${CONVERSATIONLocal}'
        and user_id = '${CONVIDADA}';`;
    expect(count(CONVIDADA, CONVERSATION, withoutBond)).toBe(0);
    expect(count(CONVIDADA, MESSAGE, withoutBond)).toBe(0);
  });

  it("the active invitation releases the conversation and the message, but not the uninvited colleague", () => {
    expect(count(CONVIDADA, CONVERSATION)).toBe(1);
    expect(count(CONVIDADA, MESSAGE)).toBe(1);
    expect(count(WITHOUTCONVITE, CONVERSATION)).toBe(0);
    expect(count(WITHOUTCONVITE, MESSAGE)).toBe(0);
  });

  it("the guest can persist a response under her JWT, without sending it to the channel", () => {
    expect(affect(CONVIDADA, `insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_by_user_id)
      values ('${RESPONSE}', '${ORG}', '${CONVERSATIONLocal}', '${SESSIONA}', '${CONTACT}',
              'text', 'outbound', 'queued', 'Resposta sintética', 'user', '${CONVIDADA}')`))
      .toBe(1);
  });

  it("the guest does not edit the body of someone else’s message", () => {
    const edit = `update public.messages set body = 'Texto alterado pela convidada'
      where organization_id = '${ORG}' and id = '${MESSAGEA}'`;
    expect(affect(CONVIDADA, edit)).toBe(0);

    const speechOfOwner = `update public.messages set direction = 'outbound',
      sent_via = 'user', sent_by_user_id = '${OWNER}'
      where organization_id = '${ORG}' and id = '${MESSAGEA}';`;
    expect(affect(CONVIDADA, edit, speechOfOwner)).toBe(0);
  });

  it("the guest does not delete someone else’s message that she started to read", () => {
    expect(affect(CONVIDADA, `delete from public.messages
      where organization_id = '${ORG}' and id = '${MESSAGEA}'`)).toBe(0);
    expect(count(CONVIDADA, MESSAGE)).toBe(1);
  });

  it("the guest edits her own answer, but does not get hard delete", () => {
    const responsePersistida = `insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_by_user_id)
      values ('${RESPONSE}', '${ORG}', '${CONVERSATIONLocal}', '${SESSIONA}', '${CONTACT}',
              'text', 'outbound', 'queued', 'Resposta sintética', 'user', '${CONVIDADA}');`;
    expect(affect(CONVIDADA, `update public.messages set body = 'Minha resposta revisada'
      where organization_id = '${ORG}' and id = '${RESPONSE}'`, responsePersistida)).toBe(1);
    expect(affect(CONVIDADA, `delete from public.messages
      where organization_id = '${ORG}' and id = '${RESPONSE}'`, responsePersistida)).toBe(0);
  });

  it("Marking the contact as personal only removes the access granted by the invitation", () => {
    const markPersonal = `update public.contacts set is_personal = true
      where organization_id = '${ORG}' and id = '${CONTACT}';`;
    expect(count(CONVIDADA, CONVERSATION, markPersonal)).toBe(0);
    expect(count(CONVIDADA, MESSAGE, markPersonal)).toBe(0);

    expect(count(OWNER, CONVERSATION, markPersonal)).toBe(1);
  });

  it("the guest does not change the owner by direct UPDATE", () => {
    expect(affect(CONVIDADA, `update public.conversations
      set assigned_to_user_id = '${CONVIDADA}'
      where organization_id = '${ORG}' and id = '${CONVERSATIONLocal}'`)).toBe(0);
  });

  it("the guest does not close the conversation via direct UPDATE", () => {
    expect(affect(CONVIDADA, `update public.conversations set status = 'closed'
      where organization_id = '${ORG}' and id = '${CONVERSATIONLocal}'`)).toBe(0);
  });

  it("the guest does not delete the conversation by direct DELETE", () => {
    expect(affect(CONVIDADA, `delete from public.conversations
      where organization_id = '${ORG}' and id = '${CONVERSATIONLocal}'`)).toBe(0);
    expect(count(CONVIDADA, CONVERSATION)).toBe(1);
  });

  it("CONTROL: the owner and manager preserve the writing they already had", () => {
    for (const who of [OWNER, MANAGER]) {
      expect(affect(who, `update public.conversations set status = 'closed'
        where organization_id = '${ORG}' and id = '${CONVERSATIONLocal}'`)).toBe(1);
    }
  });

  it("viewer preserves the usual reading, but does not write the server-only table", () => {
    expect(count(VIEWER, CONVERSATION)).toBe(1);
    expect(count(VIEWER, MESSAGE)).toBe(1);
    expect(count(VIEWER, PARTICIPATION)).toBe(0);
    expect(affect(VIEWER, `insert into public.conversation_participants
      (organization_id, conversation_id, user_id, invited_by)
      values ('${ORG}', '${CONVERSATIONLocal}', '${VIEWER}', '${OWNER}')`)).toBe(0);
  });

  it("member revocation removes reading even with active participation", () => {
    const revoke = `update public.user_organizations set revoked_at = now()
      where organization_id = '${ORG}' and user_id = '${CONVIDADA}';`;
    expect(count(CONVIDADA, CONVERSATION, revoke)).toBe(0);
    expect(count(CONVIDADA, MESSAGE, revoke)).toBe(0);
    expect(count(CONVIDADA, PARTICIPATION, revoke)).toBe(0);
    expect(count(CONVIDADA, CONVERSATION)).toBe(1);
  });

  it("leaving removes access; re-entering twice restores without duplicating the link", () => {
    const leave = `update public.conversation_participants set left_at = now()
      where organization_id = '${ORG}' and conversation_id = '${CONVERSATIONLocal}'
        and user_id = '${CONVIDADA}';`;
    expect(count(CONVIDADA, CONVERSATION, leave)).toBe(0);
    expect(count(CONVIDADA, MESSAGE, leave)).toBe(0);
    const reentrar = `${leave}\n${REOPEN_PARTICIPATION};\n${REOPEN_PARTICIPATION};`;
    expect(count(CONVIDADA, CONVERSATION, reentrar)).toBe(1);
    expect(count(CONVIDADA, PARTICIPATION, reentrar)).toBe(1);
  });

  it("a link forged by the server does not cross organizations, in both directions", () => {
    const bondOfOut = `insert into public.conversation_participants
      (organization_id, conversation_id, user_id, invited_by)
      values ('${ORG}', '${CONVERSATIONLocal}', '${NEIGHBOR}', '${OWNER}');`;
    expect(count(NEIGHBOR, CONVERSATION, bondOfOut)).toBe(0);
    expect(count(NEIGHBOR, MESSAGE, bondOfOut)).toBe(0);
    const bondInNeighbor = `insert into public.conversation_participants
      (organization_id, conversation_id, user_id, invited_by)
      values ('${ORG_B}', '${CONVERSATION_B}', '${CONVIDADA}', '${NEIGHBOR}');`;
    expect(count(CONVIDADA, `select count(*) from public.conversations
      where organization_id = '${ORG_B}' and id = '${CONVERSATION_B}'`, bondInNeighbor))
      .toBe(0);
    expect(count(CONVIDADA, `select count(*) from public.conversation_participants
      where organization_id = '${ORG_B}' and conversation_id = '${CONVERSATION_B}'`, bondInNeighbor))
      .toBe(0);
  });
});
