import { beforeAll, describe, expect, it } from "vitest";

import { mediana } from "@/lib/metrics/mediana-e-recorte-por-etiqueta";

import { sql } from "./gov-helpers";

const ORG = "c3212000-0000-4000-8000-000000000001";
const AGENT = "c3212111-0000-4000-8000-000000000001";
const OTHER = "c3212111-0000-4000-8000-000000000002";
const MANAGER = "c3212111-0000-4000-8000-000000000003";
const SESSION = "c3212222-0000-4000-8000-000000000001";

const CT_60 = "c3212444-0000-4000-8000-000000000001";
const CT_120 = "c3212444-0000-4000-8000-000000000002";
const CT_180 = "c3212444-0000-4000-8000-000000000003";
const CT_300 = "c3212444-0000-4000-8000-000000000004";
const CT_600 = "c3212444-0000-4000-8000-000000000005";
const CT_900 = "c3212444-0000-4000-8000-000000000006";
const CT_BOT = "c3212444-0000-4000-8000-000000000007";


const CV_60 = "c3212555-0000-4000-8000-000000000001";
const CV_120 = "c3212555-0000-4000-8000-000000000002";
const CV_180 = "c3212555-0000-4000-8000-000000000003";
const CV_300 = "c3212555-0000-4000-8000-000000000004";
const CV_600 = "c3212555-0000-4000-8000-000000000005";
const CV_900 = "c3212555-0000-4000-8000-000000000006";

const CVOTHERBOT = "c3212555-0000-4000-8000-000000000007";

const OF = "2026-07-15T00:00:00+00";
const UNTIL = "2026-07-16T00:00:00+00";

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


