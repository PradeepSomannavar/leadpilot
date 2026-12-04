import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

const LABEL_0261 =
  "-- ---- PRIVACIDADE: o título do evento pessoal do Google sai do alcance do membro (migration 0261) ----";


function blockOf0261(): string {
  const start = BASELINE.indexOf(LABEL_0261);
  if (start === -1) throw new Error("rótulo da 0261 não encontrado no baseline");
  if (BASELINE.indexOf(LABEL_0261, start + 1) !== -1) throw new Error("rótulo da 0261 repetido no baseline");
  const end = BASELINE.indexOf("\n-- ---- ", start + LABEL_0261.length);
  if (end === -1) throw new Error("fim do bloco da 0261 não encontrado");
  return BASELINE.slice(start, end);
}

const DEFECT_OF_V_1260 = `
  grant select on public.calendar_external_events to authenticated;
  drop view if exists public.calendar_selected_external_events;
  create view public.calendar_selected_external_events
  with (security_invoker = true) as
  select e.* from public.calendar_external_events e
   where e.status <> 'cancelled'
     and public.fn_google_counts_for_conflicts(e.organization_id, e.connection_id, e.external_calendar_id);
  grant select on public.calendar_selected_external_events to authenticated, service_role;
`;

const DEFAULT_ACL_OF_SUPABASE = `
  alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
  grant all on table public.calendar_external_events to anon, authenticated, service_role;
`;

const WITHOUT_DEFAULT_ACL_OF_TABLES = `
  alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
`;


const RECREATES_VIEW = `
  drop view if exists public.calendar_selected_external_events;
  create view public.calendar_selected_external_events with (security_invoker = true) as
    select e.id from public.calendar_external_events e;
`;

const ORG = "02610000-0000-4000-8000-0000000000a1";
const OWNER = "02610000-0000-4000-8000-000000000001";
const COLLEAGUE = "02610000-0000-4000-8000-000000000002";
const CONNECTION = "02610000-0000-4000-8000-0000000000c1";
const EVENT = "02610000-0000-4000-8000-0000000000e1";

const EMAIL_OF_OWNER = "dono-0261@invariant.test";


const TITULO = "Terapia sigilosa";

const ICAL_UID_RESIDUAL = "convite-0261@sistema-de-quem-convidou.test";

const FIXTURE = `
  insert into auth.users (id, email) values
    ('${OWNER}', '${EMAIL_OF_OWNER}'),
    ('${COLLEAGUE}', 'colega-0261@invariant.test');
  insert into public.organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'inv-0261', 'Inv 0261', 'Inv 0261');
  insert into public.user_organizations (organization_id, user_id, role, accepted_at) values
    ('${ORG}', '${OWNER}', 'agent', now()),
    ('${ORG}', '${COLLEAGUE}', 'viewer', now());
  insert into public.calendar_connections (id, organization_id, user_id, provider, account_email, status)
    values ('${CONNECTION}', '${ORG}', '${OWNER}', 'google_calendar', '${EMAIL_OF_OWNER}', 'healthy');
  insert into public.calendar_external_events
    (id, organization_id, connection_id, external_calendar_id, external_event_id,
     title, ical_uid, starts_at, ends_at, transparency)
    values ('${EVENT}', '${ORG}', '${CONNECTION}', 'pessoal', 'ev-0261', '${TITULO}', '${ICAL_UID_RESIDUAL}',
            now() + interval '1 day', now() + interval '1 day 1 hour', 'opaque');
`;


function how(user: string): string {
  return `
  reset role;
  select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true);
  set local role authenticated;
`;
}


const HOW_COLLEAGUE = how(COLLEAGUE);

const HOW_OWNER = how(OWNER);


const MANAGER = "02610000-0000-4000-8000-000000000003";
const MANAGER_IN_ORG = `
  insert into auth.users (id, email) values ('${MANAGER}', 'gestor-0261@invariant.test');
  insert into public.user_organizations (organization_id, user_id, role, accepted_at)
    values ('${ORG}', '${MANAGER}', 'manager', now());
`;

const HOW_MANAGER = how(MANAGER);

const READING_OF_SCREEN = `
  select e.id, e.starts_at, e.ends_at, e.status, e.transparency, c.user_id
    from public.calendar_selected_external_events e
    join public.calendar_connections c on c.id = e.connection_id
   where e.organization_id = '${ORG}'
     and e.transparency <> 'transparent'
     and e.status <> 'cancelled'`;


const BRAND = "SONDA|";


const CALENDAR = "02610000-0000-4000-8000-0000000000d1";
const CATALOG_OF_OWNER = `
  insert into public.calendar_connection_calendars
    (id, organization_id, connection_id, external_calendar_id, name, counts_for_conflicts, access_role)
    values ('${CALENDAR}', '${ORG}', '${CONNECTION}', 'pessoal', 'Pessoal', true, 'owner');
`;

