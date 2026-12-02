import { beforeAll, describe, expect, it } from "vitest";

import { comPreFiltroDoComando, comandosDaFila, preFiltroDoComando } from "@/lib/inbox/comando-da-conversa";

import { sql } from "./psql-transporte";

const ORG = "f9357000-0000-4000-8000-000000000001";
const SESSION = "f9357000-0000-4000-8000-0000000000c1";
const ATTENDANT = "f9357000-1111-4000-8000-000000000001";


const IN_HISTORY = 48_000;

const WITH_OWNER = 11_880;

const NAQUEUE = 120;


const LIMIT_OF_SCREEN = 51;


const CEILING_OF_BUFFERS = 1_200;

const CEILING_OF_DISCARDED = 1_000;

function idOfContact(i: number): string {
  return `f9357000-2222-4000-8000-${String(i).padStart(12, "0")}`;
}


function filterOfQueue(withPreFilter: boolean): { lista: string; preFiltro: string } {
  const commands = comandosDaFila(true);
  const pre = preFiltroDoComando(commands);
  if (!pre) {
    throw new Error(
      "preFiltroDoComando devolveu null para os comandos da Fila — o item 1 (#4325) regrediu e o índice não tem como ser usado",
    );
  }
  const list = commands.map((c) => `'${c}'`).join(", ");
  const fechados = pre.statusEncerrados.map((s) => `'${s}'`).join(", ");
  const preFilter = withPreFilter
    ? `and assigned_to_user_id is null
   and status not in (${fechados})`
    : "";
  return { lista: list, preFiltro: preFilter };
}


function queryOfList(withPreFilter: boolean): string {
  const { lista: list, preFiltro: preFilter } = filterOfQueue(withPreFilter);
  return `select id, organization_id, status, assigned_to_user_id, awaiting_since,
       last_message_at, unread_count_for_assignee, created_at,
       public.comando_da_conversa(conversations) as comando
  from public.conversations
 where organization_id = '${ORG}'
   ${preFilter}
   and public.comando_da_conversa(conversations) in (${list})
 order by awaiting_since asc nulls last, id asc
 limit ${LIMIT_OF_SCREEN}`;
}


function queryOfCount(withPreFilter: boolean): string {
  const { lista: list, preFiltro: preFilter } = filterOfQueue(withPreFilter);
  return `select count(*) from (
    select 1 from public.conversations
     where organization_id = '${ORG}'
       ${preFilter}
       and public.comando_da_conversa(conversations) in (${list})
  ) t`;
}


function buffersOfTop(plan: string): number {
  const row = plan.split("\n").find((l) => l.includes("Buffers:")) ?? "";
  return [...row.matchAll(/(?:hit|read)=(\d+)/g)].reduce((s, m) => s + Number(m[1]), 0);
}


function discardedByFilter(plan: string): number {
  const values = [...plan.matchAll(/Rows Removed by Filter: (\d+)/g)].map((m) => Number(m[1]));
  return values.length === 0 ? 0 : Math.max(...values);
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name, settings)
    values ('${ORG}', 'f9357-fila', 'Org 9357 Fila', 'Org 9357 Fila', '{}'::jsonb)
    on conflict (id) do nothing;

    insert into auth.users (id, email)
    values ('${ATTENDANT}', 'atendente-f9357@invariant.test')
    on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
    values ('${ATTENDANT}', '${ORG}', 'agent', now())
    on conflict do nothing;

    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
    values ('${SESSION}', '${ORG}', 'f9357', '\\x00'::bytea)
    on conflict (id) do nothing;

    -- Um contato por conversa: \`uniq_conversations_1to1_per_contact_session\` impede
    -- duas conversas do mesmo contato no mesmo canal.
    insert into public.contacts (id, organization_id, display_name)
    select ('f9357000-2222-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
           '${ORG}', 'Contato 9357 ' || i
      from generate_series(1, ${IN_HISTORY + WITH_OWNER + NAQUEUE}) i
    on conflict (id) do nothing;

    -- Abertas COM dono (humano).
    insert into public.conversations
      (organization_id, contact_id, channel_session_id, status, assigned_to_user_id,
       assigned_at, awaiting_since, last_message_at, created_at, last_inbound_at)
    select '${ORG}',
           ('f9357000-2222-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
           '${SESSION}', 'claimed', '${ATTENDANT}',
           now() - (i || ' minutes')::interval,
           now() - (i || ' minutes')::interval,
           now() - (i || ' minutes')::interval,
           now() - ((i + 5000) || ' minutes')::interval,
           now() - ((i + 5000) || ' minutes')::interval
      from generate_series(1, ${WITH_OWNER}) i;

    -- O histórico encerrado, com e sem dono — o que o índice deixa de fora.
    insert into public.conversations
      (organization_id, contact_id, channel_session_id, status, assigned_to_user_id,
       assigned_at, awaiting_since, last_message_at, created_at, last_inbound_at)
    select '${ORG}',
           ('f9357000-2222-4000-8000-' || lpad((i + ${WITH_OWNER})::text, 12, '0'))::uuid,
           '${SESSION}',
           (array['closed','archived','resolved'])[1 + (i % 3)],
           case when i % 4 = 0 then null else '${ATTENDANT}'::uuid end,
           now() - ((i + 30) || ' days')::interval,
           now() - ((i + 30) || ' days')::interval,
           now() - ((i + 30) || ' days')::interval,
           now() - ((i + 60) || ' days')::interval,
           now() - ((i + 60) || ' days')::interval
      from generate_series(1, ${IN_HISTORY}) i;

    -- A fila: sem dono, abertas, esperando. Metade calada (\`aguardando\`), metade
    -- atendida pelo automático (\`automatico\`).
    insert into public.conversations
      (organization_id, contact_id, channel_session_id, status, assigned_to_user_id,
       awaiting_since, last_message_at, created_at, last_inbound_at, bot_silenced_until)
    select '${ORG}',
           ('f9357000-2222-4000-8000-' || lpad((i + ${WITH_OWNER + IN_HISTORY})::text, 12, '0'))::uuid,
           '${SESSION}', 'open', null,
           now() - ((i % 300) || ' minutes')::interval,
           now() - ((i % 300) || ' minutes')::interval,
           now() - ((i + 1000) || ' minutes')::interval,
           now() - ((i % 300) || ' minutes')::interval,
           case when i % 2 = 0 then now() + interval '1 day' else null end
      from generate_series(1, ${NAQUEUE}) i;

    analyze public.conversations;
    analyze public.contacts;
  `);
});