const SAMPLE = [60, 120, 180, 300, 600, 900];

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT}',   'm3212-agent@invariant.test'),
      ('${OTHER}',   'm3212-outro@invariant.test'),
      ('${MANAGER}', 'm3212-manager@invariant.test')
    on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'm3212-mediana', 'M3212 Mediana Org', 'M3212 Mediana')
    on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT}',   '${ORG}', 'agent',   now()),
      ('${OTHER}',   '${ORG}', 'agent',   now()),
      ('${MANAGER}', '${ORG}', 'manager', now())
    on conflict do nothing;

    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, display_name) values
      ('${SESSION}', '${ORG}', 'm3212-s1', '\\\\x00'::bytea, 'Numero 3212');

    -- Dois contatos carregam a etiqueta — um deles com espaço e caixa do jeito
    -- que o operador digita (" Fornecedor "). Os outros não a carregam.
    insert into public.contacts (id, organization_id, display_name, tags) values
      ('${CT_60}',  '${ORG}', 'M3212 Cliente 60s',     array['cliente']),
      ('${CT_120}', '${ORG}', 'M3212 Fornecedor 120s', array['fornecedor']),
      ('${CT_180}', '${ORG}', 'M3212 Fornecedor 180s', array['cliente', ' Fornecedor ']),
      ('${CT_300}', '${ORG}', 'M3212 Cliente 300s',    '{}'::text[]),
      ('${CT_600}', '${ORG}', 'M3212 Cliente 600s',    array['cliente']),
      ('${CT_900}', '${ORG}', 'M3212 Cliente 900s',    '{}'::text[]),
      ('${CT_BOT}', '${ORG}', 'M3212 Contato do bot',  '{}'::text[]);

    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at, assignee_kind)
    values
      ('${CV_60}',        '${ORG}', '${CT_60}',       '${SESSION}', 'claimed', '${AGENT}', '${OF}', 'user'),
      ('${CV_120}',       '${ORG}', '${CT_120}',          '${SESSION}', 'claimed', '${AGENT}', '${OF}', 'user'),
      ('${CV_180}',       '${ORG}', '${CT_180}', '${SESSION}', 'claimed', '${AGENT}', '${OF}', 'user'),
      ('${CV_300}',       '${ORG}', '${CT_300}',     '${SESSION}', 'claimed', '${AGENT}', '${OF}', 'user'),
      ('${CV_600}',       '${ORG}', '${CT_600}',       '${SESSION}', 'claimed', '${AGENT}', '${OF}', 'user'),
      ('${CV_900}',       '${ORG}', '${CT_900}',     '${SESSION}', 'claimed', '${AGENT}', '${OF}', 'user'),
      -- Contada, mas SEM par válido: só a IA respondeu (bot fica de fora da
      -- régua) — é a linha que prova mediana nula, nunca zero.
      ('${CVOTHERBOT}', '${ORG}', '${CT_BOT}',       '${SESSION}', 'claimed', '${OTHER}', '${OF}', 'user');

    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type, direction, sent_via, sent_by_user_id, sent_at)
    values
      ('${ORG}', '${CV_60}',  '${SESSION}', '${CT_60}',       'text', 'inbound',  'crm',  null,       '2026-07-15T10:00:00+00'),
      ('${ORG}', '${CV_60}',  '${SESSION}', '${CT_60}',       'text', 'outbound', 'user', '${AGENT}', '2026-07-15T10:01:00+00'),
      ('${ORG}', '${CV_120}', '${SESSION}', '${CT_120}',          'text', 'inbound',  'crm',  null,       '2026-07-15T11:00:00+00'),
      ('${ORG}', '${CV_120}', '${SESSION}', '${CT_120}',          'text', 'outbound', 'user', '${AGENT}', '2026-07-15T11:02:00+00'),
      ('${ORG}', '${CV_180}', '${SESSION}', '${CT_180}', 'text', 'inbound',  'crm',  null,       '2026-07-15T12:00:00+00'),
      ('${ORG}', '${CV_180}', '${SESSION}', '${CT_180}', 'text', 'outbound', 'user', '${AGENT}', '2026-07-15T12:03:00+00'),
      ('${ORG}', '${CV_300}', '${SESSION}', '${CT_300}',     'text', 'inbound',  'crm',  null,       '2026-07-15T13:00:00+00'),
      ('${ORG}', '${CV_300}', '${SESSION}', '${CT_300}',     'text', 'outbound', 'user', '${AGENT}', '2026-07-15T13:05:00+00'),
      ('${ORG}', '${CV_600}', '${SESSION}', '${CT_600}',       'text', 'inbound',  'crm',  null,       '2026-07-15T14:00:00+00'),
      ('${ORG}', '${CV_600}', '${SESSION}', '${CT_600}',       'text', 'outbound', 'user', '${AGENT}', '2026-07-15T14:10:00+00'),
      ('${ORG}', '${CV_900}', '${SESSION}', '${CT_900}',     'text', 'inbound',  'crm',  null,       '2026-07-15T15:00:00+00'),
      ('${ORG}', '${CV_900}', '${SESSION}', '${CT_900}',     'text', 'outbound', 'user', '${AGENT}', '2026-07-15T15:15:00+00'),
      ('${ORG}', '${CVOTHERBOT}', '${SESSION}', '${CT_BOT}', 'text', 'inbound',  'crm',  null,       '2026-07-15T16:00:00+00'),
      ('${ORG}', '${CVOTHERBOT}', '${SESSION}', '${CT_BOT}', 'text', 'outbound', 'ai',   null,       '2026-07-15T16:00:30+00');

    ${REF_ATTENDANTS}
  `);
});

function as(actor: string): string {
  return `set role authenticated;
    do $c$ begin perform set_config('request.jwt.claims', '{"sub":"${actor}"}', false); end $c$;`;
}

function rowOf(
  func: string,
  owner: string | null,
  tagLocal: string | null,
  target: string = owner ?? AGENT,
): Record<string, unknown> | null {
  const args = owner === null ? "null" : `'${owner}'`;


  const quinto =
    func === "fn_attendant_metrics" ? `, ${tagLocal === null ? "null::text" : `'${tagLocal}'`}` : "";
  const out = sql(`
    ${as(MANAGER)}
    with r as (
      select public.${func}('${ORG}', '${OF}', '${UNTIL}', ${args}${quinto}) as j
    )
    select coalesce(
      (select x::text from r, jsonb_array_elements(r.j -> 'attendants') x
        where x ->> 'user_id' = '${target}'),
      'NULO');
  `);
  const rows = out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const row = rows[rows.length - 1] ?? "NULO";
  return row === "NULO" ? null : (JSON.parse(row) as Record<string, unknown>);
}

function field(row: Record<string, unknown> | null, key: string): unknown {
  return row === null ? "SEM_LINHA" : row[key];
}

function totalExcluded(tagLocal: string | null): number {
  const tag = tagLocal === null ? "null::text" : `'${tagLocal}'`;
  const out = sql(`
    ${as(MANAGER)}
    select public.fn_attendant_metrics('${ORG}', '${OF}', '${UNTIL}', null, ${tag})
             ->> 'excluded_conversations';
  `);
  return Number(out.trim().split("\n").filter(Boolean).pop());
}

function labelDeclarada(tagLocal: string | null): string | null {
  const tag = tagLocal === null ? "null::text" : `'${tagLocal}'`;
  const out = sql(`
    ${as(MANAGER)}
    select coalesce(public.fn_attendant_metrics('${ORG}', '${OF}', '${UNTIL}', null, ${tag})
             ->> 'excluded_tag', 'NULO');
  `);
  const v = out.trim().split("\n").filter(Boolean).pop() ?? "NULO";
  return v === "NULO" ? null : v;
}

describe("#3212 — median of the 1st answer and cut by label", () => {
  it("the bank's MEDIAN is that of the pure module, and the AVERAGE has not changed a byte", () => {
    const newValue = rowOf("fn_attendant_metrics", AGENT, null);

    expect(field(newValue, "avg_first_response_seconds")).toBe(360);
    expect(field(rowOf("ref_fn_attendant_metrics", AGENT, null), "avg_first_response_seconds")).toBe(
      360,
    );

    expect(field(newValue, "median_first_response_seconds")).toBe(mediana(SAMPLE));
    expect(field(newValue, "median_first_response_seconds")).toBe(240);

    expect(field(newValue, "median_first_response_seconds")).not.toBe(
      field(newValue, "avg_first_response_seconds"),
    );
  });

  it("the median field did NOT exist in origin/main — it was born in this migration", () => {
    const ref = rowOf("ref_fn_attendant_metrics", AGENT, null);
    expect(ref).not.toBeNull();
    expect(Object.prototype.hasOwnProperty.call(ref, "median_first_response_seconds")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(ref, "excluded_conversations")).toBe(false);
  });

  it("without tag there is no clipping: total 0, null tag and the 6 conversations counted", () => {
    const row = rowOf("fn_attendant_metrics", AGENT, null);
    expect(field(row, "conversations_handled")).toBe(6);
    expect(totalExcluded(null)).toBe(0);
    expect(labelDeclarada(null)).toBeNull();
  });

  it("the label removes TWO supplier conversations from the account — including the one typed 'Supplier'", () => {

    const remaining = [60, 300, 600, 900];
    const row = rowOf("fn_attendant_metrics", AGENT, "fornecedor");
    expect(field(row, "conversations_handled")).toBe(4);
    expect(field(row, "avg_first_response_seconds")).toBe(465);
    expect(field(row, "median_first_response_seconds")).toBe(mediana(remaining));
    expect(field(row, "median_first_response_seconds")).toBe(450);

    expect(totalExcluded("fornecedor")).toBe(2);
    expect(labelDeclarada("fornecedor")).toBe("fornecedor");



    const sujo = rowOf("fn_attendant_metrics", AGENT, " Fornecedor ");
    expect(field(sujo, "conversations_handled")).toBe(4);
    expect(totalExcluded(" Fornecedor ")).toBe(2);
  });

  it("sample without valid pair returns NULL median, never zero", () => {


    const row = rowOf("fn_attendant_metrics", OTHER, null);
    expect(field(row, "conversations_handled")).toBe(1);
    expect(field(row, "avg_first_response_seconds")).toBeNull();
    expect(field(row, "median_first_response_seconds")).toBeNull();
    expect(field(row, "median_first_response_seconds")).not.toBe(0);



    const withCrop = rowOf("fn_attendant_metrics", OTHER, "fornecedor");
    expect(field(withCrop, "conversations_handled")).toBe(1);
    expect(field(withCrop, "median_first_response_seconds")).toBeNull();
  });
});