const SYNCS_HOW_SERVICE_ROLE = `
  reset role;
  set local role service_role;
  select '${BRAND}' || 'papel=' || current_user;
  select '${BRAND}' || 'executa=' ||
    has_function_privilege('service_role', 'public.fn_google_calendar(uuid, uuid, text, jsonb)', 'EXECUTE')::text;
  select public.fn_google_calendar('${ORG}', '${CALENDAR}', 'claim') -> 'claim' as reserva \\gset
  select public.fn_google_calendar('${ORG}', '${CALENDAR}', 'item', jsonb_build_object(
    'claim', :'reserva'::jsonb,
    'item', jsonb_build_object('external_event_id', 'ev-0261', 'title', '${TITULO} (do Google)',
      'ical_uid', 'uid-que-o-google-manda-hoje@google.com',
      'starts_at', now() + interval '1 day', 'ends_at', now() + interval '1 day 1 hour', 'status', 'confirmed')));
  select public.fn_google_calendar('${ORG}', '${CALENDAR}', 'item', jsonb_build_object(
    'claim', :'reserva'::jsonb,
    'item', jsonb_build_object('external_event_id', 'ev-0261-novo', 'title', 'Entrevista de emprego',
      'ical_uid', 'uid-do-evento-novo@google.com',
      'starts_at', now() + interval '2 days', 'ends_at', now() + interval '2 days 1 hour', 'status', 'confirmed')));
  reset role;
  select '${BRAND}' || 'espelho=' ||
    string_agg(external_event_id || ':' || coalesce(title, '(nulo)') || ':' || coalesce(ical_uid, '(nulo)'),
               ',' order by external_event_id)
    from public.calendar_external_events where connection_id = '${CONNECTION}';
`;

const DISCONNECTS_HOW_SERVICE_ROLE = `
  reset role;
  set local role service_role;
  select '${BRAND}' || 'desconexao=' ||
    has_table_privilege('service_role', 'public.calendar_external_events', 'DELETE')::text || ',' ||
    has_column_privilege('service_role', 'public.calendar_external_events', 'organization_id', 'SELECT')::text || ',' ||
    has_column_privilege('service_role', 'public.calendar_external_events', 'connection_id', 'SELECT')::text;
  delete from public.calendar_external_events
   where organization_id = '${ORG}' and connection_id in ('${CONNECTION}');
  reset role;
  select '${BRAND}' || 'depois_de_desconectar=' || count(*)::text
    from public.calendar_external_events where connection_id = '${CONNECTION}';
`;

const SCAN_OF_LEITORES_OF_TITULO = `
  with objetos as (
    select 'função ' || p.oid::regprocedure::text as objeto,
           pg_get_functiondef(p.oid) as corpo,
           has_function_privilege('authenticated', p.oid, 'EXECUTE')
             or has_function_privilege('anon', p.oid, 'EXECUTE') as alcancavel
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind in ('f', 'p')
    union all
    select 'view ' || c.oid::regclass::text,
           pg_get_viewdef(c.oid),
           has_table_privilege('authenticated', c.oid, 'SELECT')
             or has_table_privilege('anon', c.oid, 'SELECT')
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('v', 'm')
  ),
  leitores as (
    select objeto, alcancavel
      from objetos
     where corpo ~* 'calendar_(selected_)?external_events'
       and corpo ~* '(\\mtitle\\M|\\m[a-z_][a-z0-9_]*\\.\\*|select\\s+\\*|to_jsonb?\\s*\\(|jsonb?_agg\\s*\\(\\s*[a-z_][a-z0-9_]*\\s*\\))'
  )
  select linha from (
    select 1 as ordem, '${BRAND}' || 'citam=' || coalesce(string_agg(objeto, ',' order by objeto collate "C"), '(nenhum)') as linha
      from leitores
    union all
    select 2, '${BRAND}' || 'alcancaveis=' ||
              coalesce(string_agg(objeto, ',' order by objeto collate "C") filter (where alcancavel), '(nenhum)')
      from leitores
  ) as sondas
  order by ordem;
`;

function sondasDesfeitas(body: string): string[] {
  return sql(`begin;\n${body}\nrollback;`)
    .split("\n")
    .filter((row) => row.startsWith(BRAND))
    .map((row) => row.slice(BRAND.length));
}