describe("waiting line × history index", () => {
  it("control: the scenario has the volume that this file promises", () => {
    const [total = "", inQueue = ""] = sql(`
      select count(*),
             count(*) filter (where assigned_to_user_id is null
                                and status not in ('closed','archived','resolved'))
        from public.conversations
       where organization_id = '${ORG}';
    `).split("|");
    expect(Number(total)).toBe(IN_HISTORY + WITH_OWNER + NAQUEUE);


    expect(Number(inQueue)).toBe(NAQUEUE);
  });

  it("product prefilter is index predicate: same columns, same status", () => {
    const pre = preFiltroDoComando(comandosDaFila(true));
    expect(pre, "o pré-filtro sumiu para os comandos da Fila").not.toBeNull();
    expect(pre?.semDono).toBe(true);
    expect([...(pre?.statusEncerrados ?? [])]).toEqual(["closed", "archived", "resolved"]);

    const definition = sql(`
      select pg_get_indexdef(c.oid)
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'idx_conversations_fila_espera';
    `);
    expect(definition, "idx_conversations_fila_espera não existe no banco vindo do baseline").toContain(
      "USING btree (organization_id, awaiting_since, id)",
    );
    expect(definition, "o índice deixou de ser parcial no pré-filtro do comando").toContain(
      "WHERE ((assigned_to_user_id IS NULL) AND (status <> ALL (",
    );
    for (const status of pre?.statusEncerrados ?? []) {
      expect(definition, `o índice não exclui '${status}', que o pré-filtro exclui`).toContain(
        `'${status}'::text`,
      );
    }
  });

  it("the index arrived at the baseline, with the whistleblower COMMENT", () => {
    const comment = sql(`
      select coalesce(obj_description(c.oid, 'pg_class'), '')
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'idx_conversations_fila_espera';
    `);


    expect(comment, "o COMMENT delator do índice sumiu do espelho").toContain(
      "Fila de espera do Inbox",
    );
  });

  it("the Queue list reads only the queue — the history does not enter the plan", () => {
    const plan = sql(`explain (analyze, buffers) ${queryOfList(true)}`);

    expect(plan, "a lista da Fila voltou a varrer `conversations` inteira").not.toMatch(
      /Seq Scan on conversations/,
    );
    expect(plan).toMatch(/(Bitmap )?Index (Only )?Scan (using|on) idx_conversations_fila_espera\b/);
    expect(discardedByFilter(plan), `linhas descartadas pelo filtro:\n${plan}`).toBeLessThan(
      CEILING_OF_DISCARDED,
    );


    expect(buffersOfTop(plan), `buffers do nó de topo:\n${plan}`).toBeLessThan(CEILING_OF_BUFFERS);
  });

  it("the Queue count too — the six counts stop reading the history", () => {
    const plan = sql(`explain (analyze, buffers) ${queryOfCount(true)}`);

    expect(plan).not.toMatch(/Seq Scan on conversations/);
    expect(plan).toMatch(/(Bitmap )?Index (Only )?Scan (using|on) idx_conversations_fila_espera\b/);
    expect(buffersOfTop(plan), `buffers do nó de topo:\n${plan}`).toBeLessThan(CEILING_OF_BUFFERS);
  });

  it("the pre-filter does not change the ANSWER — only the plan", () => {
    const withFilter = Number(sql(queryOfCount(true)));
    const withoutFilter = Number(sql(queryOfCount(false)));
    expect(withoutFilter).toBeGreaterThan(0);
    expect(withFilter).toBe(withoutFilter);
  });

  it("control: WITHOUT the pre-filter the index is not used — the function is opaque to the planner", () => {
    const plan = sql(`explain (analyze, buffers) ${queryOfList(false)}`);
    expect(plan, "a consulta sem pré-filtro deixou de varrer a tabela").toMatch(
      /Seq Scan on conversations/,
    );
  });
});
