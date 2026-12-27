import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "c2390000-0000-4000-8000-000000000001";
const ORG_2 = "c2390000-0000-4000-8000-000000000002";
const AGENT = "c2390000-1111-4000-8000-000000000001";
const AGENT_B = "c2390000-1111-4000-8000-000000000002";
const MANAGER = "c2390000-1111-4000-8000-000000000003";
const MANAGER_2 = "c2390000-1111-4000-8000-000000000004";
const S_1 = "c2390000-2222-4000-8000-000000000001";
const S_2 = "c2390000-2222-4000-8000-000000000002";
const S_ORG_2 = "c2390000-2222-4000-8000-000000000003";
const CT_1 = "c2390000-3333-4000-8000-000000000001";
const CT_2 = "c2390000-3333-4000-8000-000000000002";
const CT_3 = "c2390000-3333-4000-8000-000000000003";
const CT_4 = "c2390000-3333-4000-8000-000000000004";
const CT_ORG_2 = "c2390000-3333-4000-8000-000000000005";
const CV_1 = "c2390000-4444-4000-8000-000000000001";
const CV_2 = "c2390000-4444-4000-8000-000000000002";
const CV_3 = "c2390000-4444-4000-8000-000000000003";
const CV_OLD = "c2390000-4444-4000-8000-000000000004";
const CV_ORG_2 = "c2390000-4444-4000-8000-000000000005";