function errorOf(script: string): string | null {
  try {
    sql(script);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

describe("migration 0261 — the title of the personal event outside the member's reach", () => {
  it("control: the state of v1.26.0 lets the colleague read the title, in the table and in the view", () => {


    const [privilege, direct, byView] = sondasDesfeitas(`
      ${FIXTURE}
      ${DEFECT_OF_V_1260}
      select '${BRAND}' || has_column_privilege(
        'authenticated', 'public.calendar_external_events', 'title', 'SELECT')::text;
      ${HOW_COLLEAGUE}
      select '${BRAND}' || 'tabela=' || coalesce(title, '(nulo)')
        from public.calendar_external_events where id = '${EVENT}';
      select '${BRAND}' || 'view=' || coalesce(title, '(nulo)')
        from public.calendar_selected_external_events where id = '${EVENT}';
    `);

    expect(privilege, "a simulação não reproduz o privilégio da v1.26.0").toBe("true");
    expect(direct, "o colega não leu o título direto na tabela — a simulação não reproduz o defeito").toBe(
      `tabela=${TITULO}`,
    );
    expect(byView, "o colega não leu o título pela view — a simulação não reproduz o defeito").toBe(
      `view=${TITULO}`,
    );
  });

  it("on v1.26.0, the 0261 block gives permission denied in the title to the colleague — the error, not zero lines", () => {


    const error = errorOf(`
      begin;
      ${FIXTURE}
      ${DEFECT_OF_V_1260}
      ${blockOf0261()}
      ${HOW_COLLEAGUE}
      select title from public.calendar_external_events where id = '${EVENT}';
      rollback;
    `);
    expect(error, "o colega leu o título do evento pessoal do dono SEM erro").not.toBeNull();
    expect(error).toContain("permission denied for table calendar_external_events");
  });

  it("on v1.26.0, the 0261 block removes the SELECT from the table and maintains the granted occupancy", () => {
    const [table, titulo, occupancy] = sondasDesfeitas(`
      ${DEFECT_OF_V_1260}
      ${blockOf0261()}
      select '${BRAND}' || has_table_privilege(
        'authenticated', 'public.calendar_external_events', 'SELECT')::text;
      select '${BRAND}' || has_column_privilege(
        'authenticated', 'public.calendar_external_events', 'title', 'SELECT')::text;
      select '${BRAND}' || has_column_privilege(
        'authenticated', 'public.calendar_external_events', 'starts_at', 'SELECT')::text;
    `);
    expect(table, "o SELECT de tabela sobreviveu — privilégio de tabela cobre todas as colunas").toBe("false");
    expect(titulo, "o título continua legível por coluna").toBe("false");
    expect(occupancy, "a ocupação perdeu a leitura — o conserto é largo demais").toBe("true");
  });

  it("on v1.26.0, the 0261 block leaves the one that shows the occupation standing: the screen reading for the owner and the manager, and the 0260 function for the colleague — whose screen no longer showed the owner's occupation", () => {
    const [colleagueBefore, colleagueAfter, owner, manager, functionValue] = sondasDesfeitas(`
      ${FIXTURE}
      ${MANAGER_IN_ORG}
      ${DEFECT_OF_V_1260}
      ${HOW_COLLEAGUE}
      select '${BRAND}' || 'tela=' || count(*)::text from (${READING_OF_SCREEN}) t;
      reset role;
      ${blockOf0261()}
      ${HOW_COLLEAGUE}
      select '${BRAND}' || 'tela=' || count(*)::text from (${READING_OF_SCREEN}) t;
      ${HOW_OWNER}
      select '${BRAND}' || 'tela=' || count(*)::text || ',' || coalesce(min(t.user_id::text), '(ninguém)')
        from (${READING_OF_SCREEN}) t;
      ${HOW_MANAGER}
      select '${BRAND}' || 'tela=' || count(*)::text || ',' || coalesce(min(t.user_id::text), '(ninguém)')
        from (${READING_OF_SCREEN}) t;
      ${HOW_COLLEAGUE}
      select '${BRAND}' || 'funcao=' || count(*)::text || ',' || coalesce(min(o.transparency), '(nulo)') || ',' ||
             coalesce(min(o.status), '(nulo)') || ',' || coalesce(min(o.connection_status), '(nulo)')
        from public.fn_agenda_ocupacao_google_do_dono('${ORG}', '${OWNER}', now(), now() + interval '2 days') o;
    `);
    expect(
      colleagueBefore,
      "na v1.26.0 a leitura da tela entregou ao colega que não é gestor a ocupação do dono — a premissa com que a 0261 descreve a grade mudou",
    ).toBe("tela=0");
    expect(
      colleagueAfter,
      "depois do bloco a leitura da tela entregou ao colega que não é gestor a ocupação do dono — a premissa com que a 0261 descreve a grade mudou",
    ).toBe("tela=0");
    expect(owner, "o dono perdeu a própria ocupação na leitura da tela da Agenda").toBe(`tela=1,${OWNER}`);
    expect(manager, "o gestor perdeu a ocupação do dono na leitura da tela da Agenda").toBe(`tela=1,${OWNER}`);
    expect(functionValue, "o colega deixou de receber a ocupação do dono pela função da 0260").toBe(
      "funcao=1,opaque,confirmed,healthy",
    );
  });

  it("Regarding v1.26.0, the recreated view does not have `title` in the definition — and asking for it is an error, not silence", () => {


    const [columns] = sondasDesfeitas(`
      ${DEFECT_OF_V_1260}
      ${blockOf0261()}
      select '${BRAND}' || coalesce(string_agg(column_name, ',' order by column_name), '(sem colunas)')
        from information_schema.columns
       where table_schema = 'public' and table_name = 'calendar_selected_external_events'
         and column_name in ('title', 'description', 'location', 'attendees');
    `);
    expect(columns, "a view da ocupação voltou a carregar coluna de conteúdo").toBe("(sem colunas)");

    const error = errorOf(`
      begin;
      ${FIXTURE}
      ${DEFECT_OF_V_1260}
      ${blockOf0261()}
      ${HOW_COLLEAGUE}
      select title from public.calendar_selected_external_events where id = '${EVENT}';
      rollback;
    `);
    expect(error, "a view ainda entrega o título").not.toBeNull();
    expect(error).toContain('column "title" does not exist');
  });

  it("the block does not close the mirror for whoever maintains it: the synchronizer, which service_role calls, writes the occupation with the title NULL — resetting what it finds — and the disconnection, like service_role, erases it", () => {
    const rows = sondasDesfeitas(`
      ${FIXTURE}
      ${CATALOG_OF_OWNER}
      ${blockOf0261()}
      ${SYNCS_HOW_SERVICE_ROLE}
      ${DISCONNECTS_HOW_SERVICE_ROLE}
    `);
    expect(
      rows,
      "o service_role perdeu o que os caminhos do produto usam (EXECUTE do sincronizador, DELETE/SELECT da desconexão), ou o sincronizador mudou o que grava — voltou a gravar o nome, ou passou a gravar/limpar o ical_uid (a prosa da 0261 descreve o resíduo)",
    ).toEqual([
      "papel=service_role",
      "executa=true",
      `espelho=ev-0261:(nulo):${ICAL_UID_RESIDUAL},ev-0261-novo:(nulo):(nulo)`,
      "desconexao=true,true,true",
      "depois_de_desconectar=0",
    ]);
  });

  it("control of the case above: the role writes, not the service_role — without any table privileges, the synchronizer writes the same, and only the disconnection is refused", () => {
    const [role, executes, mirror] = sondasDesfeitas(`
      ${FIXTURE}
      ${CATALOG_OF_OWNER}
      ${blockOf0261()}
      revoke all on public.calendar_external_events from service_role;
      ${SYNCS_HOW_SERVICE_ROLE}
    `);
    expect(role).toBe("papel=service_role");
    expect(executes).toBe("executa=true");
    expect(mirror, "sem privilégio de tabela o espelho saiu diferente — ou o sincronizador não grava pela definer, ou mudou o que faz com title/ical_uid").toBe(
      `espelho=ev-0261:(nulo):${ICAL_UID_RESIDUAL},ev-0261-novo:(nulo):(nulo)`,
    );

    const desconexao = errorOf(`
      begin;
      ${FIXTURE}
      ${CATALOG_OF_OWNER}
      ${blockOf0261()}
      revoke all on public.calendar_external_events from service_role;
      ${SYNCS_HOW_SERVICE_ROLE}
      ${DISCONNECTS_HOW_SERVICE_ROLE}
      rollback;
    `);
    expect(desconexao, "sem privilégio de tabela a desconexão apagou mesmo assim — a sessão não é do service_role").not.toBeNull();
    expect(desconexao).toContain("permission denied for table calendar_external_events");
  });

  it("control of the above cases: without the service_role privilege, the same sequence is refused — the measured role is the real one", () => {
    const withoutCall = errorOf(`
      begin;
      ${FIXTURE}
      ${CATALOG_OF_OWNER}
      ${blockOf0261()}
      revoke execute on function public.fn_google_calendar(uuid, uuid, text, jsonb) from service_role;
      ${SYNCS_HOW_SERVICE_ROLE}
      ${DISCONNECTS_HOW_SERVICE_ROLE}
      rollback;
    `);
    expect(withoutCall, "sem EXECUTE o sincronizador rodou mesmo assim — a sessão não é do service_role").not.toBeNull();
    expect(withoutCall).toContain("permission denied for function fn_google_calendar");

    const withoutClear = errorOf(`
      begin;
      ${FIXTURE}
      ${CATALOG_OF_OWNER}
      ${blockOf0261()}
      revoke delete on public.calendar_external_events from service_role;
      ${SYNCS_HOW_SERVICE_ROLE}
      ${DISCONNECTS_HOW_SERVICE_ROLE}
      rollback;
    `);
    expect(withoutClear, "sem DELETE a desconexão apagou mesmo assim — a sessão não é do service_role").not.toBeNull();
    expect(withoutClear).toContain("permission denied for table calendar_external_events");
  });

  it("`anon` continues without SELECT — the block does not open a new port", () => {
    const [table, view] = sondasDesfeitas(`
      ${blockOf0261()}
      select '${BRAND}' || has_table_privilege('anon', 'public.calendar_external_events', 'SELECT')::text;
      select '${BRAND}' || has_table_privilege('anon', 'public.calendar_selected_external_events', 'SELECT')::text;
    `);
    expect(table, "`anon` ganhou leitura da tabela do espelho").toBe("false");
    expect(view, "`anon` ganhou leitura da view da ocupação").toBe("false");
  });

  it("what 0261 DOES NOT close, and declares: the colleague continues reading the calendar ID — in the main calendar, the account email that the connection's RLS hides from him", () => {
    const [connection, table, view] = sondasDesfeitas(`
      ${FIXTURE}
      insert into public.calendar_external_events
        (organization_id, connection_id, external_calendar_id, external_event_id, starts_at, ends_at)
        values ('${ORG}', '${CONNECTION}', '${EMAIL_OF_OWNER}', 'ev-0261-principal',
                now() + interval '3 days', now() + interval '3 days 1 hour');
      ${DEFECT_OF_V_1260}
      ${blockOf0261()}
      ${HOW_COLLEAGUE}
      select '${BRAND}' || 'conexao=' || count(*)::text
        from public.calendar_connections where id = '${CONNECTION}';
      select '${BRAND}' || 'tabela=' || external_calendar_id
        from public.calendar_external_events where external_event_id = 'ev-0261-principal';
      select '${BRAND}' || 'view=' || external_calendar_id
        from public.calendar_selected_external_events where external_event_id = 'ev-0261-principal';
    `);
    expect(connection, "a RLS da conexão passou a mostrar a conta ao colega — a premissa da declaração mudou").toBe(
      "conexao=0",
    );
    expect(
      table,
      "o colega deixou de ler o id do calendário na tabela — a exposição declarada na 0261 foi fechada: atualize a prosa",
    ).toBe(`tabela=${EMAIL_OF_OWNER}`);
    expect(
      view,
      "o colega deixou de ler o id do calendário pela view — a exposição declarada na 0261 foi fechada: atualize a prosa",
    ).toBe(`view=${EMAIL_OF_OWNER}`);
  });
});

describe("the scope of the residue that 0261 describes — what resynchronization does not rewrite", () => {
  it("the full 24-hour rebuild does not rewrite or delete the CANCELED event: future and within the window, it keeps the name — and the confirmed event that disappeared from Google is deleted", () => {
    const [modo, mirror] = sondasDesfeitas(`
      ${FIXTURE}
      ${CATALOG_OF_OWNER}
      insert into public.calendar_external_events
        (organization_id, connection_id, external_calendar_id, external_event_id, title, status, starts_at, ends_at)
        values
        ('${ORG}', '${CONNECTION}', 'pessoal', 'ev-0261-cancelado', 'Consulta cancelada', 'cancelled',
         now() + interval '3 days', now() + interval '3 days 1 hour'),
        ('${ORG}', '${CONNECTION}', 'pessoal', 'ev-0261-sumiu', 'Entrevista que sumiu', 'confirmed',
         now() + interval '4 days', now() + interval '4 days 1 hour');
      set local role service_role;
      select public.fn_google_calendar('${ORG}', '${CALENDAR}', 'claim') -> 'claim' as reserva \\gset
      reset role;
      select '${BRAND}' || 'modo=' || (sync_cursor ->> 'mode')
        from public.calendar_connection_calendars where id = '${CALENDAR}';
      set local role service_role;
      select public.fn_google_calendar('${ORG}', '${CALENDAR}', 'item', jsonb_build_object(
        'claim', :'reserva'::jsonb,
        'item', jsonb_build_object('external_event_id', 'ev-0261', 'title', '${TITULO} (do Google)',
          'starts_at', now() + interval '1 day', 'ends_at', now() + interval '1 day 1 hour', 'status', 'confirmed')));
      select public.fn_google_calendar('${ORG}', '${CALENDAR}', 'page', jsonb_build_object(
        'claim', :'reserva'::jsonb, 'next_page_token', null, 'next_sync_token', 'sync-0261'));
      reset role;
      select '${BRAND}' || 'espelho=' ||
        string_agg(external_event_id || ':' || status || ':' || coalesce(title, '(nulo)'), ',' order by external_event_id)
        from public.calendar_external_events where connection_id = '${CONNECTION}';
    `);
    expect(modo, "a primeira reserva da agenda não foi um rebuild completo — o caso não mede o rebuild").toBe("modo=full");
    expect(
      mirror,
      "o rebuild passou a regravar/apagar o evento cancelado, ou deixou de apagar o confirmado que sumiu — a prosa do resíduo na 0261 muda junto",
    ).toBe("espelho=ev-0261:confirmed:(nulo),ev-0261-cancelado:cancelled:Consulta cancelada");
  });

  it("the calendar that the synchronizer does not read is not rewritten, including the future: outside the catalog the reservation does not leave, and from a revoked member or connection with an expired token it is rejected", () => {
    const RESERVE = `
      set local role service_role;
      select '${BRAND}' || 'reserva=' ||
        coalesce(public.fn_google_calendar('${ORG}', '${CALENDAR}', 'claim') -> 'sync_cursor' ->> 'mode', '(nenhuma)');
    `;
    const [withEverythingInOrder, outOfCatalog] = sondasDesfeitas(`
      ${FIXTURE}
      ${CATALOG_OF_OWNER}
      savepoint controle;
      ${RESERVE}
      reset role;
      rollback to savepoint controle;
      update public.calendar_connection_calendars set available = false where id = '${CALENDAR}';
      ${RESERVE}
    `);
    expect(withEverythingInOrder, "o controle falhou: com a agenda disponível, o membro ativo e a conexão saudável a reserva não saiu").toBe(
      "reserva=full",
    );
    expect(outOfCatalog, "o sincronizador passou a reservar agenda fora do catálogo — a prosa do resíduo na 0261 muda junto").toBe(
      "reserva=(nenhuma)",
    );

    const memberRepealed = errorOf(`
      begin;
      ${FIXTURE}
      ${CATALOG_OF_OWNER}
      update public.user_organizations set revoked_at = now() where organization_id = '${ORG}' and user_id = '${OWNER}';
      ${RESERVE}
      rollback;
    `);
    expect(memberRepealed, "o sincronizador passou a reservar a agenda de membro revogado — a prosa do resíduo na 0261 muda junto").not.toBeNull();
    expect(memberRepealed).toContain("google_connection_unavailable");

    const tokenWon = errorOf(`
      begin;
      ${FIXTURE}
      ${CATALOG_OF_OWNER}
      update public.calendar_connections set status = 'token_expired' where id = '${CONNECTION}';
      ${RESERVE}
      rollback;
    `);
    expect(tokenWon, "o sincronizador passou a reservar agenda de conexão fora do ar — a prosa do resíduo na 0261 muda junto").not.toBeNull();
    expect(tokenWon).toContain("google_connection_unavailable");
  });
});

describe("the bank installed for the entire baseline — without reapplying the 0261 block", () => {
  it("does not deliver the title to the colleague: without SELECT from table, without SELECT on `title`, and the view without the column", () => {
    const [table, titulo] = sondasDesfeitas(`
      select '${BRAND}' || has_table_privilege('authenticated', 'public.calendar_external_events', 'SELECT')::text;
      select '${BRAND}' || has_column_privilege(
        'authenticated', 'public.calendar_external_events', 'title', 'SELECT')::text;
    `);
    expect(table, "o banco instalado devolve o SELECT de TABELA a `authenticated`").toBe("false");
    expect(titulo, "o banco instalado deixa `authenticated` ler o `title`").toBe("false");

    const byTable = errorOf(`
      begin;
      ${FIXTURE}
      ${HOW_COLLEAGUE}
      select title from public.calendar_external_events where id = '${EVENT}';
      rollback;
    `);
    expect(byTable, "no banco instalado o colega leu o título SEM erro").not.toBeNull();
    expect(byTable).toContain("permission denied for table calendar_external_events");

    const byView = errorOf(`
      begin;
      ${FIXTURE}
      ${HOW_COLLEAGUE}
      select title from public.calendar_selected_external_events where id = '${EVENT}';
      rollback;
    `);
    expect(byView, "no banco instalado a view entrega o título").not.toBeNull();
    expect(byView).toContain('column "title" does not exist');
  });

  it("no function or view that `authenticated` or `anon` reaches reads the mirror title — whoever reads it with the owner's privilege bypasses the column grant", () => {
    const [citam, alcancaveis] = sondasDesfeitas(SCAN_OF_LEITORES_OF_TITULO);
    expect(alcancaveis, "uma função ou view que o login alcança lê o título (ou a linha inteira) do espelho").toBe(
      "alcancaveis=(nenhum)",
    );
    expect(
      citam,
      "a varredura não enxerga mais só as duas funções do sincronizador que citam o espelho — ou apareceu outra que só o service_role executa, ou a sonda ficou cega",
    ).toBe(
      "citam=função fn_google_calendar(uuid,uuid,text,jsonb),função fn_google_calendar_page_batch(uuid,uuid,jsonb)",
    );

    const [tituloByColleague, citamWithSondas, alcancaveisWithSondas] = sondasDesfeitas(`
      ${FIXTURE}
      create function public.fn_sonda_0261_titulo_do_titular(p_conexao uuid) returns setof text
        language sql stable security definer set search_path = public
        as $f$ select e.title from public.calendar_external_events e where e.connection_id = p_conexao $f$;
      create function public.fn_sonda_0261_linha_inteira(p_conexao uuid) returns setof jsonb
        language sql stable security definer set search_path = public
        as $f$ select to_jsonb(e) from public.calendar_external_events e where e.connection_id = p_conexao $f$;
      create view public.v_sonda_0261_espelho as select e.* from public.calendar_external_events e;
      create function public.fn_sonda_0261_so_ocupacao(p_conexao uuid) returns setof timestamptz
        language sql stable security definer set search_path = public
        as $f$ select e.starts_at from public.calendar_selected_external_events e where e.connection_id = p_conexao $f$;
      create function public.fn_sonda_0261_titulo_do_servico(p_conexao uuid) returns setof text
        language sql stable security definer set search_path = public
        as $f$ select e.title from public.calendar_external_events e where e.connection_id = p_conexao $f$;
      revoke execute on function public.fn_sonda_0261_titulo_do_titular(uuid) from public, anon;
      grant  execute on function public.fn_sonda_0261_titulo_do_titular(uuid) to authenticated;
      revoke execute on function public.fn_sonda_0261_linha_inteira(uuid) from public, anon;
      grant  execute on function public.fn_sonda_0261_linha_inteira(uuid) to authenticated;
      revoke all on public.v_sonda_0261_espelho from public, anon;
      grant  select on public.v_sonda_0261_espelho to authenticated;
      revoke execute on function public.fn_sonda_0261_so_ocupacao(uuid) from public, anon;
      grant  execute on function public.fn_sonda_0261_so_ocupacao(uuid) to authenticated;
      revoke execute on function public.fn_sonda_0261_titulo_do_servico(uuid) from public, anon, authenticated;
      grant  execute on function public.fn_sonda_0261_titulo_do_servico(uuid) to service_role;
      ${HOW_COLLEAGUE}
      select '${BRAND}' || 'colega=' || string_agg(t, ',') from public.fn_sonda_0261_titulo_do_titular('${CONNECTION}') t;
      reset role;
      ${SCAN_OF_LEITORES_OF_TITULO}
    `);
    expect(tituloByColleague, "a sonda não reproduz o furo — a definer não entregou o título ao colega").toBe(
      `colega=${TITULO}`,
    );
    expect(citamWithSondas).toBe(
      "citam=função fn_google_calendar(uuid,uuid,text,jsonb),função fn_google_calendar_page_batch(uuid,uuid,jsonb)," +
        "função fn_sonda_0261_linha_inteira(uuid)," +
        "função fn_sonda_0261_titulo_do_servico(uuid),função fn_sonda_0261_titulo_do_titular(uuid),view v_sonda_0261_espelho",
    );
    expect(alcancaveisWithSondas, "a varredura não pega um leitor alcançável do título, ou pega quem só lê ocupação").toBe(
      "alcancaveis=função fn_sonda_0261_linha_inteira(uuid),função fn_sonda_0261_titulo_do_titular(uuid),view v_sonda_0261_espelho",
    );
  });

  it("member-readable mirror column is an explicit decision: only `title` is left out, and the view fits what was granted", () => {
    const NOT_CONCEDIDAS = "title";
    const [outOfGrant, viewOutOfGrant, occupancyInView] = sondasDesfeitas(`
      select '${BRAND}' || coalesce(string_agg(a.attname, ',' order by a.attname), '(nenhuma)')
        from pg_attribute a
       where a.attrelid = 'public.calendar_external_events'::regclass
         and a.attnum > 0 and not a.attisdropped
         and not has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT');
      select '${BRAND}' || coalesce(string_agg(v.attname, ',' order by v.attname), '(nenhuma)')
        from pg_attribute v
       where v.attrelid = 'public.calendar_selected_external_events'::regclass
         and v.attnum > 0 and not v.attisdropped
         and not has_column_privilege('authenticated', 'public.calendar_external_events', v.attname::text, 'SELECT');
      select '${BRAND}' || string_agg(v.attname, ',' order by v.attname)
        from pg_attribute v
       where v.attrelid = 'public.calendar_selected_external_events'::regclass
         and v.attname in ('connection_id', 'ends_at', 'organization_id', 'starts_at', 'status', 'transparency');
    `);
    expect(
      outOfGrant,
      "o conjunto de colunas que `authenticated` NÃO lê mudou — coluna nova no espelho, ou o `title` voltou ao alcance",
    ).toBe(NOT_CONCEDIDAS);
    expect(
      viewOutOfGrant,
      "a view traz coluna que `authenticated` não lê na tabela: com `security_invoker`, toda leitura da view vira 42501",
    ).toBe("(nenhuma)");
    expect(occupancyInView, "a view perdeu coluna de que a grade precisa — a sonda acima mediria o vazio").toBe(
      "connection_id,ends_at,organization_id,starts_at,status,transparency",
    );
  });
});

describe("under Supabase's default ACL, simulated in the transaction before block 0261", () => {
  it("control: it is the simulation, and not the dump, that gives the recreated view the grant to `anon` — without it the view is born closed, with it it is born open", () => {
    const [withoutSimulation, withSimulation] = sondasDesfeitas(`
      ${WITHOUT_DEFAULT_ACL_OF_TABLES}
      ${RECREATES_VIEW}
      select '${BRAND}' || has_table_privilege('anon', 'public.calendar_selected_external_events', 'SELECT')::text;
      ${DEFAULT_ACL_OF_SUPABASE}
      ${RECREATES_VIEW}
      select '${BRAND}' || has_table_privilege('anon', 'public.calendar_selected_external_events', 'SELECT')::text;
    `);
    expect(withoutSimulation, "sem default ACL de tabelas a view recriada já nasce legível por `anon` — o controle não isola nada").toBe(
      "false",
    );
    expect(
      withSimulation,
      "a simulação não alcança a view que o bloco recria — os casos deste describe mediriam o dump, não o Supabase",
    ).toBe("true");
  });

  it("the view recreated by the block is not readable by `anon`, although Supabase's default ACL gives everything to `anon` in a new relation", () => {
    const [view] = sondasDesfeitas(`
      ${DEFECT_OF_V_1260}
      ${WITHOUT_DEFAULT_ACL_OF_TABLES}
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0261()}
      select '${BRAND}' || has_table_privilege('anon', 'public.calendar_selected_external_events', 'SELECT')::text;
    `);
    expect(view, "com o default ACL do Supabase, `anon` lê a view da ocupação recriada pela 0261").toBe("false");
  });

  it("the colleague who does not own the connection does not read the title, neither from the table nor from the view", () => {
    const byTable = errorOf(`
      begin;
      ${FIXTURE}
      ${DEFECT_OF_V_1260}
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0261()}
      ${HOW_COLLEAGUE}
      select title from public.calendar_external_events where id = '${EVENT}';
      rollback;
    `);
    expect(byTable, "com o default ACL do Supabase o colega leu o título SEM erro").not.toBeNull();
    expect(byTable).toContain("permission denied for table calendar_external_events");

    const byView = errorOf(`
      begin;
      ${FIXTURE}
      ${DEFECT_OF_V_1260}
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0261()}
      ${HOW_COLLEAGUE}
      select title from public.calendar_selected_external_events where id = '${EVENT}';
      rollback;
    `);
    expect(byView, "com o default ACL do Supabase a view entrega o título").not.toBeNull();
    expect(byView).toContain('column "title" does not exist');
  });

  it("the owner reads the occupation that his screen reads — and also doesn't read the title, because no screen shows it", () => {
    const [screen] = sondasDesfeitas(`
      ${FIXTURE}
      ${DEFECT_OF_V_1260}
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0261()}
      ${HOW_OWNER}
      select '${BRAND}' || count(*)::text || ',' || coalesce(min(t.user_id::text), '(ninguém)') || ',' ||
             coalesce(min(t.transparency), '(nulo)') || ',' || coalesce(min(t.status), '(nulo)')
        from (${READING_OF_SCREEN}) t;
    `);
    expect(screen, "o dono perdeu a própria ocupação na leitura da tela da Agenda").toBe(`1,${OWNER},opaque,confirmed`);

    const titulo = errorOf(`
      begin;
      ${FIXTURE}
      ${DEFECT_OF_V_1260}
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0261()}
      ${HOW_OWNER}
      select title from public.calendar_external_events where id = '${EVENT}';
      rollback;
    `);
    expect(titulo, "o dono lê o título pela sessão — o grant não é o da 0261").not.toBeNull();
    expect(titulo).toContain("permission denied for table calendar_external_events");
  });

  it("fn_agenda_ocupacao_google_do_dono (migration 0260) continues to return the occupation over the recreated view", () => {


    const [colleague, owner] = sondasDesfeitas(`
      ${FIXTURE}
      ${DEFECT_OF_V_1260}
      ${DEFAULT_ACL_OF_SUPABASE}
      ${blockOf0261()}
      ${HOW_COLLEAGUE}
      select '${BRAND}' || count(*)::text || ',' || coalesce(min(o.transparency), '(nulo)') || ',' ||
             coalesce(min(o.status), '(nulo)') || ',' || coalesce(min(o.connection_status), '(nulo)')
        from public.fn_agenda_ocupacao_google_do_dono('${ORG}', '${OWNER}', now(), now() + interval '2 days') o;
      ${HOW_OWNER}
      select '${BRAND}' || count(*)::text
        from public.fn_agenda_ocupacao_google_do_dono('${ORG}', '${OWNER}', now(), now() + interval '2 days') o;
    `);
    expect(colleague, "o colega deixou de receber a ocupação do Google do dono pela função").toBe(
      "1,opaque,confirmed,healthy",
    );
    expect(owner, "o dono deixou de receber a própria ocupação pela função").toBe("1");
  });
});
