import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "c2514000-0000-4000-8000-000000000001";
const ORG_VOLUME = "c2514000-0000-4000-8000-000000000002";
const AGENT = "c2514111-0000-4000-8000-000000000001";
const MANAGER = "c2514111-0000-4000-8000-000000000002";
const OTHER = "c2514111-0000-4000-8000-000000000003";
const SESSION = "c2514222-0000-4000-8000-000000000001";
const SESSION_VOLUME = "c2514222-0000-4000-8000-000000000002";


const CV_INSIDE = "c2514555-0000-4000-8000-000000000001";
const CV_OUT_RESP = "c2514555-0000-4000-8000-000000000002";
const CVDENTROWITHOUTMSG = "c2514555-0000-4000-8000-000000000003";
const CVFORAWITHOUTMSG = "c2514555-0000-4000-8000-000000000004";
const CV_BOT = "c2514555-0000-4000-8000-000000000005";
const CV_OUT_BOT = "c2514555-0000-4000-8000-000000000006";
const CV_AFTER = "c2514555-0000-4000-8000-000000000007";
const CVOTHERAGENTE = "c2514555-0000-4000-8000-000000000008";

const CT = (n: number) => `('c2514444-0000-4000-8000-00000000000${n}')::uuid`;

const OF = "2026-07-01T00:00:00+00";
const UNTIL = "2026-07-31T00:00:00+00";
const OF_SHORT = "2026-07-15";
const UNTIL_SHORT = "2026-07-16T00:00:00+00";


const VOLUME = 600;
const VOLUME_OF = "2026-06-01T00:00:00+00";
const VOLUME_UNTIL = "2026-08-30T00:00:00+00";
const VOLUME_OF_SHORT = "2026-07-20T00:00:00+00";
const VOLUME_UNTIL_SHORT = "2026-07-21T00:00:00+00";

const REF_ATTENDANTS = `
create or replace function public.ref_fn_attendant_metrics(
  p_org uuid, p_from timestamptz, p_to timestamptz, p_owner uuid default null
) returns jsonb
language sql stable
set search_path = public
as $ref$
  with
  lead_agg as (
    select
      owner_user_id as user_id,
      count(*) filter (where status = 'won')  as won,
      count(*) filter (
        where status = 'lost'
          and coalesce(lost_reason, '') <> 'moved_to_another_pipeline'
      ) as lost
    from public.crm_leads
    where organization_id = p_org
      and status in ('won', 'lost')
      and closed_at >= p_from and closed_at < p_to
      and owner_user_id is not null
      and (p_owner is null or owner_user_id = p_owner)
    group by owner_user_id
  ),
  conv_agg as (
    select
      assigned_to_user_id as user_id,
      count(*) as conversations_handled
    from public.conversations
    where organization_id = p_org
      and assigned_to_user_id is not null
      and assigned_at >= p_from and assigned_at < p_to
      and (p_owner is null or assigned_to_user_id = p_owner)
    group by assigned_to_user_id
  ),
  voice_agg as (
    select
      owner_user_id as user_id,
      count(*) as calls_answered,
      coalesce(sum(duration_ms), 0)::bigint as call_ms
    from public.voice_calls
    where organization_id = p_org
      and owner_user_id is not null
      and answered_at is not null
      and answered_at >= p_from and answered_at < p_to
      and (p_owner is null or owner_user_id = p_owner)
    group by owner_user_id
  ),
  ttfr as (
    select
      c.assigned_to_user_id as user_id,
      avg(extract(epoch from (fr.first_human_out - fr.first_in))) as avg_first_response_seconds
    from public.conversations c
    cross join lateral (
      select
        min(m.sent_at) filter (where m.direction = 'inbound') as first_in,
        min(m.sent_at) filter (
          where m.direction = 'outbound' and m.sent_by_user_id is not null
        ) as first_human_out
      from public.messages m
      where m.conversation_id = c.id
    ) fr
    where c.organization_id = p_org
      and c.assigned_to_user_id is not null
      and (p_owner is null or c.assigned_to_user_id = p_owner)
      and fr.first_in is not null
      and fr.first_human_out is not null
      and fr.first_human_out > fr.first_in
      and fr.first_human_out >= p_from and fr.first_human_out < p_to
    group by c.assigned_to_user_id
  ),
  attendant_ids as (
    select user_id from lead_agg
    union select user_id from conv_agg
    union select user_id from ttfr
    union select user_id from voice_agg
  )
  select jsonb_build_object(
    'attendants', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'user_id', a.user_id,
          'won', coalesce(la.won, 0),
          'lost', coalesce(la.lost, 0),
          'conversations_handled', coalesce(ca.conversations_handled, 0),
          'avg_first_response_seconds', tf.avg_first_response_seconds,
          'calls_answered', coalesce(va.calls_answered, 0),
          'call_seconds', (coalesce(va.call_ms, 0) / 1000)::bigint
        ) order by coalesce(la.won, 0) desc, a.user_id
      )
      from attendant_ids a
      left join lead_agg la on la.user_id = a.user_id
      left join conv_agg ca on ca.user_id = a.user_id
      left join ttfr tf on tf.user_id = a.user_id
      left join voice_agg va on va.user_id = a.user_id
    ), '[]'::jsonb)
  );
$ref$;
`;