const FROM = "2026-07-01T00:00:00+00";
const TO = "2026-07-31T00:00:00+00";
const IN = "2026-07-10T12:00:00+00";
const OLD = "2026-05-01T12:00:00+00";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT}', 'r2390-agent-a@invariant.test'),
      ('${AGENT_B}', 'r2390-agent-b@invariant.test'),
      ('${MANAGER}', 'r2390-manager@invariant.test'),
      ('${MANAGER_2}', 'r2390-manager-2@invariant.test')
    on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}',   'r2390-canal',   'R2390 Canal Org',   'R2390 Canal'),
      ('${ORG_2}', 'r2390-canal-2', 'R2390 Canal Org 2', 'R2390 Canal 2')
    on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT}',   '${ORG}',   'agent',   now()),
      ('${AGENT_B}',   '${ORG}',   'agent',   now()),
      ('${MANAGER}',   '${ORG}',   'manager', now()),
      ('${MANAGER_2}', '${ORG_2}', 'manager', now())
    on conflict do nothing;

    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, display_name, archived_at) values
      ('${S_1}',     '${ORG}',   'r2390-s1',     '\\x00'::bytea, 'Numero Um',   null),
      ('${S_2}',     '${ORG}',   'r2390-s2',     '\\x00'::bytea, 'Numero Dois', '${IN}'),
      ('${S_ORG_2}', '${ORG_2}', 'r2390-s-org2', '\\x00'::bytea, 'Outra Org',   null);

    insert into public.contacts (id, organization_id, display_name) values
      ('${CT_1}', '${ORG}', 'R2390 Contato 1'),
      ('${CT_2}', '${ORG}', 'R2390 Contato 2'),
      ('${CT_3}', '${ORG}', 'R2390 Contato 3'),
      ('${CT_4}', '${ORG}', 'R2390 Contato 4'),
      ('${CT_ORG_2}', '${ORG_2}', 'R2390 Contato Org 2');

    -- S1: CV1 (agente A, IA responde antes do humano — a IA NÃO conta) e CV2
    -- (agente B). CV_OLD: atribuída fora da janela, não conta.
    -- S2 (arquivado): CV3, só a IA respondeu ⇒ vazamento, fora da média.
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at, assignee_kind) values
      ('${CV_1}',     '${ORG}',   '${CT_1}',     '${S_1}',     'claimed', '${AGENT}',   '${IN}',  'user'),
      ('${CV_2}',     '${ORG}',   '${CT_2}',     '${S_1}',     'claimed', '${AGENT_B}',   '${IN}',  'user'),
      ('${CV_3}',     '${ORG}',   '${CT_3}',     '${S_2}',     'claimed', '${AGENT}',   '${IN}',  'user'),
      ('${CV_OLD}',  '${ORG}',   '${CT_4}',     '${S_1}',     'claimed', '${AGENT}',   '${OLD}', 'user'),
      ('${CV_ORG_2}', '${ORG_2}', '${CT_ORG_2}', '${S_ORG_2}', 'claimed', '${MANAGER_2}', '${IN}',  'user');

    insert into public.messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, sent_via, sent_by_user_id, sent_at) values
      ('${ORG}', '${CV_1}', '${S_1}', '${CT_1}', 'text', 'inbound',  'crm',  null,         '${IN}'),
      ('${ORG}', '${CV_1}', '${S_1}', '${CT_1}', 'text', 'outbound', 'ai',   null,         '2026-07-10T12:00:10+00'),
      ('${ORG}', '${CV_1}', '${S_1}', '${CT_1}', 'text', 'outbound', 'user', '${AGENT}', '2026-07-10T12:01:00+00'),
      ('${ORG}', '${CV_2}', '${S_1}', '${CT_2}', 'text', 'inbound',  'crm',  null,         '${IN}'),
      ('${ORG}', '${CV_2}', '${S_1}', '${CT_2}', 'text', 'outbound', 'user', '${AGENT_B}', '2026-07-10T12:02:00+00'),
      ('${ORG}', '${CV_3}', '${S_2}', '${CT_3}', 'text', 'inbound',  'crm',  null,         '${IN}'),
      ('${ORG}', '${CV_3}', '${S_2}', '${CT_3}', 'text', 'outbound', 'ai',   null,         '2026-07-10T12:00:05+00'),
      ('${ORG_2}', '${CV_ORG_2}', '${S_ORG_2}', '${CT_ORG_2}', 'text', 'inbound',  'crm',  null,           '${IN}'),
      ('${ORG_2}', '${CV_ORG_2}', '${S_ORG_2}', '${CT_ORG_2}', 'text', 'outbound', 'user', '${MANAGER_2}', '2026-07-10T12:00:20+00');
  `);
});

function role(actorId: string): string {
  return `set role authenticated;
    do $c$ begin perform set_config('request.jwt.claims', '{"sub":"${actorId}"}', false); end $c$;`;
}

type Row = {
  channel_session_id: string;
  channel_name: string | null;
  is_archived: boolean;
  conversations_handled: number;
  avg_first_response_seconds: number | null;
  sem_resposta: number;
};


function channels(actorId: string, org: string, owner?: string): Row[] {
  const p_owner = owner ? `'${owner}'::uuid` : "null";
  const out = sql(`
    ${role(actorId)}
    select 'ROW:' || (public.fn_channel_metrics('${org}', '${FROM}', '${TO}', ${p_owner}) -> 'channels')::text;
  `);
  const json = out.split("\n").pop()!.replace(/^ROW:/, "");
  return JSON.parse(json) as Row[];
}

function summary(rows: Row[]) {
  return rows.map((l) => ({
    id: l.channel_session_id,
    nome: l.channel_name,
    arquivado: l.is_archived,
    conversas: l.conversations_handled,
    media: l.avg_first_response_seconds == null ? null : Math.round(l.avg_first_response_seconds),
    sem: l.sem_resposta,
  }));
}

describe("fn_channel_metrics — sister ruler, on the real bank", () => {
  it("manager sees the organization: S1 = 2 conversations, average 90s; S2 archived = 1 conversation, leak 1, zero average", () => {
    expect(summary(channels(MANAGER, ORG))).toEqual([
      { id: S_1, nome: "Numero Um", arquivado: false, conversas: 2, media: 90, sem: 0 },
      { id: S_2, nome: "Numero Dois", arquivado: true, conversas: 1, media: null, sem: 1 },
    ]);
  });

  it("the sum per channel matches the sum per sister attendant (nothing swallowed)", () => {
    const byChannel = channels(MANAGER, ORG).reduce((s, l) => s + l.conversations_handled, 0);
    const out = sql(`
      ${role(MANAGER)}
      select 'ROW:' || coalesce(sum((a->>'conversations_handled')::int), 0)
      from jsonb_array_elements(
        public.fn_attendant_metrics('${ORG}', '${FROM}', '${TO}', null) -> 'attendants'
      ) a;
    `);
    expect(Number(out.split("\n").pop()!.replace(/^ROW:/, ""))).toBe(byChannel);
    expect(byChannel).toBe(3);
  });

  it("agent only sees OWN conversations, grouped by channel (RLS scopes this)", () => {
    expect(summary(channels(AGENT, ORG))).toEqual([
      { id: S_1, nome: "Numero Um", arquivado: false, conversas: 1, media: 60, sem: 0 },
      { id: S_2, nome: "Numero Dois", arquivado: true, conversas: 1, media: null, sem: 1 },
    ]);
  });

  it("p_owner cuts by attendant", () => {
    expect(summary(channels(MANAGER, ORG, AGENT_B))).toEqual([
      { id: S_1, nome: "Numero Um", arquivado: false, conversas: 1, media: 120, sem: 0 },
    ]);
  });

  it("p_org from ANOTHER organization returns [] — both ways", () => {
    expect(channels(MANAGER_2, ORG)).toEqual([]);
    expect(channels(MANAGER, ORG_2)).toEqual([]);

    expect(summary(channels(MANAGER_2, ORG_2))).toEqual([
      { id: S_ORG_2, nome: "Outra Org", arquivado: false, conversas: 1, media: 20, sem: 0 },
    ]);
  });

  it("anon does NOT perform the function; authenticated executes", () => {
    const out = sql(`
      select has_function_privilege('anon', 'public.fn_channel_metrics(uuid,timestamptz,timestamptz,uuid)', 'execute')
        || '|' ||
        has_function_privilege('authenticated', 'public.fn_channel_metrics(uuid,timestamptz,timestamptz,uuid)', 'execute');
    `);
    expect(out.split("\n").pop()).toBe("false|true");
  });
});