const REF_CHANNELS = `
create or replace function public.ref_fn_channel_metrics(
  p_org uuid, p_from timestamptz, p_to timestamptz, p_owner uuid default null
) returns jsonb
language sql stable
set search_path = public
as $ref$
  with
  conversas as (
    select
      c.channel_session_id as channel_session_id,
      c.channel as channel,
      c.assigned_at as assigned_at,
      fr.first_in,
      fr.first_human_out
    from public.conversations c
    cross join lateral (
      select
        min(m.sent_at) filter (where m.direction = 'inbound') as first_in,
        min(m.sent_at) filter (
          where m.direction = 'outbound' and m.sent_by_user_id is not null
        ) as first_human_out
      from public.messages m
      where m.conversation_id = c.id
    ) fr
    where c.organization_id = p_org
      and c.channel_session_id is not null
      and c.assigned_to_user_id is not null
      and (p_owner is null or c.assigned_to_user_id = p_owner)
  ),
  canais as (
    select
      c.channel_session_id,
      max(c.channel) as channel,
      count(*) filter (
        where c.assigned_at >= p_from and c.assigned_at < p_to
      ) as conversations_handled,
      count(*) filter (
        where c.assigned_at >= p_from and c.assigned_at < p_to
          and c.first_human_out is null
      ) as sem_resposta,
      avg(extract(epoch from (c.first_human_out - c.first_in))) filter (
        where c.first_in is not null
          and c.first_human_out is not null
          and c.first_human_out > c.first_in
          and c.first_human_out >= p_from and c.first_human_out < p_to
      ) as avg_first_response_seconds
    from conversas c
    group by c.channel_session_id
  )
  select jsonb_build_object(
    'channels', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'channel_session_id', k.channel_session_id,
          'channel_name', coalesce(cs.phone_number, cs.display_name, cs.waha_session_name),
          'channel', k.channel,
          'is_archived', (cs.archived_at is not null),
          'conversations_handled', k.conversations_handled,
          'avg_first_response_seconds', k.avg_first_response_seconds,
          'sem_resposta', k.sem_resposta
        ) order by k.conversations_handled desc, k.channel_session_id
      )
      from canais k
      left join public.channel_sessions cs on cs.id = k.channel_session_id
      where k.conversations_handled > 0
         or k.sem_resposta > 0
         or k.avg_first_response_seconds is not null
    ), '[]'::jsonb)
  );
$ref$;
`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT}',   'r2514-agent@invariant.test'),
      ('${MANAGER}', 'r2514-manager@invariant.test'),
      ('${OTHER}',   'r2514-outro@invariant.test')
    on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}',         'r2514-borda',   'R2514 Bordas Org',   'R2514 Bordas'),
      ('${ORG_VOLUME}',  'r2514-volume',  'R2514 Volume Org',   'R2514 Volume')
    on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT}',   '${ORG}', 'agent',   now()),
      ('${MANAGER}', '${ORG}', 'manager', now()),
      ('${OTHER}',   '${ORG}', 'agent',   now()),
      ('${MANAGER}', '${ORG_VOLUME}', 'manager', now()),
      ('${AGENT}',   '${ORG_VOLUME}', 'agent',   now())
    on conflict do nothing;

    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, display_name) values
      ('${SESSION}',        '${ORG}',        'r2514-s1', '\\x00'::bytea, 'Numero 2514'),
      ('${SESSION_VOLUME}', '${ORG_VOLUME}', 'r2514-s2', '\\x00'::bytea, 'Volume 2514');

    -- Casos de borda: um por razão de o recorte poder (ou não) cortar.
    insert into public.contacts (id, organization_id, display_name) values
      ${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `(${CT(n)}, '${ORG}', 'R2514 Contato ${n}')`).join(",\n      ")};

    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at, assignee_kind)
    values
      -- dentro da janela, respondida dentro: contagem E média
      ('${CV_INSIDE}',        '${ORG}', ${CT(1)}, '${SESSION}', 'claimed', '${AGENT}',   '${OF_SHORT}T10:00:00+00', 'user'),
      -- atribuída ANTES da janela, 1ª resposta humana DENTRO: SÓ a média.
      -- É a linha que um recorte só por assigned_at perderia.
      ('${CV_OUT_RESP}',     '${ORG}', ${CT(2)}, '${SESSION}', 'claimed', '${AGENT}',   '2026-06-20T10:00:00+00', 'user'),
      -- dentro da janela e sem mensagem nenhuma: contagem E vazamento, lateral nulo
      ('${CVDENTROWITHOUTMSG}','${ORG}', ${CT(3)}, '${SESSION}', 'claimed', '${AGENT}',   '${OF_SHORT}T11:00:00+00', 'user'),
      -- fora da janela e sem mensagem nenhuma: não soma nada — era peso morto
      ('${CVFORAWITHOUTMSG}',  '${ORG}', ${CT(4)}, '${SESSION}', 'claimed', '${AGENT}',   '2026-05-01T10:00:00+00', 'user'),
      -- dentro, só a IA respondeu: contagem, sem média (bot fica de fora)
      ('${CV_BOT}',           '${ORG}', ${CT(5)}, '${SESSION}', 'claimed', '${AGENT}',   '${OF_SHORT}T12:00:00+00', 'user'),
      -- fora, com mensagem humana DENTRO da janela mas depois de uma anterior
      -- à janela: a 1ª resposta é fora, logo não conta — não é candidata
      ('${CV_OUT_BOT}',      '${ORG}', ${CT(6)}, '${SESSION}', 'claimed', '${AGENT}',   '2026-06-10T10:00:00+00', 'user'),
      -- dentro, mas a resposta humana só chega DEPOIS do fim da janela
      ('${CV_AFTER}',        '${ORG}', ${CT(7)}, '${SESSION}', 'claimed', '${AGENT}',   '${OF_SHORT}T13:00:00+00', 'user'),
      -- dentro, dono outro: a RLS de conversations decide quem enxerga
      ('${CVOTHERAGENTE}',  '${ORG}', ${CT(8)}, '${SESSION}', 'claimed', '${OTHER}',   '${OF_SHORT}T14:00:00+00', 'user');

    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type, direction, sent_via, sent_by_user_id, sent_at)
    values
      ('${ORG}', '${CV_INSIDE}', '${SESSION}', ${CT(1)}, 'text', 'inbound',  'crm',  null,          '${OF_SHORT}T10:00:00+00'),
      ('${ORG}', '${CV_INSIDE}', '${SESSION}', ${CT(1)}, 'text', 'outbound', 'user', '${AGENT}',    '${OF_SHORT}T10:01:00+00'),
      ('${ORG}', '${CV_OUT_RESP}', '${SESSION}', ${CT(2)}, 'text', 'inbound',  'crm',  null,       '2026-06-20T10:00:00+00'),
      ('${ORG}', '${CV_OUT_RESP}', '${SESSION}', ${CT(2)}, 'text', 'outbound', 'user', '${AGENT}', '${OF_SHORT}T10:30:00+00'),
      ('${ORG}', '${CV_BOT}', '${SESSION}', ${CT(5)}, 'text', 'inbound',  'crm',  null,        '${OF_SHORT}T12:00:00+00'),
      ('${ORG}', '${CV_BOT}', '${SESSION}', ${CT(5)}, 'text', 'outbound', 'ai',   null,        '${OF_SHORT}T12:00:10+00'),
      ('${ORG}', '${CV_OUT_BOT}', '${SESSION}', ${CT(6)}, 'text', 'inbound',  'crm',  null,    '2026-06-10T10:00:00+00'),
      ('${ORG}', '${CV_OUT_BOT}', '${SESSION}', ${CT(6)}, 'text', 'outbound', 'user', '${AGENT}', '2026-06-10T10:05:00+00'),
      ('${ORG}', '${CV_OUT_BOT}', '${SESSION}', ${CT(6)}, 'text', 'inbound',  'crm',  null,    '${OF_SHORT}T09:00:00+00'),
      ('${ORG}', '${CV_OUT_BOT}', '${SESSION}', ${CT(6)}, 'text', 'outbound', 'user', '${AGENT}', '${OF_SHORT}T09:30:00+00'),
      ('${ORG}', '${CV_AFTER}', '${SESSION}', ${CT(7)}, 'text', 'inbound',  'crm',  null,       '${OF_SHORT}T13:00:00+00'),
      ('${ORG}', '${CV_AFTER}', '${SESSION}', ${CT(7)}, 'text', 'outbound', 'user', '${AGENT}', '2026-08-05T13:01:00+00'),
      ('${ORG}', '${CVOTHERAGENTE}', '${SESSION}', ${CT(8)}, 'text', 'inbound',  'crm',  null,  '${OF_SHORT}T14:00:00+00'),
      ('${ORG}', '${CVOTHERAGENTE}', '${SESSION}', ${CT(8)}, 'text', 'outbound', 'user', '${OTHER}', '${OF_SHORT}T14:01:00+00');

    -- Volume sintético: 600 conversas atribuídas em 120 dias, 4 mensagens cada.
    -- É o tamanho que a issue mediu (3.000 conversas / 12.000 mensagens), na
    -- mesma proporção, para o corte de custo ter o que cortar.
    insert into public.contacts (id, organization_id, display_name)
    select ('c2514445-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
           '${ORG_VOLUME}', 'R2514 Volume Contato ' || g
    from generate_series(1, ${VOLUME}) g;

    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at, assignee_kind)
    select ('c2514556-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
           '${ORG_VOLUME}',
           ('c2514445-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
           '${SESSION_VOLUME}',
           'claimed',
           case when g % 4 = 0 then '${AGENT}'::uuid else '${MANAGER}'::uuid end,
           timestamp with time zone '${VOLUME_OF}' + ((g * 7) % 120) * interval '1 day' + (g % 24) * interval '1 hour',
           'user'
    from generate_series(1, ${VOLUME}) g;

    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type, direction, sent_via, sent_by_user_id, sent_at)
    select '${ORG_VOLUME}',
           ('c2514556-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
           '${SESSION_VOLUME}',
           ('c2514445-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
           'text',
           caso.direction,
           caso.sent_via,
           caso.sent_by_user_id,
           caso.sent_at
    from generate_series(1, ${VOLUME}) g
    cross join lateral (
      values
        ('inbound',  'crm',  null::uuid,                   timestamp with time zone '${VOLUME_OF}' + ((g * 7) % 120) * interval '1 day' + (g % 24) * interval '1 hour'),
        ('outbound', 'ai',   null::uuid,                   timestamp with time zone '${VOLUME_OF}' + ((g * 7) % 120) * interval '1 day' + (g % 24) * interval '1 hour' + interval '10 seconds'),
        ('outbound', 'user', '${AGENT}'::uuid,             timestamp with time zone '${VOLUME_OF}' + ((g * 7) % 120) * interval '1 day' + (g % 24) * interval '1 hour' + interval '60 seconds'),
        ('outbound', 'user', '${MANAGER}'::uuid,           timestamp with time zone '${VOLUME_OF}' + ((g * 7) % 120) * interval '1 day' + (g % 24) * interval '1 hour' + interval '300 seconds')
    ) as caso(direction, sent_via, sent_by_user_id, sent_at);

    ${REF_ATTENDANTS}
    ${REF_CHANNELS}
  `);
});

function as(actor: string): string {
  return `set role authenticated;
    do $c$ begin perform set_config('request.jwt.claims', '{"sub":"${actor}"}', false); end $c$;`;
}


const key = (func: string) => (func === "fn_attendant_metrics" ? "attendants" : "channels");

const FIELD_OF_MEDIAN = "median_first_response_seconds";

function expectParidade(func: string, actor: string, org: string, from: string, until: string) {
  const out = sql(`
    ${as(actor)}
    select 'NOVO:' || (public.${func}('${org}', '${from}', '${until}', null) -> '${key(func)}')::text
      || E'\\nREF:' || (public.ref_${func}('${org}', '${from}', '${until}', null) -> '${key(func)}')::text;
  `);
  const rows = out.split("\n");
  const newValue = rows.find((l) => l.startsWith("NOVO:"));
  const ref = rows.find((l) => l.startsWith("REF:"));
  expect(newValue, `a saída da RPC nova não chegou: ${out.slice(0, 200)}`).toBeDefined();
  expect(ref, `a saída da régua de referência não chegou: ${out.slice(0, 200)}`).toBeDefined();
  const newJson = JSON.parse(newValue!.slice(5)) as Array<Record<string, unknown>> | null;
  const refJson = JSON.parse(ref!.slice(4)) as Array<Record<string, unknown>> | null;
  if (func === "fn_attendant_metrics") {
    for (const row of newJson ?? []) {
      expect(
        Object.prototype.hasOwnProperty.call(row, FIELD_OF_MEDIAN),
        "a mediana da #3212 desapareceu da linha do atendente",
      ).toBe(true);
      delete row[FIELD_OF_MEDIAN];
    }
    for (const row of refJson ?? []) {
      expect(
        Object.prototype.hasOwnProperty.call(row, FIELD_OF_MEDIAN),
        "a régua de referência (corpo de origin/main) não pode ter a mediana da #3212",
      ).toBe(false);
    }
  }
  expect(newJson).toEqual(refJson);
}

type InPlan = {

  Plan?: InPlan;
  "Node Type"?: string;
  "Relation Name"?: string;
  "Actual Loops"?: number;
  Plans?: InPlan[];
  [key: string]: unknown;
};

function coleta(inValue: InPlan, acc: InPlan[]): InPlan[] {
  acc.push(inValue);
  for (const child of inValue.Plans ?? []) coleta(child, acc);
  return acc;
}

function measure(func: string, org: string, from: string, until: string): { scans: number; ms: number; plano: string } {
  const out = sql(`
    select pg_sleep(0.7);
    select 'ANTES:' || (coalesce(idx_scan,0) + coalesce(seq_scan,0))
      from pg_stat_user_tables where relid = 'public.messages'::regclass;
    ${as(MANAGER)}
    -- 60 s, não os 8 s do banco real: o que este caso mede é a CONTAGEM de
    -- varreduras (1 dia < 90 dias), não se 90 dias cabem no teto — e não cabem
    -- (medido no #2514: 30 e 90 dias estouram 8 s nas duas versões). Com 8 s a
    -- janela longa levava 5–6,4 s numa máquina boa e estourava no runner do CI
    -- (main 3c29fa476, 08/10), deixando o \`invariants\` vermelho para todos.
    set statement_timeout = '60s';
    explain (analyze, format json)
      select public.${func}('${org}', '${from}', '${until}', null);
    select pg_sleep(0.7);
    select 'DEPOIS:' || (coalesce(idx_scan,0) + coalesce(seq_scan,0))
      from pg_stat_user_tables where relid = 'public.messages'::regclass;
  `);
  const rows = out.split("\n");
  const before = rows.find((l) => l.startsWith("ANTES:"));
  const after = rows.find((l) => l.startsWith("DEPOIS:"));
  expect(before, `o contador de antes não chegou: ${out.slice(0, 300)}`).toBeDefined();
  expect(after, `o contador de depois não chegou: ${out.slice(0, 300)}`).toBeDefined();
  const start = rows.findIndex((l) => l.trim() === "[");
  const end = rows.findLastIndex((l) => l.trim() === "]");
  expect(start, `EXPLAIN devolveu algo inesperado: ${out.slice(0, 300)}`).toBeGreaterThan(-1);
  const json = JSON.parse(rows.slice(start, end + 1).join("\n")) as InPlan[];
  const plan = coleta(json[0]!.Plan!, []).map((n) => n["Node Type"] ?? "?").join(" > ");
  return {
    scans: Number(after!.slice("DEPOIS:".length)) - Number(before!.slice("ANTES:".length)),

    ms: Number(json[0]!["Execution Time"]),
    plano: plan,
  };
}

describe("#2514 — the cutout before the side", () => {
  it("parity of TWO functions against the old rule, short and long window, manager and agent", () => {

    expectParidade("fn_channel_metrics", MANAGER, ORG, OF_SHORT, UNTIL_SHORT);
    expectParidade("fn_channel_metrics", MANAGER, ORG, OF, UNTIL);
    expectParidade("fn_attendant_metrics", MANAGER, ORG, OF_SHORT, UNTIL_SHORT);
    expectParidade("fn_attendant_metrics", MANAGER, ORG, OF, UNTIL);

    expectParidade("fn_channel_metrics", AGENT, ORG, OF_SHORT, UNTIL_SHORT);
    expectParidade("fn_attendant_metrics", AGENT, ORG, OF, UNTIL);

    expectParidade("fn_channel_metrics", MANAGER, ORG_VOLUME, VOLUME_OF_SHORT, VOLUME_UNTIL_SHORT);
    expectParidade("fn_channel_metrics", MANAGER, ORG_VOLUME, VOLUME_OF, VOLUME_UNTIL);
    expectParidade("fn_attendant_metrics", MANAGER, ORG_VOLUME, VOLUME_OF_SHORT, VOLUME_UNTIL_SHORT);
    expectParidade("fn_attendant_metrics", MANAGER, ORG_VOLUME, VOLUME_OF, VOLUME_UNTIL);
  }, 240_000);

  it("the short window average brings the assigned conversation OFF — cropping by assigned_at would only change the number", () => {
    const out = sql(`
      ${as(MANAGER)}
      with r as (
        select public.fn_attendant_metrics('${ORG}', '${OF_SHORT}', '${UNTIL_SHORT}', null) as j
      )
      select 'ROW:' || coalesce((x ->> 'avg_first_response_seconds')::text, 'nulo')
      from r, jsonb_array_elements(r.j -> 'attendants') x
      where x ->> 'user_id' = '${AGENT}';
    `);
    const average = Number(out.split("\n").pop()!.replace(/^ROW:/, ""));
    expect(average).toBe((60 + (25 * 86400 + 30 * 60)) / 2);
    expect(average).not.toBe(60);
  }, 60_000);

  it.each([["fn_attendant_metrics"], ["fn_channel_metrics"]])(
    "%s: 1-day window scans fewer messages than a 90-day window and costs less",
    (func) => {
      const short = measure(func, ORG_VOLUME, VOLUME_OF_SHORT, VOLUME_UNTIL_SHORT);
      const long = measure(func, ORG_VOLUME, VOLUME_OF, VOLUME_UNTIL);

      const days = Math.round(
        (Date.parse(`${VOLUME_UNTIL}:00`) - Date.parse(`${VOLUME_OF}:00`)) / 86_400_000,
      );
      // eslint-disable-next-line no-console
      console.log(
        `[2514] ${func}: 1 dia = ${short.scans} varreduras de messages em ${short.ms.toFixed(1)} ms · ` +
          `${days} dias = ${long.scans} varreduras em ${long.ms.toFixed(1)} ms · plano: ${long.plano}`,
      );


      expect(
        long.scans,
        "o contador de varreduras de messages não andou — o instrumento perdeu o alvo, não é aprovação",
      ).toBeGreaterThan(0);
      expect(
        short.scans,
        `janela curta varreu messages ${short.scans} vezes e a longa ${long.scans} — o recorte não entrou antes do lateral`,
      ).toBeLessThan(long.scans);
      expect(short.ms).toBeLessThan(long.ms);
    },
    60_000,
  );
});
